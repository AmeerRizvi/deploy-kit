import Foundation

enum BillingCycle: String, Codable, CaseIterable, Hashable {
    case monthly, yearly, fixed
    var label: String { switch self { case .monthly: "Monthly"; case .yearly: "Yearly"; case .fixed: "Fixed term" } }
    var priceSuffix: String { switch self { case .monthly: " / month"; case .yearly: " / year"; case .fixed: " total" } }
    /// Recurring plans renew on the date; a fixed term ends on it.
    var dateLabel: String { self == .fixed ? "Expires" : "Renews" }
}

/// What a server costs and when it renews or runs out. Same rules as ops-v2.
struct Billing: Codable, Hashable {
    var cycle: BillingCycle
    var account: String
    var amount: Double?
    var currency: String
    /// YYYY-MM-DD, so it is the same calendar day on every Mac.
    var expiresOn: String?

    enum Status: Hashable { case none, ok(days: Int), dueSoon(days: Int), expired(days: Int) }
    static let warningDays = 7

    static let dayFormat: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    var storedDate: Date? { expiresOn.flatMap(Self.dayFormat.date(from:)) }

    /// A monthly or yearly plan that renewed since the date was entered rolls forward, so it
    /// doesn't need editing every cycle. A fixed term stays put and goes past due.
    func nextDate(today: Date = .now, calendar: Calendar = .current) -> Date? {
        guard let original = storedDate else { return nil }
        guard cycle != .fixed else { return original }
        let start = calendar.startOfDay(for: today)
        var date = original, cycles = 0
        // Step from the original each time, so a plan billed on the 31st stays on the month's end.
        while date < start, cycles < 1200 {
            cycles += 1
            let step = cycle == .monthly ? DateComponents(month: cycles) : DateComponents(year: cycles)
            guard let next = calendar.date(byAdding: step, to: original) else { break }
            date = next
        }
        return date
    }

    func status(today: Date = .now, calendar: Calendar = .current) -> Status {
        guard let date = nextDate(today: today, calendar: calendar) else { return .none }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: today), to: calendar.startOfDay(for: date)).day ?? 0
        if days < 0 { return .expired(days: -days) }
        return days <= Self.warningDays ? .dueSoon(days: days) : .ok(days: days)
    }

    var needsAttention: Bool {
        switch status() { case .dueSoon, .expired: true; default: false }
    }

    var priceText: String? { amount.map { $0.formatted(.currency(code: currency.isEmpty ? "USD" : currency)) + cycle.priceSuffix } }

    /// "Renews Jan 31, 2027", or "Expired Nov 2, 2026".
    func dateText(today: Date = .now) -> String? {
        guard let date = nextDate(today: today) else { return nil }
        let verb = if case .expired = status(today: today) { "Expired" } else { cycle.dateLabel }
        return "\(verb) \(date.formatted(date: .abbreviated, time: .omitted))"
    }

    /// "in 5 days", "today", "3 days ago".
    func relativeText(today: Date = .now) -> String? {
        switch status(today: today) {
        case .none: nil
        case .ok(let d), .dueSoon(let d): d == 0 ? "today" : d == 1 ? "tomorrow" : "in \(d) days"
        case .expired(let d): d == 1 ? "yesterday" : "\(d) days ago"
        }
    }

    /// Short badge for the map, only when the date needs attention.
    func badge(today: Date = .now) -> String? {
        switch status(today: today) {
        case .dueSoon(let d): d == 0 ? "\(cycle.dateLabel) today" : "\(cycle.dateLabel) in \(d)d"
        case .expired: "Expired"
        default: nil
        }
    }
}

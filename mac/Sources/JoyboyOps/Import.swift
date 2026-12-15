import Foundation

// MARK: - ops-v2's format

/// A server as ops-v2 keeps it: either the Worker's full record (with hosted projects) or the
/// shorter "Copy servers JSON" export (without them). Both decode here.
struct V2Server: Decodable {
    let id: String
    let name: String
    let host: String
    let user: String
    let port: Int
    let kind: ServerKind
    let password: String
    let privateKey: String
    let passphrase: String
    let notes: String
    let billing: Billing?
    let projects: [V2Project]?

    enum CodingKeys: String, CodingKey { case id, name, host, user, port, kind, password, privateKey, privateKeyPassphrase, notes, billing, hostedProjects }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        host = try c.decode(String.self, forKey: .host)
        user = try c.decodeIfPresent(String.self, forKey: .user) ?? ""
        port = try c.decodeIfPresent(Int.self, forKey: .port) ?? 22
        // Records from before kinds existed have none and are SSH, as in ops-v2.
        kind = (try? c.decodeIfPresent(ServerKind.self, forKey: .kind)) ?? .ssh
        password = try c.decodeIfPresent(String.self, forKey: .password) ?? ""
        privateKey = try c.decodeIfPresent(String.self, forKey: .privateKey) ?? ""
        passphrase = try c.decodeIfPresent(String.self, forKey: .privateKeyPassphrase) ?? ""
        notes = try c.decodeIfPresent(String.self, forKey: .notes) ?? ""
        // A malformed billing block must not stop the import, as in ops-v2.
        billing = (try? c.decodeIfPresent(Billing.self, forKey: .billing)) ?? nil
        projects = try c.decodeIfPresent([V2Project].self, forKey: .hostedProjects)
    }
}

struct V2Project: Decodable {
    let name: String
    let environment: String
    let location: String
    let notes: String
    let repo: String

    private struct GitHub: Decodable { let repository: Repository }
    private struct Repository: Decodable { let fullName: String }
    enum CodingKeys: CodingKey { case name, environment, location, notes, github }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        environment = try c.decodeIfPresent(String.self, forKey: .environment) ?? ""
        location = try c.decodeIfPresent(String.self, forKey: .location) ?? ""
        notes = try c.decodeIfPresent(String.self, forKey: .notes) ?? ""
        repo = (try? c.decodeIfPresent(GitHub.self, forKey: .github))?.repository.fullName ?? ""
    }
}

enum V2Source {
    static let workerURL = "https://vault-worker-v2.ameer-dev01.workers.dev"

    static func decode(_ data: Data) throws -> [V2Server] {
        struct List: Decodable { let servers: [V2Server] }
        do { return try JSONDecoder().decode(List.self, from: data).servers } catch {
            throw APIError(status: 0, message: "That isn’t a server list from ops-v2. Copy it again, or fetch it from the Worker.")
        }
    }

    /// Reads every server straight from the ops-v2 Worker. The key is used for this request only.
    static func fetch(worker: String, key: String) async throws -> [V2Server] {
        // Same rule as the panel address: HTTPS, or plain HTTP to this Mac only.
        guard let base = OpsAPI.panelURL(from: worker) else {
            throw APIError(status: 0, message: "The Worker address must start with https://")
        }
        var request = URLRequest(url: base.appending(path: "api/v1/servers"))
        request.setValue(key.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "X-Vault-Key")
        request.timeoutInterval = 20
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        let (data, response) = try await URLSession(configuration: config).data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 || status == 403 { throw APIError(status: status, message: "The Worker refused that access key.") }
        guard status == 200 else { throw APIError(status: status, message: "The Worker returned an error (\(status)).") }
        return try decode(data)
    }
}

// MARK: - Plan

/// What importing one ops-v2 server will do. Nothing already in Ops is overwritten.
struct ImportItem: Identifiable {
    enum Target { case create, merge(Server) }

    let id: String
    let originalName: String
    let target: Target
    /// For a new server: everything. For a merge: the server as it is, with only empty parts filled.
    let fields: ServerFields
    /// Whether a merge changes the server's own fields (notebook or billing were empty).
    let fillsDetails: Bool
    let admin: AdminFields?
    let projects: [ProjectFields]
    /// Projects left out because one with the same name is already there.
    let skippedProjects: Int
    let problems: [String]
    var included = true

    var name: String { fields.name }
    var isMerge: Bool { if case .merge = target { true } else { false } }
}

enum ImportPlan {
    /// Panel server names are lowercase slugs: "AMEER MAIN 8GB" → "ameer-main-8gb".
    static func slug(_ name: String) -> String {
        let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .init(identifier: "en_US_POSIX")).lowercased()
        var out = "", dash = false
        for ch in folded.unicodeScalars {
            if ("a"..."z").contains(ch) || ("0"..."9").contains(ch) || ch == "." || ch == "_" {
                out.unicodeScalars.append(ch); dash = false
            } else if !dash && !out.isEmpty {
                out.append("-"); dash = true
            }
        }
        while out.hasSuffix("-") || out.hasSuffix(".") || out.hasSuffix("_") { out.removeLast() }
        while let first = out.first, !(first.isLetter || first.isNumber) { out.removeFirst() }
        return out.isEmpty ? "server" : String(out.prefix(60))
    }

    private static func line(_ text: String, max: Int) -> String {
        String(text.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces).prefix(max))
    }

    static func make(_ sources: [V2Server], existing: [Server]) -> [ImportItem] {
        var taken = Set(existing.map(\.name))
        return sources.map { source in
            var problems: [String] = []
            // The same machine is matched by its address, so importing twice adds nothing new.
            let match = existing.first { $0.host.caseInsensitiveCompare(source.host.trimmingCharacters(in: .whitespaces)) == .orderedSame && $0.kind == source.kind }

            var fields: ServerFields
            var fillsDetails = false
            if let match {
                fields = ServerFields(match)
                if fields.notebook.isEmpty && !source.notes.isEmpty { fields.notebook = source.notes; fillsDetails = true }
                if fields.billing == nil, let billing = source.billing { fields.billing = cleaned(billing); fillsDetails = true }
            } else {
                fields = ServerFields()
                var name = slug(source.name), n = 2
                while taken.contains(name) { name = "\(slug(source.name))-\(n)"; n += 1 }
                taken.insert(name)
                fields.name = name
                fields.host = source.host.trimmingCharacters(in: .whitespaces)
                fields.kind = source.kind
                // ops-v2 doesn't record the chip. ARM is the usual Oracle free shape.
                fields.arch = source.name.localizedCaseInsensitiveContains("arm") ? "arm64" : "amd64"
                // Keep the name you know it by when the slug reads differently.
                fields.note = name == source.name ? "" : line(source.name, max: 200)
                fields.notebook = source.notes
                fields.billing = source.billing.map(cleaned)
            }

            var admin: AdminFields?
            if match?.admin == nil {
                if source.password.isEmpty && source.privateKey.isEmpty {
                    problems.append("No login saved in ops-v2")
                } else {
                    var a = AdminFields()
                    a.user = source.user
                    a.port = source.port
                    a.auth = source.kind == .ssh && !source.privateKey.isEmpty ? .key : .password
                    a.password = a.auth == .password ? source.password : ""
                    a.privateKey = a.auth == .key ? source.privateKey : ""
                    a.passphrase = a.auth == .key ? source.passphrase : ""
                    admin = a
                }
            }

            let present = Set((match?.projects ?? []).map { $0.name.lowercased() })
            var seen = Set<String>(), projects: [ProjectFields] = [], skipped = 0
            for p in source.projects ?? [] {
                let key = p.name.trimmingCharacters(in: .whitespaces).lowercased()
                guard !key.isEmpty, !present.contains(key), seen.insert(key).inserted else { skipped += 1; continue }
                var f = ProjectFields(name: line(p.name, max: 120), environment: line(p.environment, max: 40),
                                      location: line(p.location, max: 500), notes: String(p.notes.prefix(20_000)), repo: p.repo)
                // Describe an Ops app on this server rather than duplicating it, when the repo says which one.
                if let match, !p.repo.isEmpty {
                    let apps = match.projects.filter { $0.app != nil && $0.entryId == nil && $0.repo.caseInsensitiveCompare(p.repo) == .orderedSame }
                    if apps.count == 1, !projects.contains(where: { $0.app == apps[0].app }) { f.app = apps[0].app! }
                }
                projects.append(f)
            }
            if source.projects == nil { problems.append("Projects aren’t in this copy. Fetch from the Worker to bring them.") }

            return ImportItem(id: source.id, originalName: source.name, target: match.map { .merge($0) } ?? .create, fields: fields,
                              fillsDetails: fillsDetails, admin: admin, projects: projects, skippedProjects: skipped, problems: problems)
        }
    }

    /// The panel wants a three-letter currency whenever there's a cost.
    private static func cleaned(_ b: Billing) -> Billing {
        var b = b
        b.account = line(b.account, max: 200)
        b.currency = b.currency.trimmingCharacters(in: .whitespaces).uppercased()
        if b.amount != nil && b.currency.isEmpty { b.currency = "USD" }
        if let date = b.expiresOn, Billing.dayFormat.date(from: date) == nil { b.expiresOn = nil }
        return b
    }
}

import Foundation

enum ServerKind: String, Codable, CaseIterable, Hashable {
    case ssh, postgres
    var label: String { self == .ssh ? "SSH server" : "PostgreSQL" }
    var symbol: String { self == .ssh ? "server.rack" : "cylinder.split.1x2" }
    var defaultPort: Int { self == .ssh ? 22 : 5432 }
}

struct Server: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let host: String
    let arch: String
    let note: String
    let kind: ServerKind
    let notebook: String
    let billing: Billing?
    /// Every Mac checks this server's identity against the same saved key.
    let hostKeyPinned: Bool
    /// CI has its own deploy key for this server. The app never sees it.
    let deployAccess: Bool
    let admin: AdminSummary?
    /// Ops apps that deploy here, plus projects written down by hand, merged by the panel.
    let projects: [Project]

    /// Changing any of these means an open session is talking to the wrong place.
    func sameConnection(as other: Server) -> Bool { host == other.host && kind == other.kind && admin == other.admin }

    /// The command you'd type yourself. Never includes a secret.
    var connectCommand: String? {
        guard let admin else { return nil }
        return switch kind {
        case .ssh: admin.port == 22 ? "ssh \(admin.user)@\(host)" : "ssh -p \(admin.port) \(admin.user)@\(host)"
        case .postgres: "psql \"host=\(host) port=\(admin.port) user=\(admin.user) dbname=postgres sslmode=require\""
        }
    }

    var hasFailedDeploy: Bool { projects.contains { $0.deploy?.tone == .bad } }
    var needsAttention: Bool { hasFailedDeploy || billing?.needsAttention == true }

    func matches(_ search: String) -> Bool {
        search.isEmpty || [name, host, note].contains { $0.localizedCaseInsensitiveContains(search) } || projects.contains { $0.matches(search) }
    }
}

struct AdminSummary: Codable, Hashable {
    let user: String
    let port: Int
    let auth: AuthKind
}

enum AuthKind: String, Codable, CaseIterable {
    case key, password
    var label: String { self == .key ? "SSH key" : "Password" }
}

/// One project on a server: an Ops app, a hand-written entry, or an app described by an entry.
struct Project: Codable, Hashable, Identifiable {
    let entryId: String?
    /// The Ops app this is, if any.
    let app: String?
    let name: String
    let environment: String
    let location: String
    let notes: String
    let repo: String
    let deploy: Deploy?

    var id: String { app.map { "app:\($0)" } ?? "entry:\(entryId ?? name)" }

    /// A location that opens in the browser, as opposed to a path on the server.
    var url: URL? {
        guard let url = URL(string: location), ["http", "https"].contains(url.scheme), url.host != nil else { return nil }
        return url
    }
    var repoURL: URL? { repo.isEmpty ? nil : URL(string: "https://github.com/\(repo)") }

    func matches(_ search: String) -> Bool {
        [name, app ?? "", environment, location, repo].contains { $0.localizedCaseInsensitiveContains(search) }
    }

    /// Two-letter badge, like ops-v2's avatars without the images.
    var initials: String {
        let words = name.split { !$0.isLetter && !$0.isNumber }
        let letters = words.count > 1 ? words.prefix(2).compactMap(\.first) : Array(name.filter { $0.isLetter || $0.isNumber }.prefix(2))
        return String(letters).uppercased()
    }

    struct Deploy: Codable, Hashable {
        let kind: String
        let version: String?
        let status: String?
        let deployedAt: Date?

        enum Tone { case ok, bad, running, none }
        var tone: Tone {
            switch status {
            case nil: .none
            case "success": .ok
            case "dispatching", "queued", "in_progress", "waiting", "requested", "pending": .running
            default: .bad
            }
        }
        var statusLabel: String {
            switch status {
            case nil: "Never deployed"
            case "success": "Live"
            case "in_progress": "Deploying"
            case "failure": "Failed"
            case let status?: status.replacingOccurrences(of: "_", with: " ").capitalized
            }
        }
        /// Commits are shortened; tags are shown as they are.
        var shortVersion: String? {
            guard let version else { return nil }
            return version.count == 40 && version.allSatisfy(\.isHexDigit) ? String(version.prefix(7)) : version
        }
    }
}

struct ServerFields: Encodable, Equatable {
    var name = "", host = "", arch = "amd64", note = ""
    var kind = ServerKind.ssh
    var notebook = ""
    var billing: Billing?

    init() {}
    init(_ server: Server) {
        (name, host, arch, note, kind, notebook, billing) = (server.name, server.host, server.arch, server.note, server.kind, server.notebook, server.billing)
    }

    enum CodingKeys: CodingKey { case name, host, arch, note, kind, notebook, billing }
    /// `billing: null` must be sent to stop tracking it; a missing key would keep the old value.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name); try c.encode(host, forKey: .host); try c.encode(arch, forKey: .arch)
        try c.encode(note, forKey: .note); try c.encode(kind, forKey: .kind); try c.encode(notebook, forKey: .notebook)
        if let billing { try c.encode(billing, forKey: .billing) } else { try c.encodeNil(forKey: .billing) }
    }
}

struct ProjectFields: Encodable, Equatable {
    var name = "", environment = "", location = "", notes = "", repo = ""
    /// An Ops app on the same server that this entry describes; empty for none.
    var app = ""
}

struct AdminFields: Encodable {
    var user = "root", port = 22, auth = AuthKind.key
    /// Blank keeps whatever is saved.
    var password = "", privateKey = "", passphrase = ""
}

/// What one session needs. Fetched at connect time and dropped as soon as ssh or psql has started.
struct Connection: Decodable {
    var kind: ServerKind = .ssh
    let host: String
    let user: String
    let port: Int
    let auth: AuthKind
    let password: String
    let privateKey: String
    let passphrase: String
    let knownHosts: String

    enum CodingKeys: CodingKey { case kind, host, user, port, auth, password, privateKey, passphrase, knownHosts }
}

extension Connection {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decodeIfPresent(ServerKind.self, forKey: .kind) ?? .ssh
        host = try c.decode(String.self, forKey: .host)
        user = try c.decode(String.self, forKey: .user)
        port = try c.decode(Int.self, forKey: .port)
        auth = try c.decode(AuthKind.self, forKey: .auth)
        password = try c.decode(String.self, forKey: .password)
        privateKey = try c.decode(String.self, forKey: .privateKey)
        passphrase = try c.decode(String.self, forKey: .passphrase)
        knownHosts = try c.decode(String.self, forKey: .knownHosts)
    }
}

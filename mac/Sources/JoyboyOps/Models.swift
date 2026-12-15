import Foundation

struct Server: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let host: String
    let arch: String
    let note: String
    /// Every Mac checks this server's identity against the same saved key.
    let hostKeyPinned: Bool
    /// CI has its own deploy key for this server. The app never sees it.
    let deployAccess: Bool
    let admin: AdminSummary?
    let apps: [ServerApp]

    /// Changing any of these means an open session is talking to the wrong place.
    func sameConnection(as other: Server) -> Bool { host == other.host && admin == other.admin }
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

struct ServerApp: Codable, Hashable, Identifiable {
    let name: String
    let repo: String
    let kind: String
    let version: String?
    let status: String?
    let deployedAt: Date?
    var id: String { name }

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

struct ServerFields: Encodable, Equatable {
    var name = "", host = "", arch = "amd64", note = ""
}

struct AdminFields: Encodable {
    var user = "root", port = 22, auth = AuthKind.key
    /// Blank keeps whatever is saved.
    var password = "", privateKey = "", passphrase = ""
}

/// What one SSH session needs. Fetched at connect time and dropped as soon as ssh has started.
struct Connection: Decodable {
    let host: String
    let user: String
    let port: Int
    let auth: AuthKind
    let password: String
    let privateKey: String
    let passphrase: String
    let knownHosts: String
}

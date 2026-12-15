import Foundation

struct APIError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

/// The panel's JSON API. The app keeps no data of its own: the panel is the only backend.
struct OpsAPI {
    let base: URL
    let token: String?

    /// Cookies and caches are off so nothing from the panel is written to disk.
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.httpCookieStorage = nil
        config.urlCache = nil
        return URLSession(configuration: config)
    }()

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { source in
            let text = try source.singleValueContainer().decode(String.self)
            let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
            if let date = (try? format.parse(text)) ?? (try? Date.ISO8601FormatStyle().parse(text)) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: source.codingPath, debugDescription: "Not a date"))
        }
        return decoder
    }()

    /// HTTPS only, except for a panel running on this Mac.
    static func panelURL(from text: String) -> URL? {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), let host = url.host, !host.isEmpty, url.path.isEmpty, url.user == nil else { return nil }
        if url.scheme == "https" { return url }
        return url.scheme == "http" && ["localhost", "127.0.0.1"].contains(host) ? url : nil
    }

    private struct ErrorBody: Decodable { let error: String }
    private struct Empty: Decodable {}
    private struct NoBody: Encodable {}
    private struct ServerBody: Decodable { let server: Server }
    private struct ServersBody: Decodable { let servers: [Server] }

    private func call<T: Decodable>(_ method: String, _ path: String, body: (any Encodable)? = nil) async throws -> T {
        var request = URLRequest(url: base.appending(path: "api/v1/\(path)"))
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await Self.session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let message = (try? Self.decoder.decode(ErrorBody.self, from: data))?.error
            throw APIError(status: status, message: message ?? (status == 404
                ? "This panel doesn’t support the Mac app yet. Update Ops on the server."
                : "Ops returned an error (\(status))."))
        }
        do { return try Self.decoder.decode(T.self, from: data) } catch {
            throw APIError(status: status, message: "Ops sent a reply this app doesn’t understand. One of them may need updating.")
        }
    }

    struct SignedIn: Decodable { let token: String; let login: String }
    struct Me: Decodable { let login: String }
    func redeem(code: String, verifier: String) async throws -> SignedIn {
        try await call("POST", "devices/token", body: ["code": code, "verifier": verifier])
    }
    func me() async throws -> Me { try await call("GET", "me") }
    func signOut() async throws { let _: Empty = try await call("DELETE", "me") }

    func servers() async throws -> [Server] { (try await call("GET", "servers") as ServersBody).servers }
    func add(_ fields: ServerFields) async throws -> Server { (try await call("POST", "servers", body: fields) as ServerBody).server }
    func update(_ id: String, _ fields: ServerFields) async throws -> Server { (try await call("PUT", "servers/\(id)", body: fields) as ServerBody).server }
    func remove(_ id: String) async throws { let _: Empty = try await call("DELETE", "servers/\(id)") }
    func setAdmin(_ id: String, _ fields: AdminFields) async throws -> Server { (try await call("PUT", "servers/\(id)/admin", body: fields) as ServerBody).server }
    func connection(_ id: String) async throws -> Connection { try await call("POST", "servers/\(id)/connect") }
    func pinHostKeys(_ id: String, host: String, knownHosts: String) async throws {
        let _: Empty = try await call("PUT", "servers/\(id)/host-keys", body: ["host": host, "knownHosts": knownHosts])
    }
    func forgetHostKeys(_ id: String) async throws -> Server { (try await call("DELETE", "servers/\(id)/host-keys") as ServerBody).server }

    func addProject(_ server: String, _ fields: ProjectFields) async throws -> Server {
        (try await call("POST", "servers/\(server)/entries", body: fields) as ServerBody).server
    }
    func updateProject(_ server: String, entry: String, _ fields: ProjectFields) async throws -> Server {
        (try await call("PUT", "servers/\(server)/entries/\(entry)", body: fields) as ServerBody).server
    }
    func removeProject(_ server: String, entry: String) async throws -> Server {
        (try await call("DELETE", "servers/\(server)/entries/\(entry)") as ServerBody).server
    }
}

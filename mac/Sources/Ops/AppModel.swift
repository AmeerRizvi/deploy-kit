import AuthenticationServices
import Combine
import SwiftUI

@MainActor
final class AppModel: ObservableObject {
    enum Account: Equatable { case signedOut, signingIn, signedIn(login: String) }

    @Published private(set) var account = Account.signedOut
    @Published private(set) var servers: [Server] = []
    @Published private(set) var loaded = false
    /// The last refresh failed. Servers already on screen stay there.
    @Published private(set) var offline: String?
    @Published private(set) var liveIDs: Set<String> = []
    /// A server's id, or `AppModel.map` for the server map.
    @Published var selection: String? = AppModel.map
    static let map = "map"
    static let runners = "runners"
    @Published var error: String?
    @Published var panelAddress: String

    private(set) var panel: URL
    private var token: String?
    private var sessions: [String: TerminalSession] = [:]
    private var watchers: [String: AnyCancellable] = [:]
    private let browser = BrowserSignIn()
    private static let addressKey = "panelAddress"

    private var api: OpsAPI { OpsAPI(base: panel, token: token) }

    init() {
        TerminalSession.removeLeftovers()
        var address = UserDefaults.standard.string(forKey: Self.addressKey) ?? "https://ops.joyboy.work"
        #if DEBUG
        let environment = ProcessInfo.processInfo.environment
        address = environment["OPS_URL"] ?? address
        #endif
        panel = OpsAPI.panelURL(from: address) ?? URL(string: "https://ops.joyboy.work")!
        panelAddress = panel.absoluteString
        token = TokenStore.read(panel)
        #if DEBUG
        token = environment["OPS_TOKEN"] ?? token
        #endif
        if token != nil { account = .signedIn(login: "") }
    }

    // MARK: Account

    func signIn() async {
        guard account == .signedOut else { return }
        guard let url = OpsAPI.panelURL(from: panelAddress) else {
            error = "Enter an https:// address, like https://ops.joyboy.work"
            return
        }
        account = .signingIn
        do {
            let result = try await browser.start(panel: url)
            try TokenStore.save(result.token, for: url)
            panel = url
            token = result.token
            UserDefaults.standard.set(url.absoluteString, forKey: Self.addressKey)
            account = .signedIn(login: result.login)
            await refresh()
        } catch {
            account = .signedOut
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin || error is CancellationError
            if !cancelled { self.error = error.localizedDescription }
        }
    }

    func signOut() async {
        // Still sign out locally when offline; the token can be revoked on the web under Macs.
        try? await api.signOut()
        forgetAccount()
    }

    private func forgetAccount() {
        stopAll()
        TokenStore.delete(panel)
        token = nil
        servers = []
        loaded = false
        offline = nil
        selection = Self.map
        account = .signedOut
    }

    // MARK: Servers

    func refresh() async {
        guard case let .signedIn(login) = account, let used = token else { return }
        do {
            let fresh = try await api.servers()
            let name = login.isEmpty ? try await api.me().login : login
            guard token == used else { return }
            apply(fresh)
            if login.isEmpty { account = .signedIn(login: name) }
            if offline != nil { offline = nil }
        } catch {
            guard token == used, !(error is CancellationError), (error as? URLError)?.code != .cancelled else { return }
            if (error as? APIError)?.status == 401 { return expired() }
            let message = error.localizedDescription
            if offline != message { offline = message }
        }
    }

    private func expired() {
        forgetAccount()
        error = "This Mac was signed out of Ops. Sign in again."
    }

    private func apply(_ fresh: [Server]) {
        for old in servers where !(fresh.first { $0.id == old.id }?.sameConnection(as: old) ?? false) { dropSession(old.id) }
        if servers != fresh { servers = fresh }
        if !loaded { loaded = true }
        if selection != Self.map && selection != Self.runners && !fresh.contains(where: { $0.id == selection }) { selection = Self.map }
    }

    private func put(_ server: Server) {
        apply((servers.filter { $0.id != server.id } + [server]).sorted { $0.name < $1.name })
    }

    /// Saves both parts of the editor. Throws so the sheet stays open with the message.
    func save(_ id: String?, _ fields: ServerFields, admin: AdminFields?, created: (String) -> Void) async throws {
        do {
            var server = if let id { try await api.update(id, fields) } else { try await api.add(fields) }
            // Tell the sheet right away: if the login below is refused, a retry must update, not add again.
            created(server.id)
            put(server)
            if let admin {
                server = try await api.setAdmin(server.id, admin)
                // The password or key may have changed even when the summary looks the same.
                dropSession(server.id)
                put(server)
            }
            selection = server.id
        } catch let error as APIError where error.status == 401 {
            expired()
            throw error
        }
    }

    /// Saves the notebook alone, on top of the server as it is now.
    func saveNotebook(_ server: Server, _ text: String) async -> Bool {
        var fields = ServerFields(server)
        fields.notebook = text
        var saved = false
        await attempt { self.put(try await self.api.update(server.id, fields)); saved = true }
        return saved
    }

    /// Throws so the sheet stays open with the message.
    func saveProject(server: String, entry: String?, _ fields: ProjectFields) async throws {
        do {
            if let entry { put(try await api.updateProject(server, entry: entry, fields)) } else { put(try await api.addProject(server, fields)) }
        } catch let error as APIError where error.status == 401 {
            expired()
            throw error
        }
    }

    func removeProject(server: String, entry: String) async {
        await attempt { self.put(try await self.api.removeProject(server, entry: entry)) }
    }

    func remove(_ server: Server) async { await attempt { try await self.api.remove(server.id); self.apply(self.servers.filter { $0.id != server.id }) } }
    func forgetHostKey(_ server: Server) async { await attempt { self.put(try await self.api.forgetHostKeys(server.id)) } }

    private func attempt(_ work: () async throws -> Void) async {
        do { try await work() } catch {
            if (error as? APIError)?.status == 401 { expired() } else { self.error = error.localizedDescription }
        }
    }

    // MARK: Terminal sessions

    func session(for server: Server) -> TerminalSession {
        if let session = sessions[server.id] { return session }
        let session = TerminalSession(), id = server.id
        sessions[id] = session
        // Sessions are created while views build, so publish on the next turn.
        watchers[id] = session.$phase.dropFirst().receive(on: DispatchQueue.main).sink { [weak self] phase in
            guard let self else { return }
            let live = phase == .running
            if live != self.liveIDs.contains(id) { if live { self.liveIDs.insert(id) } else { self.liveIDs.remove(id) } }
        }
        return session
    }

    func connect(_ server: Server) async {
        let api = api
        await session(for: server).connect {
            do { return try await api.connection(server.id) } catch let error as APIError where error.status == 401 {
                expired()
                throw error
            }
        } pin: { [weak self] host, keys in
            try await api.pinHostKeys(server.id, host: host, knownHosts: keys)
            await self?.refresh()
        }
    }

    private func dropSession(_ id: String) {
        watchers[id] = nil
        sessions.removeValue(forKey: id)?.disconnect()
        liveIDs.remove(id)
    }

    func stopAll() { for id in Array(sessions.keys) { dropSession(id) } }
}

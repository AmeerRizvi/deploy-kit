import AppKit
import SwiftTerm
import SwiftUI

enum SSH {
    static func arguments(for c: Connection, directory: URL) -> [String] {
        var args = [
            "-p", String(c.port),
            "-o", "ConnectTimeout=10",
            "-o", "ServerAliveInterval=30",
            "-o", "NumberOfPasswordPrompts=1",
            // Trust only the key Ops has pinned. With none yet, accept the first and pin it.
            "-o", "UserKnownHostsFile=\(directory.appending(path: "known_hosts").path)",
            "-o", "GlobalKnownHostsFile=/dev/null",
            "-o", "UpdateHostKeys=no",
            "-o", "HashKnownHosts=no",
            "-o", "StrictHostKeyChecking=\(c.knownHosts.isEmpty ? "accept-new" : "yes")",
        ]
        switch c.auth {
        case .key:
            args += ["-i", directory.appending(path: "identity").path, "-o", "IdentitiesOnly=yes", "-o", "PreferredAuthentications=publickey"]
        case .password:
            args += ["-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive"]
        }
        return args + ["--", "\(c.user)@\(c.host)"]
    }
}

enum Psql {
    /// Where psql usually lives on a Mac: Homebrew (libpq or postgresql@N) or Postgres.app.
    static func find(fileManager: FileManager = .default) -> String? {
        var candidates = ["/opt/homebrew/bin/psql", "/usr/local/bin/psql", "/opt/homebrew/opt/libpq/bin/psql", "/usr/local/opt/libpq/bin/psql",
                          "/Applications/Postgres.app/Contents/Versions/latest/bin/psql"]
        for prefix in ["/opt/homebrew/opt", "/usr/local/opt"] {
            let versions = ((try? fileManager.contentsOfDirectory(atPath: prefix)) ?? []).filter { $0.hasPrefix("postgresql@") }.sorted().reversed()
            candidates += versions.map { "\(prefix)/\($0)/bin/psql" }
        }
        return candidates.first { fileManager.isExecutableFile(atPath: $0) }
    }

    /// The password goes in a pgpass file, never in the arguments or the environment.
    static func arguments(for c: Connection) -> [String] {
        ["-h", c.host, "-p", String(c.port), "-U", c.user, "-d", "postgres", "-w"]
    }

    /// One pgpass line; `:` and `\` are escaped as the file format requires.
    static func passLine(for c: Connection) -> String {
        func escape(_ v: String) -> String { v.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ":", with: "\\:") }
        return [c.host, String(c.port), "*", c.user, c.password].map(escape).joined(separator: ":") + "\n"
    }
}

/// One SSH or psql session in an embedded terminal. It stays open while you look at other servers.
@MainActor
final class TerminalSession: NSObject, ObservableObject, @MainActor LocalProcessTerminalViewDelegate {
    enum Phase: Equatable { case idle, connecting, running, ended(String?) }
    @Published private(set) var phase = Phase.idle

    let terminal = LocalProcessTerminalView(frame: CGRect(x: 0, y: 0, width: 800, height: 500))
    private var directory: URL?
    private var pinTask: Task<Void, Never>?
    private var stopping = false
    private var kind = ServerKind.ssh
    private static let directoryPrefix = "joyboy-ops-ssh-"

    override init() {
        super.init()
        terminal.processDelegate = self
        terminal.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        terminal.nativeForegroundColor = NSColor(white: 0.9, alpha: 1)
        terminal.nativeBackgroundColor = .black
    }

    var isLive: Bool { phase == .running || phase == .connecting }

    func connect(fetch: () async throws -> Connection, pin: @escaping (_ host: String, _ knownHosts: String) async throws -> Void) async {
        guard !isLive else { return }
        phase = .connecting
        stopping = false
        do {
            let connection = try await fetch()
            // Disconnected, or the server was edited, while the login was being fetched.
            guard phase == .connecting else { return }
            try start(connection)
            if connection.kind == .ssh, connection.knownHosts.isEmpty { watchForHostKey(host: connection.host, pin: pin) }
        } catch {
            cleanUp()
            if phase == .connecting { phase = .ended(error.localizedDescription) }
        }
    }

    private func start(_ c: Connection) throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: Self.directoryPrefix + UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        self.directory = directory
        kind = c.kind
        if c.kind == .postgres { return try startPsql(c, directory: directory) }
        try write(c.knownHosts, to: "known_hosts", in: directory, mode: 0o600)
        if c.auth == .key { try write(c.privateKey, to: "identity", in: directory, mode: 0o600) }
        // ssh asks this helper for the password or passphrase, so neither shows up in its arguments.
        try write("#!/bin/sh\nprintf '%s\\n' \"$OPS_SSH_SECRET\"\n", to: "askpass", in: directory, mode: 0o700)

        var environment = ProcessInfo.processInfo.environment
        environment["OPS_TOKEN"] = nil
        environment["TERM"] = "xterm-256color"
        environment["LANG"] = environment["LANG"] ?? "en_US.UTF-8"
        environment["SSH_ASKPASS"] = directory.appending(path: "askpass").path
        environment["SSH_ASKPASS_REQUIRE"] = "force"
        environment["OPS_SSH_SECRET"] = c.auth == .key ? c.passphrase : c.password
        terminal.startProcess(executable: "/usr/bin/ssh", args: SSH.arguments(for: c, directory: directory), environment: environment.map { "\($0.key)=\($0.value)" })
        phase = .running
    }

    private func startPsql(_ c: Connection, directory: URL) throws {
        guard let psql = Psql.find() else {
            throw APIError(status: 0, message: "psql isn’t installed on this Mac. Install it with: brew install libpq")
        }
        try write(Psql.passLine(for: c), to: "pgpass", in: directory, mode: 0o600)
        var environment = ProcessInfo.processInfo.environment
        environment["OPS_TOKEN"] = nil
        environment["TERM"] = "xterm-256color"
        environment["LANG"] = environment["LANG"] ?? "en_US.UTF-8"
        environment["PGPASSFILE"] = directory.appending(path: "pgpass").path
        environment["PGSSLMODE"] = "require"
        environment["PGCONNECT_TIMEOUT"] = "10"
        environment["PGAPPNAME"] = "Joyboy Ops"
        terminal.startProcess(executable: psql, args: Psql.arguments(for: c), environment: environment.map { "\($0.key)=\($0.value)" })
        phase = .running
    }

    private func write(_ text: String, to name: String, in directory: URL, mode: Int) throws {
        guard FileManager.default.createFile(atPath: directory.appending(path: name).path, contents: Data(text.utf8), attributes: [.posixPermissions: mode]) else {
            throw APIError(status: 0, message: "Couldn’t prepare the SSH session on this Mac.")
        }
    }

    /// ssh writes the new host key to our file as soon as it accepts it.
    private func watchForHostKey(host: String, pin: @escaping (String, String) async throws -> Void) {
        guard let file = directory?.appending(path: "known_hosts") else { return }
        pinTask = Task {
            for _ in 0..<30 {
                try? await Task.sleep(for: .milliseconds(500))
                if Task.isCancelled { return }
                if let keys = try? String(contentsOf: file, encoding: .utf8), keys.hasSuffix("\n") {
                    try? await pin(host, keys)
                    return
                }
            }
        }
    }

    func disconnect() {
        guard isLive else { return }
        stopping = true
        terminal.terminate()
        cleanUp()
        phase = .ended(nil)
    }

    private func cleanUp() {
        pinTask?.cancel()
        if let directory { try? FileManager.default.removeItem(at: directory) }
        directory = nil
    }

    /// Keys left behind by a crash.
    static func removeLeftovers() {
        let temp = FileManager.default.temporaryDirectory
        for url in (try? FileManager.default.contentsOfDirectory(at: temp, includingPropertiesForKeys: nil)) ?? [] where url.lastPathComponent.hasPrefix(directoryPrefix) {
            try? FileManager.default.removeItem(at: url)
        }
    }

    func sizeChanged(source: LocalProcessTerminalView, newCols: Int, newRows: Int) {}
    func setTerminalTitle(source: LocalProcessTerminalView, title: String) {}
    func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
    func processTerminated(source: TerminalView, exitCode: Int32?) {
        guard !stopping else { return }
        cleanUp()
        // ssh uses 255 for its own failures; anything else is just the last command's exit code.
        // SwiftTerm hands over the raw wait status, where that code sits in the high byte.
        // psql uses 2 for a lost or refused connection.
        let failure: Int32 = kind == .ssh ? 255 : 2
        let failed = exitCode.map { $0 == failure || ($0 >> 8) & 0xff == failure } ?? false
        let tool = kind == .ssh ? "SSH" : "psql"
        phase = .ended(failed ? "\(tool) couldn’t connect, or lost the connection. The reason is in the terminal above." : nil)
    }
}

struct TerminalPane: NSViewRepresentable {
    let session: TerminalSession
    func makeNSView(context: Context) -> LocalProcessTerminalView {
        DispatchQueue.main.async { session.terminal.window?.makeFirstResponder(session.terminal) }
        return session.terminal
    }
    func updateNSView(_ view: LocalProcessTerminalView, context: Context) {}
}

import Foundation

// GitHub Actions runners on this Mac. Each one runs as a launchd service (the runner's own
// svc.sh), so it keeps working when this app is closed. The app only watches and controls them.

/// One configured runner folder.
struct LocalRunner: Identifiable, Hashable {
    let folder: URL
    /// The name GitHub shows.
    let name: String
    /// An organisation ("joyboy-ae") or a repository ("AmeerRizvi/pestout").
    let scope: String
    /// The launchd label svc.sh uses, fixed when the runner was configured.
    let serviceLabel: String

    var id: String { folder.path }
    var folderName: String { folder.lastPathComponent }
    var isOrganisation: Bool { !scope.contains("/") }
    var plist: URL { FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/LaunchAgents/\(serviceLabel).plist") }
    var settingsURL: URL? {
        URL(string: isOrganisation ? "https://github.com/organizations/\(scope)/settings/actions/runners" : "https://github.com/\(scope)/settings/actions/runners")
    }

    /// Reads a folder that `config.sh` has set up. nil for anything else.
    static func read(_ folder: URL) -> LocalRunner? {
        struct Metadata: Decodable { let agentName: String; let gitHubUrl: String? }
        // The runner writes .runner with a UTF-8 byte-order mark.
        guard var data = try? Data(contentsOf: folder.appending(path: ".runner")) else { return nil }
        if data.starts(with: [0xEF, 0xBB, 0xBF]) { data.removeFirst(3) }
        guard let meta = try? JSONDecoder().decode(Metadata.self, from: data), let url = meta.gitHubUrl.flatMap(URL.init(string:)) else { return nil }
        let scope = url.pathComponents.dropFirst().joined(separator: "/")
        guard !scope.isEmpty else { return nil }
        let svc = (try? String(contentsOf: folder.appending(path: "svc.sh"), encoding: .utf8)) ?? ""
        return LocalRunner(folder: folder, name: meta.agentName, scope: scope, serviceLabel: serviceLabel(svcScript: svc) ?? defaultLabel(scope: scope, name: meta.agentName))
    }

    static func serviceLabel(svcScript: String) -> String? {
        guard let line = svcScript.split(separator: "\n").first(where: { $0.hasPrefix("SVC_NAME=\"") }) else { return nil }
        return String(line.dropFirst("SVC_NAME=\"".count).prefix { $0 != "\"" }).replacingOccurrences(of: " ", with: "_")
    }

    /// What config.sh writes into svc.sh: owner-repo for a repository, the organisation alone otherwise.
    static func defaultLabel(scope: String, name: String) -> String {
        "actions.runner.\(scope.replacingOccurrences(of: "/", with: "-")).\(name)".replacingOccurrences(of: " ", with: "_")
    }

    static func scan(_ parent: URL) -> [LocalRunner] {
        let children = (try? FileManager.default.contentsOfDirectory(at: parent, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        return children.compactMap(read).sorted { $0.folderName.localizedCaseInsensitiveCompare($1.folderName) == .orderedAscending }
    }
}

/// What a runner is doing, from launchd, the process list and its own log.
struct RunnerStatus: Hashable {
    enum Activity: Hashable { case idle, busy(job: String), unknown }

    var serviceInstalled = false
    var servicePID: Int32?
    /// A listener started some other way, such as from ops-v2's window.
    var manualPID: Int32?
    var activity = Activity.unknown
    var lastLine: String?

    var running: Bool { servicePID != nil || manualPID != nil }

    var label: String {
        if servicePID != nil || manualPID != nil {
            switch activity {
            case .busy(let job): return "Running \(job)"
            case .idle: return manualPID != nil && servicePID == nil ? "Online, outside the service" : "Online"
            case .unknown: return "Starting"
            }
        }
        return serviceInstalled ? "Stopped" : "Not a service yet"
    }

    /// The last thing the runner said about jobs, from its newest diagnostic log.
    static func activity(fromLog text: Substring) -> Activity {
        for line in text.split(separator: "\n").reversed() {
            if let range = line.range(of: "Running job: ") { return .busy(job: String(line[range.upperBound...]).trimmingCharacters(in: .whitespaces)) }
            if line.contains("Listening for Jobs") || line.contains("completed with result") { return .idle }
        }
        return .unknown
    }
}

/// What GitHub says about a runner. nil fields mean GitHub couldn't be asked.
struct RemoteRunner: Decodable, Hashable {
    let id: Int
    let name: String
    let status: String
    let busy: Bool
}

enum Shell {
    struct Result { let status: Int32; let output: String }

    /// Runs a program and collects everything it prints. Never through a shell, so nothing is re-parsed.
    static func run(_ executable: String, _ arguments: [String], in directory: URL? = nil, environment: [String: String] = [:]) async -> Result {
        await withCheckedContinuation { continuation in
            let process = Process(), pipe = Pipe()
            process.executableURL = URL(filePath: executable)
            process.arguments = arguments
            if let directory { process.currentDirectoryURL = directory }
            var env = ProcessInfo.processInfo.environment
            env["OPS_TOKEN"] = nil
            env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
            env.merge(environment) { $1 }
            process.environment = env
            process.standardOutput = pipe
            process.standardError = pipe
            process.standardInput = FileHandle.nullDevice
            let collected = Buffer()
            pipe.fileHandleForReading.readabilityHandler = { handle in collected.append(handle.availableData) }
            process.terminationHandler = { p in
                pipe.fileHandleForReading.readabilityHandler = nil
                collected.append((try? pipe.fileHandleForReading.readToEnd()) ?? Data())
                continuation.resume(returning: Result(status: p.terminationStatus, output: String(decoding: collected.data, as: UTF8.self)))
            }
            do { try process.run() } catch {
                continuation.resume(returning: Result(status: -1, output: error.localizedDescription))
            }
        }
    }

    private final class Buffer: @unchecked Sendable {
        private let lock = NSLock()
        private var bytes = Data()
        func append(_ chunk: Data) { lock.lock(); bytes.append(chunk); lock.unlock() }
        var data: Data { lock.lock(); defer { lock.unlock() }; return bytes }
    }

    static var gh: String? { ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"].first { FileManager.default.isExecutableFile(atPath: $0) } }
}

enum RunnerControl {
    /// Where new runners go. Outside Documents, Desktop and Downloads, which macOS keeps
    /// background services out of.
    static let home = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Runners", directoryHint: .isDirectory)

    /// Folders macOS's privacy protection hides from launchd services.
    static func isProtected(_ folder: URL) -> Bool {
        let home = FileManager.default.homeDirectoryForCurrentUser.standardizedFileURL.path
        let path = folder.standardizedFileURL.path
        return ["Documents", "Desktop", "Downloads"].contains { path == "\(home)/\($0)" || path.hasPrefix("\(home)/\($0)/") }
            || path.hasPrefix("\(home)/Library/Mobile Documents/")
    }

    /// One `launchctl list` for all runners: label → PID (nil when loaded but not running).
    static func services() async -> [String: Int32?] {
        let out = await Shell.run("/bin/launchctl", ["list"]).output
        var result: [String: Int32?] = [:]
        for line in out.split(separator: "\n") {
            let cols = line.split(separator: "\t", omittingEmptySubsequences: false)
            guard cols.count == 3, cols[2].hasPrefix("actions.runner.") else { continue }
            result[String(cols[2])] = Int32(cols[0])
        }
        return result
    }

    /// Listener processes by runner folder, however they were started.
    static func listeners() async -> [String: Int32] {
        let out = await Shell.run("/usr/bin/pgrep", ["-fl", "bin/Runner.Listener"]).output
        var result: [String: Int32] = [:]
        for line in out.split(separator: "\n") {
            let parts = line.split(separator: " ", maxSplits: 1)
            guard parts.count == 2, let pid = Int32(parts[0]), let range = parts[1].range(of: "/bin/Runner.Listener") else { continue }
            result[String(parts[1][..<range.lowerBound])] = pid
        }
        return result
    }

    static func newestLog(_ runner: LocalRunner) -> URL? {
        let diag = runner.folder.appending(path: "_diag")
        let logs = ((try? FileManager.default.contentsOfDirectory(at: diag, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [])
            .filter { $0.lastPathComponent.hasPrefix("Runner_") }
        return logs.max { a, b in
            let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return da < db
        }
    }

    /// The end of a file, without reading all of it. Runner logs grow large.
    static func tail(_ url: URL, bytes: Int = 64_000) -> Substring {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return "" }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        try? handle.seek(toOffset: size > UInt64(bytes) ? size - UInt64(bytes) : 0)
        let text = String(decoding: (try? handle.readToEnd()) ?? Data(), as: UTF8.self)
        return text[...]
    }

    static func status(_ runner: LocalRunner, services: [String: Int32?], listeners: [String: Int32]) -> RunnerStatus {
        var s = RunnerStatus()
        s.serviceInstalled = FileManager.default.fileExists(atPath: runner.plist.path)
        s.servicePID = services[runner.serviceLabel] ?? nil
        if let pid = listeners[runner.folder.path], s.servicePID == nil { s.manualPID = pid }
        if s.running, let log = newestLog(runner) { s.activity = RunnerStatus.activity(fromLog: tail(log)) }
        return s
    }

    // MARK: Actions — all through the runner's own scripts

    static func installService(_ runner: LocalRunner) async throws {
        guard !isProtected(runner.folder) else {
            throw APIError(status: 0, message: "macOS doesn’t let background services read \(runner.folder.deletingLastPathComponent().path). Move this runner into \(home.path) first, or add a new one there.")
        }
        try check(await Shell.run(runner.folder.appending(path: "svc.sh").path, ["install"], in: runner.folder))
        try check(await Shell.run(runner.folder.appending(path: "svc.sh").path, ["start"], in: runner.folder))
    }
    static func start(_ runner: LocalRunner) async throws { try check(await Shell.run(runner.folder.appending(path: "svc.sh").path, ["start"], in: runner.folder)) }
    static func stop(_ runner: LocalRunner) async throws { try check(await Shell.run(runner.folder.appending(path: "svc.sh").path, ["stop"], in: runner.folder)) }

    /// Stops it and removes the launchd service. The folder and registration stay.
    static func uninstallService(_ runner: LocalRunner) async throws {
        _ = await Shell.run(runner.folder.appending(path: "svc.sh").path, ["stop"], in: runner.folder)
        try check(await Shell.run(runner.folder.appending(path: "svc.sh").path, ["uninstall"], in: runner.folder))
    }

    /// Asks a listener started outside the service to shut down cleanly; it deregisters its session first.
    static func interrupt(pid: Int32) { kill(pid, SIGINT) }

    /// A token for config.sh, from the GitHub CLI's own login. Organisations need its admin:org scope.
    static func token(scope: String, purpose: String) async throws -> String {
        guard let gh = Shell.gh else { throw APIError(status: 0, message: "The GitHub CLI isn’t installed. Paste a token from GitHub instead.") }
        let path = scope.contains("/") ? "repos/\(scope)" : "orgs/\(scope)"
        let r = await Shell.run(gh, ["api", "-X", "POST", "\(path)/actions/runners/\(purpose)-token", "--jq", ".token"])
        let token = r.output.trimmingCharacters(in: .whitespacesAndNewlines)
        guard r.status == 0, !token.isEmpty, !token.contains(" ") else {
            throw APIError(status: 0, message: r.output.contains("admin:org")
                ? "Your GitHub CLI login needs the admin:org scope. Run: gh auth refresh -h github.com -s admin:org"
                : "GitHub refused the token request: \(r.output.prefix(200))")
        }
        return token
    }

    static func remote(scope: String) async -> [RemoteRunner]? {
        struct List: Decodable { let runners: [RemoteRunner] }
        guard let gh = Shell.gh else { return nil }
        let path = scope.contains("/") ? "repos/\(scope)" : "orgs/\(scope)"
        let r = await Shell.run(gh, ["api", "\(path)/actions/runners?per_page=100"])
        guard r.status == 0 else { return nil }
        return (try? JSONDecoder().decode(List.self, from: Data(r.output.utf8)))?.runners
    }

    /// Sets up a new runner folder from a runner package already on this Mac, registers it, and
    /// installs it as a service. `log` receives the scripts' output as it goes.
    static func create(parent: URL, folderName: String, scope: String, name: String, token: String, package: URL) async throws -> LocalRunner {
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        let folder = parent.appending(path: folderName, directoryHint: .isDirectory)
        guard !FileManager.default.fileExists(atPath: folder.path) else { throw APIError(status: 0, message: "\(folderName) already exists in \(parent.path).") }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        do {
            try check(await Shell.run("/usr/bin/tar", ["xzf", package.path], in: folder))
            try check(await Shell.run(folder.appending(path: "config.sh").path, [
                "--unattended", "--url", "https://github.com/\(scope)", "--token", token,
                "--name", name, "--work", "_work", "--labels", "joyboy-ops",
            ], in: folder))
        } catch {
            // Nothing registered: leave no half-made folder behind.
            if !FileManager.default.fileExists(atPath: folder.appending(path: ".runner").path) { try? FileManager.default.removeItem(at: folder) }
            throw error
        }
        guard let runner = LocalRunner.read(folder) else { throw APIError(status: 0, message: "The runner was set up but its settings couldn’t be read.") }
        try await installService(runner)
        return runner
    }

    /// Unregisters from GitHub with a removal token. The folder stays until you delete it.
    static func unregister(_ runner: LocalRunner, token: String) async throws {
        try? await uninstallService(runner)
        try check(await Shell.run(runner.folder.appending(path: "config.sh").path, ["remove", "--token", token], in: runner.folder))
    }

    /// The newest runner package in any runner folder, so new runners need no download.
    static func package(in parent: URL) -> URL? {
        let fm = FileManager.default
        let folders = (try? fm.contentsOfDirectory(at: parent, includingPropertiesForKeys: nil)) ?? []
        let packages = folders.flatMap { folder in
            ((try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
                .filter { $0.lastPathComponent.hasPrefix("actions-runner-osx-arm64-") && $0.pathExtension == "gz" }
        }
        return packages.max { $0.lastPathComponent.compare($1.lastPathComponent, options: .numeric) == .orderedAscending }
    }

    private static func check(_ r: Shell.Result) throws {
        guard r.status == 0 else {
            let tail = r.output.split(separator: "\n").suffix(4).joined(separator: "\n")
            throw APIError(status: 0, message: tail.isEmpty ? "The runner script failed (\(r.status))." : tail)
        }
    }
}

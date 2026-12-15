import SwiftUI

/// Runners live on this Mac, not in Ops: everything here comes from launchd, the process list,
/// the runner folders, and GitHub through the GitHub CLI's own login.
@MainActor
final class RunnerStore: ObservableObject {
    struct Row: Identifiable, Hashable {
        let runner: LocalRunner
        var status: RunnerStatus
        /// nil: GitHub couldn't be asked. Some(nil): asked, and it isn't registered there.
        var remote: RemoteRunner??
        var id: String { runner.id }

        var github: (String, Project.Deploy.Tone) {
            switch remote {
            case .none: return ("GitHub unknown", .none)
            case .some(.none): return ("Not on GitHub", .bad)
            case .some(.some(let r)): return r.busy ? ("Busy on GitHub", .running) : r.status == "online" ? ("Online on GitHub", .ok) : ("Offline on GitHub", .bad)
            }
        }
    }

    @Published var parentPath: String { didSet { UserDefaults.standard.set(parentPath, forKey: "runners.parent") } }
    @Published private(set) var rows: [Row] = []
    @Published private(set) var loaded = false
    @Published private(set) var working: Set<String> = []
    /// Scopes GitHub wouldn't list, with the reason.
    @Published private(set) var remoteProblem: String?
    @Published var error: String?

    private var remoteCache: [String: [RemoteRunner]?] = [:]
    private var remoteFetched = Date.distantPast

    init() {
        parentPath = UserDefaults.standard.string(forKey: "runners.parent")
            ?? FileManager.default.homeDirectoryForCurrentUser.appending(path: "Documents/RUNNERS").path
    }

    /// An extra folder to show, such as old runners still waiting to be moved.
    var parent: URL { URL(filePath: (parentPath as NSString).expandingTildeInPath, directoryHint: .isDirectory) }
    /// Every folder shown: where new runners go, then the extra one.
    var folders: [URL] { [RunnerControl.home] + (parent.standardizedFileURL == RunnerControl.home.standardizedFileURL ? [] : [parent]) }
    var onlineCount: Int { rows.filter { $0.status.running }.count }

    /// Local state every call; GitHub at most once a minute unless forced.
    func refresh(github force: Bool = false) async {
        // Folder and log reads stay off the main thread: the first one can wait on macOS's
        // permission prompt for the Documents folder.
        let folders = self.folders
        let runners = await Task.detached { folders.flatMap(LocalRunner.scan) }.value
        async let services = RunnerControl.services()
        async let listeners = RunnerControl.listeners()
        let (svc, lis) = await (services, listeners)
        if force || Date().timeIntervalSince(remoteFetched) > 60 {
            remoteFetched = Date()
            var fresh: [String: [RemoteRunner]?] = [:]
            await withTaskGroup(of: (String, [RemoteRunner]?).self) { group in
                for scope in Set(runners.map(\.scope)) { group.addTask { (scope, await RunnerControl.remote(scope: scope)) } }
                for await (scope, list) in group { fresh[scope] = list }
            }
            remoteCache = fresh
            let blocked = fresh.filter { $0.value == nil }.map(\.key).filter { !$0.contains("/") }.sorted()
            let problem: String? = blocked.isEmpty ? nil : "GitHub won’t list runners for \(blocked.joined(separator: ", ")) until your GitHub CLI login has the admin:org scope."
            if problem != remoteProblem { remoteProblem = problem }
        }
        let cache = remoteCache
        let fresh = await Task.detached {
            runners.map { runner in
                let remote: RemoteRunner?? = cache[runner.scope].map { list in list.map { $0.first { $0.name == runner.name } } } ?? nil
                return Row(runner: runner, status: RunnerControl.status(runner, services: svc, listeners: lis), remote: remote)
            }
        }.value
        if fresh != rows { rows = fresh }
        if !loaded { loaded = true }
    }

    func perform(_ row: Row, _ action: @escaping (LocalRunner) async throws -> Void) async {
        working.insert(row.id)
        defer { working.remove(row.id) }
        do { try await action(row.runner) } catch { self.error = "\(row.runner.folderName): \(error.localizedDescription)" }
        await refresh(github: true)
    }

    /// Moves a runner started elsewhere (such as ops-v2's window) into a launchd service.
    func makeService(_ row: Row) async {
        await perform(row) { runner in
            if let pid = row.status.manualPID {
                RunnerControl.interrupt(pid: pid)
                // The listener ends its GitHub session before it exits; give it time.
                for _ in 0..<40 where kill(pid, 0) == 0 { try await Task.sleep(for: .milliseconds(250)) }
                guard kill(pid, 0) != 0 else { throw APIError(status: 0, message: "The running copy didn’t stop. Stop it in ops-v2, then try again.") }
            }
            try await RunnerControl.installService(runner)
        }
    }

    func restart(_ row: Row) async {
        await perform(row) { runner in
            try await RunnerControl.stop(runner)
            try await RunnerControl.start(runner)
        }
    }

    func unregister(_ row: Row) async {
        await perform(row) { runner in
            let token = try await RunnerControl.token(scope: runner.scope, purpose: "remove")
            try await RunnerControl.unregister(runner, token: token)
        }
    }

    func add(scope: String, folderName: String, name: String, pastedToken: String) async -> Bool {
        working.insert("new")
        defer { working.remove("new") }
        do {
            let folders = self.folders
            guard let package = await Task.detached(operation: { folders.lazy.compactMap(RunnerControl.package).first }).value else {
                throw APIError(status: 0, message: "No runner package (actions-runner-osx-arm64-*.tar.gz) was found in \(folders.map(\.path).joined(separator: " or ")).")
            }
            let trimmed = pastedToken.trimmingCharacters(in: .whitespacesAndNewlines)
            let token = trimmed.isEmpty ? try await RunnerControl.token(scope: scope, purpose: "registration") : trimmed
            _ = try await RunnerControl.create(parent: RunnerControl.home, folderName: folderName, scope: scope, name: name, token: token, package: package)
            await refresh(github: true)
            return true
        } catch {
            self.error = error.localizedDescription
            await refresh(github: true)
            return false
        }
    }
}

struct RunnersView: View {
    @EnvironmentObject private var store: RunnerStore
    @State private var adding = false
    @State private var log: LocalRunner?
    @State private var confirmUnregister: RunnerStore.Row?

    private var groups: [(String, [RunnerStore.Row])] {
        Dictionary(grouping: store.rows) { $0.runner.scope.split(separator: "/").first.map(String.init) ?? $0.runner.scope }
            .sorted { $0.key.localizedCaseInsensitiveCompare($1.key) == .orderedAscending }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            if let problem = store.remoteProblem {
                Label(problem, systemImage: "info.circle").font(.system(size: 12)).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 24).padding(.bottom, 10).frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            if !store.loaded {
                VStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Reading runners… If macOS asks to let Joyboy Ops open your Documents folder, allow it.")
                        .font(.system(size: 12)).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                }
                .frame(maxWidth: 360, maxHeight: .infinity)
            } else if store.rows.isEmpty {
                ContentUnavailableView("No runners in this folder", systemImage: "shippingbox", description: Text(store.folders.map(\.path).joined(separator: "\n")))
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 18) {
                        ForEach(groups, id: \.0) { owner, rows in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(owner).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted).padding(.leading, 2)
                                VStack(spacing: 0) {
                                    ForEach(rows) { row in
                                        RunnerRow(row: row, busy: store.working.contains(row.id), log: { log = row.runner }, unregister: { confirmUnregister = row })
                                        if row.id != rows.last?.id { Divider().overlay(Theme.line) }
                                    }
                                }
                                .background(Theme.panel, in: .rect(cornerRadius: 10))
                                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line) }
                            }
                        }
                    }
                    .padding(.horizontal, 24).padding(.bottom, 24)
                }
            }
        }
        .padding(.top, 36)
        .task {
            while !Task.isCancelled {
                await store.refresh()
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .sheet(isPresented: $adding) { AddRunnerSheet() }
        .sheet(item: $log) { RunnerLogSheet(runner: $0) }
        .confirmationDialog("Remove \(confirmUnregister?.runner.folderName ?? "") from GitHub?", isPresented: Binding(get: { confirmUnregister != nil }, set: { if !$0 { confirmUnregister = nil } }), presenting: confirmUnregister) { row in
            Button("Remove from GitHub", role: .destructive) { Task { await store.unregister(row) } }
        } message: { row in
            Text("This stops the service and unregisters \(row.runner.name) from \(row.runner.scope). Jobs for \(row.runner.scope) then need another runner. The folder stays on this Mac until you delete it.")
        }
        .alert("Runners", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
            Button("OK") { store.error = nil }
        } message: { Text(store.error ?? "") }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Runners").font(.system(size: 22, weight: .semibold))
                Text("\(store.onlineCount) of \(store.rows.count) running · new runners go in \(RunnerControl.home.path)")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle)
            }
            Spacer()
            Button { choose() } label: { Image(systemName: "folder") }.buttonStyle(QuietButton()).help("Also show runners from another folder").accessibilityLabel("Also show runners from another folder")
            Button { Task { await store.refresh(github: true) } } label: { Image(systemName: "arrow.clockwise") }.buttonStyle(QuietButton()).help("Refresh").accessibilityLabel("Refresh runners")
            Button("Add Runner") { adding = true }.buttonStyle(PrimaryButton())
        }
        .padding(.horizontal, 24).padding(.bottom, 14)
    }

    private func choose() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.directoryURL = store.parent
        panel.prompt = "Use Folder"
        if panel.runModal() == .OK, let url = panel.url {
            store.parentPath = url.path
            Task { await store.refresh(github: true) }
        }
    }
}

private struct RunnerRow: View {
    @EnvironmentObject private var store: RunnerStore
    let row: RunnerStore.Row
    let busy: Bool
    let log: () -> Void
    let unregister: () -> Void

    private var tone: Project.Deploy.Tone {
        if case .busy = row.status.activity { return .running }
        if row.status.running { return row.status.servicePID != nil ? .ok : .running }
        return row.status.serviceInstalled ? .bad : .none
    }

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(tone.color).frame(width: 8, height: 8).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(row.runner.folderName).font(.system(size: 13, weight: .medium))
                    Text(row.runner.isOrganisation ? "Whole organisation" : row.runner.scope.split(separator: "/").last.map(String.init) ?? "")
                        .font(.system(size: 11)).foregroundStyle(Theme.muted)
                }
                HStack(spacing: 6) {
                    Text(row.status.label)
                    Text("·")
                    Text(row.github.0).foregroundStyle(row.github.1 == .bad ? Theme.bad : Theme.muted)
                }
                .font(.system(size: 11)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            if busy {
                ProgressView().controlSize(.small)
            } else {
                primary
            }
            Menu {
                Button("Show Log") { log() }
                Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([row.runner.folder]) }
                if let url = row.runner.settingsURL { Link("Open on GitHub", destination: url) }
                if row.status.serviceInstalled {
                    Divider()
                    Button("Remove Service") { Task { await store.perform(row) { try await RunnerControl.uninstallService($0) } } }
                }
                Divider()
                Button("Remove from GitHub…", role: .destructive) { unregister() }
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).frame(width: 28, height: 24)
                .accessibilityLabel("More for \(row.runner.folderName)")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .contentShape(Rectangle())
    }

    @ViewBuilder private var primary: some View {
        let s = row.status
        if !s.serviceInstalled {
            Button(s.manualPID != nil ? "Move to Service" : "Make Service") { Task { await store.makeService(row) } }
                .buttonStyle(QuietButton())
                .help(s.manualPID != nil ? "Stops the copy running outside the service and runs it in the background instead" : "Runs it in the background, at login, without any app open")
        } else if s.servicePID != nil {
            HStack(spacing: 6) {
                Button("Restart") { Task { await store.restart(row) } }.buttonStyle(QuietButton())
                Button("Stop") { Task { await store.perform(row) { try await RunnerControl.stop($0) } } }.buttonStyle(QuietButton())
            }
        } else {
            Button("Start") { Task { await store.perform(row) { try await RunnerControl.start($0) } } }.buttonStyle(QuietButton())
        }
    }
}

private struct AddRunnerSheet: View {
    @EnvironmentObject private var store: RunnerStore
    @Environment(\.dismiss) private var dismiss
    @State private var scope = ""
    @State private var folderName = ""
    @State private var name = ""
    @State private var token = ""
    @State private var editedFolder = false
    @State private var editedName = false

    private var cleanScope: String { scope.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "/")) }
    private var valid: Bool {
        let parts = cleanScope.split(separator: "/")
        return (1...2).contains(parts.count) && parts.allSatisfy { $0.allSatisfy { $0.isLetter || $0.isNumber || "-_.".contains($0) } }
            && !folderName.isEmpty && !folderName.contains("/") && !name.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Add Runner").font(.system(size: 17, weight: .semibold))
            Text("An organisation runner takes jobs from every repository in it. Personal accounts need one runner per repository (owner/repo).")
                .font(.system(size: 12)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            Form {
                TextField("Organisation or owner/repo", text: $scope, prompt: Text("joyboy-ae"))
                    .onChange(of: scope) {
                        let base = cleanScope.split(separator: "/").last.map(String.init) ?? ""
                        if !editedFolder { folderName = cleanScope.replacingOccurrences(of: "/", with: "-") }
                        if !editedName { name = base.isEmpty ? "" : "mac-studio-\(base.lowercased())" }
                    }
                TextField("Folder", text: Binding(get: { folderName }, set: { folderName = $0; editedFolder = true }))
                TextField("Name on GitHub", text: Binding(get: { name }, set: { name = $0; editedName = true }))
                SecureField("Registration token (optional)", text: $token)
            }
            .formStyle(.grouped).scrollDisabled(true)
            Text("Leave the token empty to get one through your GitHub CLI login. Organisations need it to have the admin:org scope. The runner gets the labels self-hosted, macOS, ARM64 and joyboy-ops, and is installed as a background service in \(RunnerControl.home.path).")
                .font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            HStack {
                if store.working.contains("new") { ProgressView().controlSize(.small); Text("Setting up…").font(.system(size: 12)).foregroundStyle(Theme.muted) }
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
                Button("Add") {
                    Task {
                        if await store.add(scope: cleanScope, folderName: folderName, name: name, pastedToken: token) { dismiss() }
                        token = ""
                    }
                }
                .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction)
                .disabled(!valid || store.working.contains("new"))
            }
        }
        .padding(22).frame(width: 480)
    }
}

private struct RunnerLogSheet: View {
    let runner: LocalRunner
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("\(runner.folderName) log").font(.system(size: 15, weight: .semibold))
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
            }
            ScrollViewReader { proxy in
                ScrollView {
                    Text(text.isEmpty ? "No log yet." : text)
                        .font(.system(size: 11, design: .monospaced)).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                    Color.clear.frame(height: 1).id("end")
                }
                .background(Theme.panel, in: .rect(cornerRadius: 8))
                .onChange(of: text) { proxy.scrollTo("end") }
            }
        }
        .padding(18).frame(width: 760, height: 520)
        .task {
            while !Task.isCancelled {
                let runner = runner
                text = await Task.detached { RunnerControl.newestLog(runner).map { String(RunnerControl.tail($0, bytes: 40_000)) } ?? "" }.value
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }
}

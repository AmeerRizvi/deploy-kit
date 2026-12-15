import SwiftUI

struct ServerView: View {
    let server: Server
    @ObservedObject var session: TerminalSession
    /// `true` when opened to add a login.
    let edit: (Bool) -> Void
    @EnvironmentObject private var model: AppModel
    @State private var tab = Tab.overview
    @State private var confirmingRemove = false
    @State private var confirmingForget = false
    @State private var notebook: String?
    @State private var savingNotebook = false
    @State private var projectEditor: ProjectEditRequest?
    @State private var removing: Project?

    enum Tab: String, CaseIterable { case overview = "Overview", terminal = "Terminal" }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.line).frame(height: 1)
            switch tab {
            case .overview: overview
            case .terminal: terminal
            }
        }
        .onAppear { if session.isLive { tab = .terminal } }
        // A connection started elsewhere (the map, the details panel) lands on the terminal.
        .onChange(of: session.phase) { _, phase in if phase == .connecting { tab = .terminal } }
        .confirmationDialog("Remove \(server.name)?", isPresented: $confirmingRemove) {
            Button("Remove Server", role: .destructive) { Task { await model.remove(server) } }
        } message: { Text("This deletes its saved logins from Ops, on the web too. The machine itself isn’t touched.") }
        .confirmationDialog("Forget the host key for \(server.name)?", isPresented: $confirmingForget) {
            Button("Forget Host Key", role: .destructive) { Task { await model.forgetHostKey(server) } }
        } message: { Text("Do this only if you reinstalled the server. The next connection will trust whatever key it presents.") }
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })) {
            Button("Remove", role: .destructive) {
                guard let entry = removing?.entryId else { return }
                Task { await model.removeProject(server: server.id, entry: entry) }
            }
        } message: { Text(removing?.app == nil ? "This removes it from the map, on every Mac." : "Only the notes go. The Ops app stays.") }
        .sheet(item: $projectEditor) { ProjectEditor(server: $0.server, project: $0.project) }
    }

    private var header: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(server.name).font(.system(size: 18, weight: .semibold))
                Text(server.host).font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.muted).textSelection(.enabled)
            }
            .lineLimit(1)
            Spacer()
            Picker("View", selection: $tab) { ForEach(Tab.allCases, id: \.self) { Text($0.rawValue) } }
                .pickerStyle(.segmented).labelsHidden().fixedSize()
            if session.isLive {
                Button("Disconnect") { session.disconnect() }.buttonStyle(QuietButton())
            } else if server.admin == nil {
                Button("Add login") { edit(true) }.buttonStyle(PrimaryButton())
            } else {
                Button("Connect", action: connect).buttonStyle(PrimaryButton())
            }
            Menu {
                Button("Edit…") { edit(false) }
                Button("Copy Address") { copy(server.host) }
                if let command = server.connectCommand { Button("Copy \(server.kind == .ssh ? "SSH" : "psql") Command") { copy(command) } }
                if server.hostKeyPinned { Button("Forget Host Key…") { confirmingForget = true } }
                Divider()
                Button("Remove…", role: .destructive) { confirmingRemove = true }
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("More")
        }
        .padding(.horizontal, 22).padding(.vertical, 14)
    }

    private func connect() {
        tab = .terminal
        Task { await model.connect(server) }
    }

    // MARK: Overview

    private var overview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                card("Access") {
                    row("Type", server.kind.label)
                    row("Your login", server.admin.map { "\($0.user) · port \($0.port) · \(server.kind == .ssh ? $0.auth.label : "Password")" } ?? "Not set")
                    if server.kind == .ssh {
                        row("Deploy access", server.deployAccess ? "Set up" : "Not set")
                        row("Host key", server.hostKeyPinned ? "Pinned for all your Macs" : server.deployAccess ? "From deploy access" : "Pinned on first connection")
                        row("Chip", server.arch == "arm64" ? "ARM (arm64)" : "Intel/AMD (amd64)", last: server.note.isEmpty)
                    }
                    if !server.note.isEmpty { row("Note", server.note, last: true) }
                }
                card("Billing") {
                    if let billing = server.billing {
                        row("Cost", billing.priceText ?? "—")
                        row(billing.cycle.dateLabel, billing.dateText().map { "\($0) · \(billing.relativeText() ?? "")" } ?? "—",
                            tone: billing.needsAttention ? Theme.bad : nil, last: billing.account.isEmpty)
                        if !billing.account.isEmpty { row("Account", billing.account, last: true) }
                    } else {
                        Text("Not tracked. Edit the server to add the account, cost and renewal date.").foregroundStyle(Theme.muted).padding(16)
                    }
                }
                card(server.kind == .postgres ? "Databases" : "Projects", action: ("Add", { projectEditor = .init(server: server, project: nil) })) {
                    if server.projects.isEmpty {
                        Text(server.kind == .postgres ? "No databases written down yet." : "No projects yet. Apps that Ops deploys here show up by themselves.")
                            .foregroundStyle(Theme.muted).padding(16)
                    }
                    ForEach(server.projects) { project in projectRow(project, last: project == server.projects.last) }
                }
                notebookCard
            }
            .frame(maxWidth: 760, alignment: .leading).padding(22).frame(maxWidth: .infinity)
        }
    }

    private var notebookCard: some View {
        let text = notebook ?? server.notebook
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Notebook").font(.system(size: 13, weight: .semibold))
                Spacer()
                if notebook != nil && notebook != server.notebook {
                    Button("Revert") { notebook = nil }.buttonStyle(.plain).foregroundStyle(Theme.muted).font(.system(size: 12))
                    Button(savingNotebook ? "Saving…" : "Save") {
                        Task {
                            savingNotebook = true
                            if await model.saveNotebook(server, text) { notebook = nil }
                            savingNotebook = false
                        }
                    }
                    .buttonStyle(PrimaryButton()).disabled(savingNotebook).keyboardShortcut("s")
                }
            }
            TextEditor(text: Binding(get: { text }, set: { notebook = $0 }))
                .font(.system(size: 12.5, design: .monospaced)).scrollContentBackground(.hidden)
                .padding(10).frame(minHeight: 160)
                .background(Theme.panel, in: .rect(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line) }
                .accessibilityLabel("Server notebook")
            Text("Shared with Ops on every Mac. Don’t put passwords here; the login above is encrypted, this isn’t.")
                .font(.system(size: 11)).foregroundStyle(Theme.muted)
        }
    }

    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private func card(_ title: String, action: (String, () -> Void)? = nil, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.system(size: 13, weight: .semibold))
                Spacer()
                if let action { Button(action: action.1) { Label(action.0, systemImage: "plus") }.buttonStyle(.plain).font(.system(size: 12, weight: .medium)) }
            }
            VStack(alignment: .leading, spacing: 0, content: content)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.panel, in: .rect(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line) }
        }
    }

    private func line(_ last: Bool) -> some View { Rectangle().fill(last ? .clear : Theme.line).frame(height: 1).padding(.leading, 16) }

    private func row(_ label: String, _ value: String, tone: Color? = nil, last: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(Theme.muted).frame(width: 120, alignment: .leading)
            Text(value).foregroundStyle(tone ?? .white).textSelection(.enabled)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .overlay(alignment: .bottom) { line(last) }
    }

    private func projectRow(_ project: Project, last: Bool) -> some View {
        HStack(spacing: 12) {
            Text(project.initials).font(.system(size: 10, weight: .bold)).frame(width: 28, height: 28).background(Theme.raised, in: .rect(cornerRadius: 6))
            VStack(alignment: .leading, spacing: 2) {
                Text(project.name).fontWeight(.medium)
                Text([project.environment, project.app.map { "Ops app \($0)" } ?? "", project.repo].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 11)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer()
            if let url = project.url {
                Link(destination: url) { Text(url.host() ?? project.location).font(.system(size: 11)) }.foregroundStyle(Theme.muted).help(project.location)
            } else if !project.location.isEmpty {
                Text(project.location).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle)
            }
            if let deploy = project.deploy {
                if let version = deploy.shortVersion { Text(version).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted) }
                HStack(spacing: 5) { Circle().fill(deploy.tone.color).frame(width: 6, height: 6); Text(deploy.statusLabel) }
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(deploy.tone.color)
            }
            Menu {
                Button(project.entryId == nil ? "Add Details…" : "Edit…") { projectEditor = .init(server: server, project: project) }
                if let app = project.app { Link("Open in Ops", destination: model.panel.appending(path: "apps/\(app)")) }
                if let repo = project.repoURL { Link("Open Repository", destination: repo) }
                if project.entryId != nil { Divider(); Button("Remove…", role: .destructive) { removing = project } }
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("Project actions")
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .contentShape(.rect)
        .onTapGesture(count: 2) { projectEditor = .init(server: server, project: project) }
        .overlay(alignment: .bottom) { line(last) }
        .help(project.notes)
    }

    // MARK: Terminal

    @ViewBuilder private var terminal: some View {
        switch session.phase {
        case .idle:
            ContentUnavailableView {
                Label(server.admin == nil ? "No login saved" : "Not connected", systemImage: "terminal")
            } description: {
                Text(server.admin == nil ? "Add your own login to open a terminal here. It’s kept apart from the deploy key."
                     : server.kind == .postgres ? "Opens psql as \(server.admin!.user)." : "Opens an SSH session as \(server.admin!.user).")
            } actions: {
                if server.admin == nil { Button("Add login") { edit(true) }.buttonStyle(PrimaryButton()) }
                else { Button("Connect", action: connect).buttonStyle(PrimaryButton()) }
            }
        case .connecting:
            ProgressView("Getting your login from Ops…").controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
        case .running, .ended:
            VStack(spacing: 0) {
                TerminalPane(session: session).padding(10)
                if case let .ended(message) = session.phase {
                    HStack {
                        Image(systemName: message == nil ? "checkmark.circle" : "exclamationmark.triangle.fill").foregroundStyle(message == nil ? Theme.muted : Theme.bad)
                        Text(message ?? "Session ended.")
                        Spacer()
                        Button("Reconnect", action: connect).buttonStyle(QuietButton())
                    }
                    .padding(12).background(Theme.panel)
                }
            }
        }
    }
}

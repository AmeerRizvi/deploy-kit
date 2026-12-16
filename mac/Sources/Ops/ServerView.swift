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
    @State private var copied: String?

    enum Tab: String, CaseIterable { case overview = "Overview", terminal = "Terminal" }

    var body: some View {
        VStack(spacing: 0) {
            header
            switch tab {
            case .overview: overview
            case .terminal: terminal
            }
        }
        // Pinned to the top: without this a short terminal placeholder centred the whole page.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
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
            Button { model.selection = AppModel.map } label: { Image(systemName: "chevron.left").font(.system(size: 13, weight: .semibold)) }
                .buttonStyle(QuietButton()).keyboardShortcut("[").help("Back to the map (⌘[)").accessibilityLabel("Back to the map")
            Image(systemName: server.kind.symbol).font(.system(size: 15)).frame(width: 36, height: 36)
                .background(Theme.well, in: .rect(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(server.name).font(.system(size: 17, weight: .semibold))
                    status
                }
                Text(server.admin.map { "\($0.user)@\(server.host)" } ?? server.host)
                    .font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Theme.muted).textSelection(.enabled)
            }
            .lineLimit(1)
            .frame(maxWidth: 280, alignment: .leading)
            Spacer(minLength: 16)
            Button { edit(false) } label: { Label("Edit", systemImage: "pencil") }.buttonStyle(QuietButton())
            primaryAction
        }
        // Centred on the page so they stay put while the buttons beside them change.
        .overlay {
            GlassTabs(items: [.init(value: Tab.overview, title: "Overview", symbol: "list.bullet.rectangle"),
                              .init(value: Tab.terminal, title: "Terminal", symbol: "terminal")],
                      selected: tab) { tab = $0 }
        }
        .padding(.horizontal, 22).padding(.top, 12).padding(.bottom, 14)
    }

    /// On the Terminal tab, Connect and Reconnect live in the terminal area instead.
    @ViewBuilder private var primaryAction: some View {
        if session.isLive {
            Button { session.disconnect() } label: { Label("Disconnect", systemImage: "stop.fill") }.buttonStyle(QuietButton())
        } else if session.phase == .connecting {
            ProgressView().controlSize(.small)
        } else if server.admin == nil {
            Button("Add login") { edit(true) }.buttonStyle(PrimaryButton())
        } else if tab == .overview {
            Button(action: connect) { Label("Connect", systemImage: "terminal") }.buttonStyle(PrimaryButton())
                .keyboardShortcut(.return, modifiers: .command).help("Connect (⌘↩)")
        }
    }

    private var status: some View {
        let (label, color): (String, Color) = switch session.phase {
        case .running: ("Connected", Theme.ok)
        case .connecting: ("Connecting", Theme.running)
        case .ended(let message): (message == nil ? "Ended" : "Disconnected", message == nil ? Theme.muted : Theme.bad)
        case .idle: ("", .clear)
        }
        return Group {
            if !label.isEmpty {
                HStack(spacing: 5) { Circle().fill(color).frame(width: 6, height: 6); Text(label) }
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(color)
                    .padding(.horizontal, 8).frame(height: 20)
                    .background(color.opacity(0.12), in: .capsule)
            }
        }
    }

    private func connect() {
        tab = .terminal
        Task { await model.connect(server) }
    }

    // MARK: Overview

    private var overview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 8) {
                    if let command = server.connectCommand { copyButton(server.kind == .ssh ? "SSH command" : "psql command", command) }
                    copyButton("Address", server.host)
                    Spacer()
                }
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
                manageCard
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
                .padding(12).frame(minHeight: 160)
                .background(Theme.card, in: .rect(cornerRadius: 14))
                .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.white.opacity(0.08)) }
                .accessibilityLabel("Server notebook")
            Text("Shared with Ops on every Mac. Don’t put passwords here; the login above is encrypted, this isn’t.")
                .font(.system(size: 11)).foregroundStyle(Theme.muted)
        }
    }

    private var manageCard: some View {
        card("Manage") {
            if server.kind == .ssh && server.hostKeyPinned {
                manageRow("Forget host key", "Only if you reinstalled the server. The next connection trusts whatever key it presents.",
                          button: "Forget…") { confirmingForget = true }
            }
            manageRow("Remove server", "Deletes its saved logins from Ops, on the web too. The machine itself isn’t touched.",
                      button: "Remove…", destructive: true, last: true) { confirmingRemove = true }
        }
    }

    private func manageRow(_ title: String, _ detail: String, button: String, destructive: Bool = false, last: Bool = false, action: @escaping () -> Void) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).fontWeight(.medium)
                Text(detail).font(.system(size: 11)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
            Button(action: action) { Text(button).foregroundStyle(destructive ? Theme.bad : .white) }.buttonStyle(QuietButton())
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .overlay(alignment: .bottom) { line(last) }
    }

    private func copyButton(_ title: String, _ text: String) -> some View {
        Button {
            copy(text)
            withAnimation(.easeOut(duration: 0.15)) { copied = title }
            Task {
                try? await Task.sleep(for: .seconds(1.4))
                withAnimation(.easeOut(duration: 0.15)) { if copied == title { copied = nil } }
            }
        } label: {
            Label(copied == title ? "Copied" : "Copy \(title)", systemImage: copied == title ? "checkmark" : "doc.on.doc")
                .font(.system(size: 12, weight: .medium))
        }
        .buttonStyle(QuietButton()).help(text)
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
                .background(Theme.card, in: .rect(cornerRadius: 14))
                .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.white.opacity(0.08)) }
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
            HStack(spacing: 2) {
                iconButton("pencil", project.entryId == nil ? "Add details" : "Edit") { projectEditor = .init(server: server, project: project) }
                if let app = project.app { iconLink("arrow.up.right.square", "Open in Ops", model.panel.appending(path: "apps/\(app)")) }
                if let repo = project.repoURL { iconLink("chevron.left.forwardslash.chevron.right", "Open repository", repo) }
                if project.entryId != nil { iconButton("trash", "Remove") { removing = project } }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .contentShape(.rect)
        .onTapGesture(count: 2) { projectEditor = .init(server: server, project: project) }
        .overlay(alignment: .bottom) { line(last) }
        .help(project.notes)
    }

    private func iconButton(_ symbol: String, _ help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: 11, weight: .medium)).frame(width: 26, height: 24).contentShape(.rect) }
            .buttonStyle(.plain).foregroundStyle(Theme.muted).help(help).accessibilityLabel(help)
    }

    private func iconLink(_ symbol: String, _ help: String, _ url: URL) -> some View {
        Link(destination: url) { Image(systemName: symbol).font(.system(size: 11, weight: .medium)).frame(width: 26, height: 24).contentShape(.rect) }
            .foregroundStyle(Theme.muted).help(help).accessibilityLabel(help)
    }

    // MARK: Terminal

    @ViewBuilder private var terminal: some View {
        switch session.phase {
        case .idle:
            VStack(spacing: 14) {
                Image(systemName: server.admin == nil ? "key" : "terminal").font(.system(size: 26, weight: .light)).foregroundStyle(Theme.muted)
                    .frame(width: 64, height: 64).glass(in: .rect(cornerRadius: 18))
                Text(server.admin == nil ? "No login saved" : "Ready to connect").font(.system(size: 17, weight: .semibold))
                Text(server.admin == nil ? "Add your own login to open a terminal here. It’s kept apart from the deploy key."
                     : server.kind == .postgres ? "Opens psql as \(server.admin!.user)." : "Opens an SSH session as \(server.admin!.user).")
                    .font(.system(size: 12.5)).foregroundStyle(Theme.muted).multilineTextAlignment(.center).frame(maxWidth: 340)
                if server.admin == nil {
                    Button("Add login") { edit(true) }.buttonStyle(PrimaryButton()).padding(.top, 4)
                } else {
                    Button(action: connect) { Label("Connect", systemImage: "terminal") }.buttonStyle(PrimaryButton())
                        .keyboardShortcut(.return, modifiers: .command).padding(.top, 4)
                    if let command = server.connectCommand {
                        Text(command).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted.opacity(0.8))
                            .lineLimit(1).truncationMode(.middle).textSelection(.enabled).frame(maxWidth: 420)
                    }
                    Text("⌘↩ to connect").font(.system(size: 11)).foregroundStyle(Theme.muted.opacity(0.6))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.bottom, 40)
        case .connecting:
            VStack(spacing: 10) {
                ProgressView().controlSize(.regular)
                Text("Getting your login from Ops…").font(.system(size: 12.5)).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .running, .ended:
            VStack(spacing: 10) {
                TerminalPane(session: session)
                    .padding(12)
                    .background(Color(white: 0.04), in: .rect(cornerRadius: 14))
                    .clipShape(.rect(cornerRadius: 14))
                    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.white.opacity(0.08)) }
                if case let .ended(message) = session.phase {
                    HStack(spacing: 10) {
                        Image(systemName: message == nil ? "checkmark.circle" : "exclamationmark.triangle.fill").foregroundStyle(message == nil ? Theme.muted : Theme.bad)
                        Text(message ?? "Session ended.").font(.system(size: 12.5)).lineLimit(2)
                        Spacer()
                        Button { connect() } label: { Label("Reconnect", systemImage: "arrow.clockwise") }.buttonStyle(PrimaryButton())
                            .keyboardShortcut(.return, modifiers: .command)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .glass(in: .capsule)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 16)
            .animation(.easeOut(duration: 0.2), value: session.phase)
        }
    }
}

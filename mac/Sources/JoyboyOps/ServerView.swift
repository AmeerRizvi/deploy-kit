import SwiftUI

struct ServerView: View {
    let server: Server
    @ObservedObject var session: TerminalSession
    let edit: () -> Void
    @EnvironmentObject private var model: AppModel
    @State private var tab = Tab.overview
    @State private var confirmingRemove = false
    @State private var confirmingForget = false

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
        .confirmationDialog("Remove \(server.name)?", isPresented: $confirmingRemove) {
            Button("Remove Server", role: .destructive) { Task { await model.remove(server) } }
        } message: { Text("This deletes its saved logins from Ops, on the web too. The machine itself isn’t touched.") }
        .confirmationDialog("Forget the host key for \(server.name)?", isPresented: $confirmingForget) {
            Button("Forget Host Key", role: .destructive) { Task { await model.forgetHostKey(server) } }
        } message: { Text("Do this only if you reinstalled the server. The next connection will trust whatever key it presents.") }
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
                Button("Add login", action: edit).buttonStyle(PrimaryButton())
            } else {
                Button("Connect", action: connect).buttonStyle(PrimaryButton())
            }
            Menu {
                Button("Edit…", action: edit)
                Button("Copy Address") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(server.host, forType: .string)
                }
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
                    row("Your login", server.admin.map { "\($0.user) · port \($0.port) · \($0.auth.label)" } ?? "Not set")
                    row("Deploy access", server.deployAccess ? "Set up" : "Not set")
                    row("Host key", server.hostKeyPinned ? "Pinned for all your Macs" : server.deployAccess ? "From deploy access" : "Pinned on first connection")
                    row("Chip", server.arch == "arm64" ? "ARM (arm64)" : "Intel/AMD (amd64)", last: server.note.isEmpty)
                    if !server.note.isEmpty { row("Note", server.note, last: true) }
                }
                card("Apps on this server") {
                    if server.apps.isEmpty {
                        Text("No apps deploy here yet. Assign one in Ops on the web.").foregroundStyle(Theme.muted).padding(16)
                    }
                    ForEach(server.apps) { app in appRow(app, last: app == server.apps.last) }
                }
            }
            .frame(maxWidth: 760, alignment: .leading).padding(22).frame(maxWidth: .infinity)
        }
    }

    private func card(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 13, weight: .semibold))
            VStack(alignment: .leading, spacing: 0, content: content)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.panel, in: .rect(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.line) }
        }
    }

    private func line(_ last: Bool) -> some View { Rectangle().fill(last ? .clear : Theme.line).frame(height: 1).padding(.leading, 16) }

    private func row(_ label: String, _ value: String, last: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(Theme.muted).frame(width: 120, alignment: .leading)
            Text(value).textSelection(.enabled)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .overlay(alignment: .bottom) { line(last) }
    }

    private func appRow(_ app: ServerApp, last: Bool) -> some View {
        let color: Color = switch app.tone { case .ok: Theme.ok; case .bad: Theme.bad; case .running: Theme.running; case .none: Theme.muted }
        return Link(destination: model.panel.appending(path: "apps/\(app.name)")) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(app.name).fontWeight(.medium).foregroundStyle(.white)
                    Text(app.repo).font(.system(size: 11)).foregroundStyle(Theme.muted)
                }
                Spacer()
                if let version = app.shortVersion { Text(version).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted) }
                if let date = app.deployedAt { Text(date, format: .relative(presentation: .named)).font(.system(size: 11)).foregroundStyle(Theme.muted) }
                HStack(spacing: 5) { Circle().fill(color).frame(width: 6, height: 6); Text(app.statusLabel) }
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(color)
                Image(systemName: "arrow.up.right").font(.system(size: 10)).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .contentShape(.rect)
            .overlay(alignment: .bottom) { line(last) }
        }
        .buttonStyle(.plain).help("Open in Ops on the web")
    }

    // MARK: Terminal

    @ViewBuilder private var terminal: some View {
        switch session.phase {
        case .idle:
            ContentUnavailableView {
                Label(server.admin == nil ? "No login saved" : "Not connected", systemImage: "terminal")
            } description: {
                Text(server.admin == nil ? "Add your own SSH login to open a terminal here. It’s kept apart from the deploy key." : "Opens an SSH session as \(server.admin!.user).")
            } actions: {
                if server.admin == nil { Button("Add login", action: edit).buttonStyle(PrimaryButton()) }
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

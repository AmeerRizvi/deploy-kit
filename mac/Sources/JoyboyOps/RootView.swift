import SwiftUI

struct EditorRequest: Identifiable {
    let id = UUID()
    let server: Server?
    /// Opened to add a login, so its section starts switched on.
    var addingLogin = false
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var editor: EditorRequest?
    @State private var search = ""

    var body: some View {
        Group {
            if case let .signedIn(login) = model.account { console(login) } else { SignInView() }
        }
        .background(Theme.background)
        .alert("Joyboy Ops", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK") { model.error = nil }
        } message: { Text(model.error ?? "") }
    }

    private func console(_ login: String) -> some View {
        NavigationSplitView {
            sidebar(login).navigationSplitViewColumnWidth(min: 210, ideal: 240, max: 320)
        } detail: {
            Group {
                if model.selection == AppModel.runners {
                    RunnersView()
                } else if model.selection == AppModel.map && (model.loaded && !model.servers.isEmpty) {
                    ServerMapView(search: search)
                } else if let server = model.servers.first(where: { $0.id == model.selection }) {
                    ServerView(server: server, session: model.session(for: server), edit: { editor = .init(server: server, addingLogin: $0) }).id(server.id)
                } else if model.loaded {
                    ContentUnavailableView {
                        Label("No servers yet", systemImage: "server.rack")
                    } description: { Text("Servers you add here also appear in Ops on the web.") } actions: {
                        Button("Add server") { editor = .init(server: nil) }.buttonStyle(PrimaryButton())
                        Button("Import from ops-v2") { model.showingImport = true }.buttonStyle(QuietButton())
                    }
                } else if let offline = model.offline {
                    ContentUnavailableView {
                        Label("Can’t reach Ops", systemImage: "wifi.slash")
                    } description: { Text(offline) } actions: {
                        Button("Try again") { Task { await model.refresh() } }.buttonStyle(PrimaryButton())
                    }
                } else { ProgressView().controlSize(.small) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .ignoresSafeArea(edges: .top)
        }
        .sheet(isPresented: $model.showingImport) { ImportSheet() }
        .sheet(item: $editor) { ServerEditor(server: $0.server, addingLogin: $0.addingLogin) }
        // Restarts when the app comes forward, so data is fresh the moment you look at it.
        .task(id: scenePhase) {
            while !Task.isCancelled {
                await model.refresh()
                if scenePhase == .background { return }
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    private var shown: [Server] {
        model.servers.filter { $0.matches(search) }
    }

    private func sidebar(_ login: String) -> some View {
        List(selection: $model.selection) {
            Label {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Overview").font(.system(size: 13, weight: .medium))
                    Text("Servers and what runs on them").font(.system(size: 11)).foregroundStyle(Theme.muted)
                }
            } icon: { Image(systemName: "point.3.connected.trianglepath.dotted").foregroundStyle(Theme.muted) }
                .padding(.vertical, 3)
                .tag(AppModel.map)
            RunnersSidebarRow().tag(AppModel.runners)
            Section("Servers") {
                ForEach(shown) { server in
                    HStack(spacing: 10) {
                        Image(systemName: server.kind.symbol).foregroundStyle(Theme.muted).frame(width: 18)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(server.name).font(.system(size: 13, weight: .medium))
                            Text(server.admin.map { "\($0.user)@\(server.host)" } ?? server.host).font(.system(size: 11)).foregroundStyle(Theme.muted).truncationMode(.middle)
                        }
                        .lineLimit(1)
                        Spacer(minLength: 0)
                        if server.needsAttention {
                            Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.bad)
                                .help(server.billing?.needsAttention == true ? "Billing: \(server.billing!.dateText() ?? "")" : "An app’s last deploy didn’t succeed")
                        }
                        if model.liveIDs.contains(server.id) {
                            Circle().fill(Theme.ok).frame(width: 7, height: 7).help("Terminal connected").accessibilityLabel("Terminal connected")
                        }
                    }
                    .padding(.vertical, 3)
                    .tag(server.id)
                }
            }
        }
        .searchable(text: $search, placement: .sidebar, prompt: "Find a server or project")
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                if model.loaded, let offline = model.offline {
                    Label("Can’t reach Ops", systemImage: "wifi.slash").font(.system(size: 11)).foregroundStyle(Theme.running).help(offline)
                }
                HStack {
                    ActionMenu(items: {
                        [.link("Open Ops on the web", model.panel),
                         .action("Import from ops-v2…") { model.showingImport = true },
                         .divider,
                         .action("Sign Out") { Task { await model.signOut() } }]
                    }) {
                        HStack(spacing: 4) {
                            Label(login.isEmpty ? "Account" : login, systemImage: "person.crop.circle")
                            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
                        }
                        .foregroundStyle(.primary)
                    }
                    Spacer()
                    Button { editor = .init(server: nil) } label: { Image(systemName: "plus") }
                        .buttonStyle(.borderless).keyboardShortcut("n").help("Add server").accessibilityLabel("Add server")
                }
            }
            .padding(12)
            .overlay(alignment: .top) { Rectangle().fill(Theme.line).frame(height: 1) }
        }
    }
}

struct SignInView: View {
    @EnvironmentObject private var model: AppModel
    @State private var editingAddress = false

    var body: some View {
        VStack(spacing: 14) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 96, height: 96)
            Text("Joyboy Ops").font(.system(size: 24, weight: .semibold))
            Text("Your servers, from the same Ops you deploy with.").foregroundStyle(Theme.muted)
            if model.account == .signingIn {
                ProgressView().controlSize(.small).padding(.top, 10)
                Text("Finish signing in in your browser").font(.callout).foregroundStyle(Theme.muted)
            } else {
                Button("Sign in with GitHub") { Task { await model.signIn() } }
                    .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction).padding(.top, 10)
                if editingAddress {
                    TextField("Ops address", text: $model.panelAddress).textFieldStyle(.roundedBorder).frame(width: 260)
                } else {
                    Button(model.panelAddress.replacingOccurrences(of: "https://", with: "")) { editingAddress = true }
                        .buttonStyle(.plain).font(.callout).foregroundStyle(Theme.muted).help("Change the Ops address")
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Watches the runner store on its own, so runner updates redraw this row and not the window.
private struct RunnersSidebarRow: View {
    @EnvironmentObject private var runners: RunnerStore

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 1) {
                Text("Runners").font(.system(size: 13, weight: .medium))
                Text(runners.loaded ? "\(runners.onlineCount) of \(runners.rows.count) running on this Mac" : "Build machines on this Mac")
                    .font(.system(size: 11)).foregroundStyle(Theme.muted)
            }
        } icon: { Image(systemName: "shippingbox").foregroundStyle(Theme.muted) }
            .padding(.vertical, 3)
    }
}

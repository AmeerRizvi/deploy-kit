import SwiftUI

struct EditorRequest: Identifiable { let id = UUID(); let server: Server? }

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
                if let server = model.servers.first(where: { $0.id == model.selection }) {
                    ServerView(server: server, session: model.session(for: server), edit: { editor = .init(server: server) }).id(server.id)
                } else if model.loaded {
                    ContentUnavailableView {
                        Label("No servers yet", systemImage: "server.rack")
                    } description: { Text("Servers you add here also appear in Ops on the web.") } actions: {
                        Button("Add server") { editor = .init(server: nil) }.buttonStyle(PrimaryButton())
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
        .sheet(item: $editor) { ServerEditor(server: $0.server) }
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
        search.isEmpty ? model.servers : model.servers.filter { server in
            ([server.name, server.host] + server.apps.map(\.name)).contains { $0.localizedCaseInsensitiveContains(search) }
        }
    }

    private func sidebar(_ login: String) -> some View {
        List(selection: $model.selection) {
            Section("Servers") {
                ForEach(shown) { server in
                    HStack(spacing: 10) {
                        Image(systemName: "server.rack").foregroundStyle(Theme.muted).frame(width: 18)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(server.name).font(.system(size: 13, weight: .medium))
                            Text(server.host).font(.system(size: 11)).foregroundStyle(Theme.muted)
                        }
                        .lineLimit(1)
                        Spacer(minLength: 0)
                        if server.apps.contains(where: { $0.tone == .bad }) {
                            Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.bad).help("An app’s last deploy didn’t succeed")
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
        .searchable(text: $search, placement: .sidebar, prompt: "Find a server or app")
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                if model.loaded, let offline = model.offline {
                    Label("Can’t reach Ops", systemImage: "wifi.slash").font(.system(size: 11)).foregroundStyle(Theme.running).help(offline)
                }
                HStack {
                    Menu {
                        Link("Open Ops on the web", destination: model.panel)
                        Divider()
                        Button("Sign Out") { Task { await model.signOut() } }
                    } label: { Label(login.isEmpty ? "Account" : login, systemImage: "person.crop.circle") }
                        .menuStyle(.borderlessButton).fixedSize()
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

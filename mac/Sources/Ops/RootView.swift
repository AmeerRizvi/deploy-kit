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
    @State private var lastInfrastructure: String? = AppModel.map
    private static let barHeight: CGFloat = 38

    var body: some View {
        Group {
            if case let .signedIn(login) = model.account { console(login) } else { SignInView() }
        }
        .background(Theme.background)
        .alert("Ops", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK") { model.error = nil }
        } message: { Text(model.error ?? "") }
    }

    private var onRunners: Bool { model.selection == AppModel.runners }

    private func console(_ login: String) -> some View {
        let onMap = model.selection == AppModel.map && model.loaded && !model.servers.isEmpty
        return ZStack(alignment: .top) {
            Group {
                if onRunners {
                    RunnersView()
                } else if model.selection == AppModel.map && (model.loaded && !model.servers.isEmpty) {
                    ServerMapView(search: $search, topInset: Self.barHeight)
                } else if let server = model.servers.first(where: { $0.id == model.selection }) {
                    ServerView(server: server, session: model.session(for: server), edit: { editor = .init(server: server, addingLogin: $0) }).id(server.id)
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
            // The map runs under the floating tab bar; other screens start below it.
            .padding(.top, onMap ? 0 : Self.barHeight)
            tabBar(login)
        }
        .background(Theme.background)
        .ignoresSafeArea(edges: .top)
        .onChange(of: model.selection) { _, selection in if selection != AppModel.runners { lastInfrastructure = selection } }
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

    /// Sits in the title bar beside the window buttons, which are centred 14 points down.
    private func tabBar(_ login: String) -> some View {
        ZStack {
            GlassTabs(items: [.init(value: false, title: "Infrastructure", symbol: "server.rack", key: "1"),
                              .init(value: true, title: "Runners", symbol: "shippingbox", key: "2")],
                      selected: onRunners) { runners in
                if runners { model.selection = AppModel.runners } else { showInfrastructure() }
            }
            HStack(spacing: 14) {
                Spacer()
                if model.loaded, let offline = model.offline {
                    Label("Can’t reach Ops", systemImage: "wifi.slash").font(.system(size: 11)).foregroundStyle(Theme.running).help(offline)
                }
                ActionMenu(items: {
                    [.link("Open Ops on the web", model.panel),
                     .divider,
                     .action("Sign Out") { Task { await model.signOut() } }]
                }) {
                    HStack(spacing: 4) {
                        Label(login.isEmpty ? "Account" : login, systemImage: "person.crop.circle").font(.system(size: 12))
                        Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
                    }
                    .foregroundStyle(Theme.muted)
                }
                .fixedSize()
            }
            .padding(.trailing, 16)
        }
        .frame(height: 28)
        .padding(.top, 1).padding(.bottom, Self.barHeight - 29)
        .background(WindowDragArea())
    }

    /// From Runners, returns to the map or server you left; from a server, goes back to the map.
    private func showInfrastructure() {
        if onRunners, let last = lastInfrastructure, model.servers.contains(where: { $0.id == last }) {
            model.selection = last
        } else {
            model.selection = AppModel.map
        }
    }
}

/// Lets the custom title bar move the window like a real one.
private struct WindowDragArea: NSViewRepresentable {
    final class DragView: NSView { override var mouseDownCanMoveWindow: Bool { true } }
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}

struct SignInView: View {
    @EnvironmentObject private var model: AppModel
    @State private var editingAddress = false

    var body: some View {
        VStack(spacing: 14) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 96, height: 96)
            Text("Ops").font(.system(size: 24, weight: .semibold))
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

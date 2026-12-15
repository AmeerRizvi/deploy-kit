import SwiftUI

@main
struct JoyboyOpsApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel()
    @StateObject private var runners = RunnerStore()

    var body: some Scene {
        Window("Joyboy Ops", id: "main") {
            RootView()
                .environmentObject(model)
                .environmentObject(runners)
                .frame(minWidth: 860, minHeight: 540)
                .preferredColorScheme(.dark)
                .tint(.white)
                .onAppear { delegate.model = model }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1080, height: 700)
        .commands {
            CommandGroup(after: .toolbar) {
                Button("Refresh") { Task { await model.refresh() } }.keyboardShortcut("r")
                Button("Import from ops-v2…") { model.showingImport = true }
                    .disabled({ if case .signedIn = model.account { false } else { true } }())
            }
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var model: AppModel?
    func applicationDidFinishLaunching(_ notification: Notification) { NSApp.activate(ignoringOtherApps: true) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    /// Closes every SSH session and deletes its temporary key file.
    func applicationWillTerminate(_ notification: Notification) { model?.stopAll() }
}

enum Theme {
    static let background = Color.black
    static let panel = Color(white: 0.075)
    static let raised = Color(white: 0.13)
    static let line = Color(white: 1, opacity: 0.1)
    static let muted = Color(white: 0.6)
    static let ok = Color(red: 0.3, green: 0.82, blue: 0.5)
    static let bad = Color(red: 1, green: 0.42, blue: 0.4)
    static let running = Color(red: 0.98, green: 0.78, blue: 0.35)
}

struct PrimaryButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 13, weight: .semibold)).foregroundStyle(.black)
            .padding(.horizontal, 14).frame(height: 30)
            .background(Color.white.opacity(configuration.isPressed ? 0.75 : 1), in: .rect(cornerRadius: 7))
            .opacity(enabled ? 1 : 0.4)
    }
}

struct QuietButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 13, weight: .medium)).foregroundStyle(.white)
            .padding(.horizontal, 12).frame(height: 30)
            .background(configuration.isPressed ? Color(white: 0.2) : Theme.raised, in: .rect(cornerRadius: 7))
            .overlay { RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.line) }
    }
}

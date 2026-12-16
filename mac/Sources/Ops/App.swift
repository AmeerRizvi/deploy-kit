import SwiftUI

@main
struct OpsApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel()
    @StateObject private var runners = RunnerStore()

    var body: some Scene {
        Window("Ops", id: "main") {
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
    /// Map cards: a faint top-down sheen instead of a flat fill.
    static let card = LinearGradient(colors: [Color(white: 0.11), Color(white: 0.065)], startPoint: .top, endPoint: .bottom)
    static let well = Color.white.opacity(0.045)
}

extension View {
    /// Liquid Glass on macOS 26 and later, frosted material before. Tinted dark so it stays
    /// neutral and legible over the map.
    @ViewBuilder func glass<S: InsettableShape>(in shape: S, tint: Double = 0.3, interactive: Bool = false) -> some View {
        if #available(macOS 26, *) {
            let base = Glass.regular.tint(.black.opacity(tint))
            self.glassEffect(interactive ? base.interactive() : base, in: shape)
        } else {
            self.background(.ultraThinMaterial, in: shape)
                .background(Color.black.opacity(tint), in: shape)
                .overlay { shape.strokeBorder(Theme.line) }
        }
    }
}

/// A glass capsule of tabs; the selected one is a lighter pill that slides between them.
struct GlassTabs<Value: Hashable>: View {
    struct Item {
        let value: Value
        let title: String
        let symbol: String
        var key: KeyEquivalent? = nil
    }

    let items: [Item]
    let selected: Value
    let select: (Value) -> Void
    @Namespace private var pill

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items, id: \.value) { item in
                let on = item.value == selected
                Button { select(item.value) } label: {
                    Label(item.title, systemImage: item.symbol)
                        .font(.system(size: 12, weight: on ? .semibold : .medium))
                        .foregroundStyle(on ? Color.white : Theme.muted)
                        .padding(.horizontal, 13).frame(height: 24)
                        .background {
                            if on {
                                Capsule().fill(Color.white.opacity(0.14))
                                    .overlay { Capsule().strokeBorder(Color.white.opacity(0.12)) }
                                    .matchedGeometryEffect(id: "pill", in: pill)
                            }
                        }
                        .contentShape(.capsule)
                }
                .buttonStyle(.plain)
                .keyboardShortcut(item.key.map { KeyboardShortcut($0) })
                .help(item.key.map { "\(item.title) (⌘\($0.character))" } ?? item.title)
            }
        }
        .padding(3)
        .glass(in: .capsule)
        .animation(.spring(response: 0.32, dampingFraction: 0.82), value: selected)
    }
}

struct PrimaryButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 13, weight: .semibold)).foregroundStyle(.black)
            .padding(.horizontal, 15).frame(height: 30)
            .background(Color.white.opacity(configuration.isPressed ? 0.75 : 1), in: .capsule)
            .shadow(color: .white.opacity(0.12), radius: 8)
            .opacity(enabled ? 1 : 0.4)
    }
}

struct QuietButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.system(size: 13, weight: .medium)).foregroundStyle(.white)
            .padding(.horizontal, 13).frame(height: 30)
            .background(Color.white.opacity(configuration.isPressed ? 0.1 : 0), in: .capsule)
            .glass(in: .capsule, tint: 0.15, interactive: true)
    }
}

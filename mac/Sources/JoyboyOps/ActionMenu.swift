import AppKit
import SwiftUI

/// One entry of an `ActionMenu`.
enum MenuItem {
    case action(String, destructive: Bool, () -> Void)
    case link(String, URL)
    case divider

    static func action(_ title: String, _ run: @escaping () -> Void) -> MenuItem { .action(title, destructive: false, run) }
}

/// A button that opens a native menu when clicked. SwiftUI's `Menu` keeps an AppKit pop-up
/// in sync with its items on every update, which made long lists stutter and spin; this one
/// builds its menu only when it's opened.
struct ActionMenu<Label: View>: View {
    let items: () -> [MenuItem]
    @ViewBuilder let label: () -> Label

    var body: some View {
        Button { Self.popUp(items()) } label: { label().contentShape(.rect) }
            .buttonStyle(.borderless)
    }

    @MainActor static func popUp(_ items: [MenuItem]) {
        let menu = NSMenu()
        menu.autoenablesItems = false
        for item in items {
            switch item {
            case .divider:
                menu.addItem(.separator())
            case let .action(title, destructive, run):
                menu.addItem(Target.item(title, destructive: destructive, run))
            case let .link(title, url):
                menu.addItem(Target.item(title, destructive: false) { NSWorkspace.shared.open(url) })
            }
        }
        menu.popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)
    }

    /// Holds an item's closure for as long as the menu item lives.
    private final class Target: NSObject {
        let run: () -> Void
        init(_ run: @escaping () -> Void) { self.run = run }
        @objc func fire() { run() }

        static func item(_ title: String, destructive: Bool, _ run: @escaping () -> Void) -> NSMenuItem {
            let target = Target(run)
            let item = NSMenuItem(title: title, action: #selector(fire), keyEquivalent: "")
            item.target = target
            item.representedObject = target
            if destructive { item.attributedTitle = NSAttributedString(string: title, attributes: [.foregroundColor: NSColor.systemRed]) }
            return item
        }
    }
}

extension ActionMenu where Label == AnyView {
    /// The "…" button used on rows and headers.
    static func more(_ name: String, _ items: @escaping () -> [MenuItem]) -> ActionMenu<AnyView> {
        ActionMenu(items: items) {
            AnyView(Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
                .frame(width: 28, height: 24).accessibilityLabel(name).help(name))
        }
    }
}

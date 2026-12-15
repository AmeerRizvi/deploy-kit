import SwiftUI

// MARK: - Layout

/// Server boxes packed into columns, shortest column first. Recomputed from the data and the
/// window size, so there are no positions to save or drag.
struct MapLayout: Equatable {
    static let width: CGFloat = 236, gap: CGFloat = 28, margin: CGFloat = 48
    static let header: CGFloat = 62, row: CGFloat = 36, empty: CGFloat = 40, bottom: CGFloat = 8

    let frames: [String: CGRect]
    let size: CGSize

    static func height(_ server: Server) -> CGFloat {
        header + (server.projects.isEmpty ? empty : CGFloat(server.projects.count) * row) + bottom
    }

    init(_ servers: [Server], viewport: CGSize) {
        guard !servers.isEmpty else { frames = [:]; size = .zero; return }
        var best: (frames: [String: CGRect], size: CGSize, scale: CGFloat)?
        for columns in 1...servers.count {
            let packed = Self.pack(servers, columns: columns)
            // Prefer the column count that shows everything biggest; never zoom in past 100%.
            let scale = min(1, viewport.width / packed.size.width, viewport.height / packed.size.height)
            if best == nil || scale > best!.scale + 0.001 { best = (packed.frames, packed.size, scale) }
        }
        frames = best!.frames
        size = best!.size
    }

    private static func pack(_ servers: [Server], columns: Int) -> (frames: [String: CGRect], size: CGSize) {
        var heights = Array(repeating: margin, count: columns), frames: [String: CGRect] = [:]
        for server in servers {
            let column = heights.indices.min { heights[$0] < heights[$1] }!
            let x = margin + CGFloat(column) * (width + gap), h = height(server)
            frames[server.id] = CGRect(x: x, y: heights[column], width: width, height: h)
            heights[column] += h + gap
        }
        let used = min(columns, servers.count)
        return (frames, CGSize(width: margin * 2 + CGFloat(used) * width + CGFloat(used - 1) * gap, height: heights.max()! - gap + margin))
    }
}

enum MapItem: Hashable { case server(String), project(server: String, project: String) }

struct ProjectEditRequest: Identifiable {
    let id = UUID()
    let server: Server
    let project: Project?
}

// MARK: - Camera

/// Where the map is looked at from: world points are scaled, then shifted by `pan`.
struct MapCamera: Equatable {
    static let range: ClosedRange<CGFloat> = 0.25...1.8
    var scale: CGFloat = 1
    var pan: CGSize = .zero

    /// Zooms keeping the world point under `anchor` (a view point) where it is.
    mutating func zoom(by factor: CGFloat, around anchor: CGPoint) {
        let target = (scale * factor).clamped(to: Self.range)
        let ratio = target / scale
        pan = CGSize(width: anchor.x - (anchor.x - pan.width) * ratio, height: anchor.y - (anchor.y - pan.height) * ratio)
        scale = target
    }

    /// The camera that shows all of `content` inside `rect`, never larger than 110%.
    static func fitting(_ content: CGSize, in rect: CGRect) -> MapCamera {
        guard content.width > 0, content.height > 0, rect.width > 0, rect.height > 0 else { return MapCamera() }
        let scale = min(1.1, rect.width / content.width, rect.height / content.height).clamped(to: range)
        return MapCamera(scale: scale, pan: CGSize(width: rect.midX - content.width * scale / 2, height: rect.midY - content.height * scale / 2))
    }
}

// MARK: - Map

struct ServerMapView: View {
    let search: String
    @EnvironmentObject private var model: AppModel
    @State private var camera = MapCamera()
    @State private var panStart: CGSize?
    @State private var pinchStart: CGFloat?
    /// Once you pan or zoom, data refreshes stop re-fitting the map.
    @State private var userMoved = false
    @State private var viewport: CGSize = .zero
    @State private var inspected: MapItem?
    @State private var serverEditor: EditorRequest?
    @State private var projectEditor: ProjectEditRequest?

    private static let top: CGFloat = 64, bottom: CGFloat = 56, side: CGFloat = 28, inspectorWidth: CGFloat = 310

    var body: some View {
        GeometryReader { geo in
            let layout = MapLayout(model.servers, viewport: CGSize(width: geo.size.width - Self.side * 2, height: geo.size.height - Self.top - Self.bottom))
            ZStack(alignment: .topLeading) {
                ZStack(alignment: .topLeading) {
                    MapBackdrop(camera: camera)
                        .contentShape(Rectangle())
                        .onTapGesture { inspected = nil }
                    MapWorld(servers: model.servers, layout: layout, search: search, live: model.liveIDs, inspected: inspected,
                             select: { inspected = $0 }, connect: connect)
                        .equatable()
                        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
                        .scaleEffect(camera.scale, anchor: .topLeading)
                        .offset(camera.pan)
                }
                .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
                .gesture(panGesture.simultaneously(with: pinchGesture))

                ScrollMonitor { event, point in handleScroll(event, at: point) }

                VStack(spacing: 0) {
                    topBar
                    Spacer()
                    bottomBar(layout)
                }
                if let inspected, let item = resolve(inspected) {
                    HStack {
                        Spacer()
                        MapInspector(item: item, close: { self.inspected = nil }, open: { self.inspected = $0 },
                                     editServer: { serverEditor = .init(server: $0, addingLogin: $1) },
                                     editProject: { projectEditor = .init(server: $0, project: $1) })
                            .frame(width: Self.inspectorWidth)
                            .padding(.top, Self.top).padding(.bottom, Self.bottom).padding(.trailing, 14)
                    }
                    .transition(.move(edge: .trailing).combined(with: .opacity))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipped()
            .coordinateSpace(.named("map"))
            .onAppear { viewport = geo.size; fit(layout, animated: false) }
            .onChange(of: geo.size) { viewport = geo.size; if !userMoved { fit(layout, animated: false) } }
            .onChange(of: model.servers.count) { if !userMoved { fit(layout, animated: true) } }
            .onChange(of: inspected) { if let inspected, resolve(inspected) == nil { self.inspected = nil } }
        }
        .background(Theme.background)
        .animation(.easeOut(duration: 0.18), value: inspected)
        .sheet(item: $serverEditor) { ServerEditor(server: $0.server, addingLogin: $0.addingLogin) }
        .sheet(item: $projectEditor) { ProjectEditor(server: $0.server, project: $0.project) }
    }

    // MARK: Camera

    private var visible: CGRect {
        CGRect(x: Self.side, y: Self.top, width: max(1, viewport.width - Self.side * 2), height: max(1, viewport.height - Self.top - Self.bottom))
    }

    private func fit(_ layout: MapLayout, animated: Bool) {
        let next = MapCamera.fitting(layout.size, in: visible)
        if animated { withAnimation(.easeOut(duration: 0.25)) { camera = next } } else { camera = next }
        userMoved = false
    }

    private func zoomStep(_ factor: CGFloat) {
        userMoved = true
        withAnimation(.easeOut(duration: 0.15)) { camera.zoom(by: factor, around: CGPoint(x: visible.midX, y: visible.midY)) }
    }

    private var panGesture: some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .named("map"))
            .onChanged { value in
                userMoved = true
                let start = panStart ?? camera.pan
                panStart = start
                camera.pan = CGSize(width: start.width + value.translation.width, height: start.height + value.translation.height)
            }
            .onEnded { _ in panStart = nil }
    }

    private var pinchGesture: some Gesture {
        MagnifyGesture()
            .onChanged { value in
                userMoved = true
                let start = pinchStart ?? camera.scale
                pinchStart = start
                let anchor = CGPoint(x: value.startLocation.x, y: value.startLocation.y)
                camera.zoom(by: start * value.magnification / camera.scale, around: anchor)
            }
            .onEnded { _ in pinchStart = nil }
    }

    /// Two-finger scroll pans; ⌘ or ⌃ scroll, or a mouse wheel, zooms around the pointer.
    /// Scrolling over the details panel is left to the panel.
    private func handleScroll(_ event: NSEvent, at point: CGPoint) -> Bool {
        if inspected != nil, point.x > viewport.width - Self.inspectorWidth - 28 { return false }
        guard point.y > Self.top - 8, point.y < viewport.height - Self.bottom + 8 else { return false }
        userMoved = true
        let wantsZoom = event.modifierFlags.contains(.command) || event.modifierFlags.contains(.control) || !event.hasPreciseScrollingDeltas
        if wantsZoom {
            let delta = event.scrollingDeltaY.clamped(to: -24...24)
            if delta != 0 { camera.zoom(by: exp(delta * (event.hasPreciseScrollingDeltas ? 0.01 : 0.022)), around: point) }
        } else {
            camera.pan = CGSize(width: camera.pan.width + event.scrollingDeltaX, height: camera.pan.height + event.scrollingDeltaY)
        }
        return true
    }

    private func resolve(_ item: MapItem) -> MapInspector.Item? {
        switch item {
        case .server(let id):
            return model.servers.first { $0.id == id }.map { .server($0) }
        case .project(let id, let project):
            guard let server = model.servers.first(where: { $0.id == id }), let p = server.projects.first(where: { $0.id == project }) else { return nil }
            return .project(server, p)
        }
    }

    private func connect(_ server: Server) {
        guard server.admin != nil else { return serverEditor = .init(server: server, addingLogin: true) }
        model.selection = server.id
        Task { await model.connect(server) }
    }

    // MARK: Chrome

    private var topBar: some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text("Infrastructure").font(.system(size: 20, weight: .semibold))
            let projects = model.servers.reduce(0) { $0 + $1.projects.count }
            Text("\(model.servers.count) servers · \(projects) projects").font(.system(size: 12)).foregroundStyle(Theme.muted)
            Spacer()
            Button { serverEditor = .init(server: nil) } label: { Label("Add Server", systemImage: "plus") }.buttonStyle(PrimaryButton())
        }
        .padding(.horizontal, 22).padding(.top, 16).padding(.bottom, 10)
        .background(LinearGradient(colors: [Theme.background, Theme.background.opacity(0)], startPoint: .top, endPoint: .bottom).allowsHitTesting(false))
    }

    private func bottomBar(_ layout: MapLayout) -> some View {
        HStack {
            Text("Drag or scroll to move · ⌘-scroll or pinch to zoom · Double-click to connect").font(.system(size: 11)).foregroundStyle(Theme.muted)
            Spacer()
            HStack(spacing: 2) {
                barButton("minus", "Zoom out") { zoomStep(1 / 1.25) }.keyboardShortcut("-")
                Text("\(Int((camera.scale * 100).rounded()))%").font(.system(size: 11, design: .monospaced)).frame(width: 44)
                barButton("plus", "Zoom in") { zoomStep(1.25) }.keyboardShortcut("=")
                Rectangle().fill(Theme.line).frame(width: 1, height: 16).padding(.horizontal, 4)
                barButton("arrow.up.left.and.arrow.down.right", "Fit everything") { fit(layout, animated: true) }.keyboardShortcut("0")
                barButton("arrow.clockwise", "Refresh") { Task { await model.refresh() } }
            }
            .padding(4)
            .background(Theme.panel, in: .rect(cornerRadius: 9))
            .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.line) }
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
    }

    private func barButton(_ symbol: String, _ help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: 11, weight: .semibold)).frame(width: 26, height: 22).contentShape(.rect) }
            .buttonStyle(.plain).help(help).accessibilityLabel(help)
    }
}

/// All the cards, in world coordinates. Equatable on its data, so panning and zooming only
/// move it and never rebuild the cards.
private struct MapWorld: View, Equatable {
    let servers: [Server]
    let layout: MapLayout
    let search: String
    let live: Set<String>
    let inspected: MapItem?
    let select: (MapItem) -> Void
    let connect: (Server) -> Void

    static func == (a: Self, b: Self) -> Bool {
        a.servers == b.servers && a.layout == b.layout && a.search == b.search && a.live == b.live && a.inspected == b.inspected
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(servers) { server in
                if let frame = layout.frames[server.id] {
                    ServerCard(server: server, search: search, live: live.contains(server.id), inspected: inspected,
                               select: select, connect: { connect(server) })
                        .frame(width: frame.width, height: frame.height, alignment: .top)
                        .offset(x: frame.minX, y: frame.minY)
                }
            }
        }
    }
}

/// The dot grid, fixed to the world so it moves and scales with the cards. One path, one fill.
private struct MapBackdrop: View {
    let camera: MapCamera

    var body: some View {
        Canvas { context, size in
            var spacing = 24 * camera.scale
            while spacing < 12 { spacing *= 2 }
            let radius = max(0.6, 0.8 * camera.scale)
            let startX = camera.pan.width.truncatingRemainder(dividingBy: spacing) - spacing
            let startY = camera.pan.height.truncatingRemainder(dividingBy: spacing) - spacing
            var dots = Path()
            for x in stride(from: startX, to: size.width + spacing, by: spacing) {
                for y in stride(from: startY, to: size.height + spacing, by: spacing) {
                    dots.addEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
                }
            }
            context.fill(dots, with: .color(.white.opacity(0.07)))
        }
    }
}

/// Takes scroll-wheel events over the map before any scroll view does. A local event monitor,
/// so nothing sits above the cards to steal their clicks.
private struct ScrollMonitor: NSViewRepresentable {
    let handler: (NSEvent, CGPoint) -> Bool

    func makeNSView(context: Context) -> MonitorView {
        let view = MonitorView()
        view.handler = handler
        return view
    }

    func updateNSView(_ view: MonitorView, context: Context) { view.handler = handler }

    final class MonitorView: NSView {
        var handler: (NSEvent, CGPoint) -> Bool = { _, _ in false }
        private var token: Any?

        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let token { NSEvent.removeMonitor(token) }
            token = nil
            guard window != nil else { return }
            token = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
                guard let self, let window = self.window, event.window === window, !self.isHiddenOrHasHiddenAncestor else { return event }
                let local = self.convert(event.locationInWindow, from: nil)
                guard self.bounds.contains(local), window.attachedSheet == nil else { return event }
                return self.handler(event, CGPoint(x: local.x, y: self.isFlipped ? local.y : self.bounds.height - local.y)) ? nil : event
            }
        }

        deinit { if let token { NSEvent.removeMonitor(token) } }
    }
}

// MARK: - Cards

private struct ServerCard: View {
    let server: Server
    let search: String
    let live: Bool
    let inspected: MapItem?
    let select: (MapItem) -> Void
    let connect: () -> Void

    private var matched: Bool { server.matches(search) }
    /// When the search names the server itself, all its projects stay lit.
    private var serverNamed: Bool { !search.isEmpty && [server.name, server.host].contains { $0.localizedCaseInsensitiveContains(search) } }
    private var selected: Bool { inspected == .server(server.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if server.projects.isEmpty {
                Text(server.kind == .postgres ? "No databases yet" : "No projects yet").font(.system(size: 11)).foregroundStyle(Theme.muted)
                    .frame(height: MapLayout.empty).padding(.leading, 16)
            }
            ForEach(Array(server.projects.enumerated()), id: \.element.id) { index, project in
                ProjectRow(project: project, last: index == server.projects.count - 1,
                           selected: inspected == .project(server: server.id, project: project.id),
                           dimmed: !search.isEmpty && !serverNamed && !project.matches(search))
                    .onTapGesture { select(.project(server: server.id, project: project.id)) }
            }
            Spacer(minLength: 0)
        }
        .background(Theme.panel, in: .rect(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(selected ? Color.white.opacity(0.7) : server.needsAttention ? Theme.bad.opacity(0.45) : Theme.line) }
        .opacity(matched ? 1 : 0.25)
        .animation(.easeOut(duration: 0.15), value: matched)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 9) {
                Image(systemName: server.kind.symbol).font(.system(size: 12)).frame(width: 26, height: 26)
                    .background(Theme.raised, in: .rect(cornerRadius: 6))
                VStack(alignment: .leading, spacing: 1) {
                    Text(server.name).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
                    Text(server.admin.map { "\($0.user)@\(server.host)" } ?? server.host)
                        .font(.system(size: 10, design: .monospaced)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle)
                }
                Spacer(minLength: 0)
                if live { Circle().fill(Theme.ok).frame(width: 7, height: 7).help("Terminal connected") }
            }
            HStack(spacing: 6) {
                Text("\(server.projects.count) \(server.kind == .postgres ? "databases" : "projects")")
                Text("·")
                Text(server.admin?.auth.label ?? "No login")
                if let badge = server.billing?.badge() { Text(badge).foregroundStyle(Theme.bad).fontWeight(.medium) }
                else if server.hasFailedDeploy { Text("Deploy failed").foregroundStyle(Theme.bad).fontWeight(.medium) }
            }
            .font(.system(size: 10)).foregroundStyle(Theme.muted).lineLimit(1)
        }
        .padding(.horizontal, 10).padding(.top, 9)
        .frame(height: MapLayout.header, alignment: .top)
        .contentShape(.rect)
        .onTapGesture(count: 2, perform: connect)
        .onTapGesture { select(.server(server.id)) }
        .help(server.admin == nil ? "Double-click to add a login" : "Double-click to connect")
    }
}

private struct ProjectRow: View {
    let project: Project
    let last: Bool
    let selected: Bool
    let dimmed: Bool

    var body: some View {
        HStack(spacing: 8) {
            // The branch from the server down to this project.
            ZStack(alignment: .topLeading) {
                Rectangle().fill(Theme.line).frame(width: 1, height: last ? MapLayout.row / 2 : MapLayout.row)
                Rectangle().fill(Theme.line).frame(width: 9, height: 1).offset(y: MapLayout.row / 2)
            }
            .frame(width: 10, height: MapLayout.row, alignment: .topLeading)
            VStack(alignment: .leading, spacing: 2) {
                Text(project.name).font(.system(size: 11.5, weight: .medium)).lineLimit(1)
                HStack(spacing: 4) {
                    Circle().fill(tone).frame(width: 5, height: 5)
                    Text(status).foregroundStyle(tone == Theme.muted ? Theme.muted : tone)
                    if !project.location.isEmpty {
                        Text(project.url?.host() ?? project.location).foregroundStyle(Theme.muted).truncationMode(.middle)
                    }
                }
                .font(.system(size: 9.5)).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.leading, 22).padding(.trailing, 8)
        .frame(height: MapLayout.row)
        .background(selected ? Color.white.opacity(0.08) : .clear)
        .contentShape(.rect)
        .opacity(dimmed ? 0.3 : 1)
    }

    private var status: String {
        if let deploy = project.deploy { return project.environment.isEmpty ? deploy.statusLabel : "\(project.environment) · \(deploy.statusLabel)" }
        return project.environment.isEmpty ? "Not tracked" : project.environment
    }

    private var tone: Color {
        if let deploy = project.deploy { return deploy.tone.color }
        let env = project.environment.lowercased()
        return env.contains("prod") ? Theme.ok : env.contains("deprecat") ? Theme.bad : Theme.muted
    }
}

extension Project.Deploy.Tone {
    var color: Color { switch self { case .ok: Theme.ok; case .bad: Theme.bad; case .running: Theme.running; case .none: Theme.muted } }
}

extension Comparable {
    func clamped(to range: ClosedRange<Self>) -> Self { min(max(self, range.lowerBound), range.upperBound) }
}

import SwiftUI

// MARK: - Layout

/// Server boxes packed into columns, shortest column first. Recomputed from the data and the
/// window size, so there are no positions to save or drag.
struct MapLayout {
    static let width: CGFloat = 236, gap: CGFloat = 28, margin: CGFloat = 48
    static let header: CGFloat = 62, row: CGFloat = 44, empty: CGFloat = 40, bottom: CGFloat = 8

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

// MARK: - Map

struct ServerMapView: View {
    let search: String
    @EnvironmentObject private var model: AppModel
    @State private var zoom: CGFloat = 1
    @State private var pinchStart: CGFloat?
    @State private var fitted = false
    @State private var inspected: MapItem?
    @State private var serverEditor: EditorRequest?
    @State private var projectEditor: ProjectEditRequest?

    private static let zoomRange: ClosedRange<CGFloat> = 0.35...1.6

    var body: some View {
        GeometryReader { geo in
            let layout = MapLayout(model.servers, viewport: CGSize(width: geo.size.width - 40, height: geo.size.height - 120))
            ZStack {
                ScrollView([.horizontal, .vertical]) {
                    canvas(layout)
                        .scaleEffect(zoom, anchor: .topLeading)
                        .frame(width: layout.size.width * zoom, height: layout.size.height * zoom, alignment: .topLeading)
                        .padding(.top, 56).padding(.bottom, 64)
                        .frame(minWidth: geo.size.width, minHeight: geo.size.height)
                }
                .scrollIndicators(.hidden)
                .background(Theme.background)
                .onTapGesture { inspected = nil }
                .gesture(MagnifyGesture()
                    .onChanged { value in
                        let start = pinchStart ?? zoom
                        pinchStart = start
                        zoom = (start * value.magnification).clamped(to: Self.zoomRange)
                    }
                    .onEnded { _ in pinchStart = nil })

                VStack(spacing: 0) {
                    topBar
                    Spacer()
                    bottomBar(layout: layout, viewport: geo.size)
                }
                if let inspected, let item = resolve(inspected) {
                    HStack {
                        Spacer()
                        MapInspector(item: item, close: { self.inspected = nil }, open: { self.inspected = $0 },
                                     editServer: { serverEditor = .init(server: $0, addingLogin: $1) },
                                     editProject: { projectEditor = .init(server: $0, project: $1) })
                            .frame(width: 310)
                            .padding(.top, 64).padding(.bottom, 64).padding(.trailing, 14)
                    }
                    .transition(.move(edge: .trailing).combined(with: .opacity))
                }
            }
            .onAppear { if !fitted { fit(layout, geo.size) } }
            .onChange(of: model.servers.count) { fit(layout, geo.size) }
            .onChange(of: inspected) { if let inspected, resolve(inspected) == nil { self.inspected = nil } }
        }
        .animation(.easeOut(duration: 0.18), value: inspected)
        .sheet(item: $serverEditor) { ServerEditor(server: $0.server, addingLogin: $0.addingLogin) }
        .sheet(item: $projectEditor) { ProjectEditor(server: $0.server, project: $0.project) }
    }

    private func fit(_ layout: MapLayout, _ viewport: CGSize) {
        guard layout.size.width > 0 else { return }
        fitted = true
        zoom = min(1, (viewport.width - 40) / layout.size.width, (viewport.height - 120) / layout.size.height).clamped(to: Self.zoomRange)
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

    // MARK: Canvas

    private func canvas(_ layout: MapLayout) -> some View {
        ZStack(alignment: .topLeading) {
            DotGrid().frame(width: layout.size.width, height: layout.size.height)
            ForEach(model.servers) { server in
                if let frame = layout.frames[server.id] {
                    ServerCard(server: server, search: search, live: model.liveIDs.contains(server.id), inspected: inspected,
                               select: { inspected = $0 }, connect: { connect(server) })
                        .frame(width: frame.width, height: frame.height, alignment: .top)
                        .offset(x: frame.minX, y: frame.minY)
                }
            }
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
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
        .background(LinearGradient(colors: [Theme.background, Theme.background.opacity(0)], startPoint: .top, endPoint: .bottom))
    }

    private func bottomBar(layout: MapLayout, viewport: CGSize) -> some View {
        HStack {
            Text("Click for details · Double-click to connect · Pinch to zoom").font(.system(size: 11)).foregroundStyle(Theme.muted)
            Spacer()
            HStack(spacing: 2) {
                barButton("minus", "Zoom out") { zoom = (zoom / 1.2).clamped(to: Self.zoomRange) }
                Text("\(Int((zoom * 100).rounded()))%").font(.system(size: 11, design: .monospaced)).frame(width: 44)
                barButton("plus", "Zoom in") { zoom = (zoom * 1.2).clamped(to: Self.zoomRange) }
                Rectangle().fill(Theme.line).frame(width: 1, height: 16).padding(.horizontal, 4)
                barButton("arrow.up.left.and.arrow.down.right", "Fit to window") { fit(layout, viewport) }
                barButton("arrow.clockwise", "Refresh") { Task { await model.refresh() } }
            }
            .padding(4)
            .background(Theme.panel, in: .rect(cornerRadius: 9))
            .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.line) }
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
        .animation(.easeOut(duration: 0.15), value: zoom)
    }

    private func barButton(_ symbol: String, _ help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: 11, weight: .semibold)).frame(width: 26, height: 22).contentShape(.rect) }
            .buttonStyle(.plain).help(help).accessibilityLabel(help)
    }
}

private struct DotGrid: View {
    var body: some View {
        Canvas { context, size in
            let dot = Path(ellipseIn: CGRect(x: 0, y: 0, width: 1.6, height: 1.6))
            for x in stride(from: CGFloat(12), to: size.width, by: 24) {
                for y in stride(from: CGFloat(12), to: size.height, by: 24) {
                    context.fill(dot.offsetBy(dx: x, dy: y), with: .color(.white.opacity(0.07)))
                }
            }
        }
        .allowsHitTesting(false)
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
            Text(project.initials).font(.system(size: 9, weight: .bold)).frame(width: 24, height: 24)
                .background(Theme.raised, in: .rect(cornerRadius: 5))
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

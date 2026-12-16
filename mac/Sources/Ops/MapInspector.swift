import SwiftUI

/// The panel on the right of the map: one server or one project.
struct MapInspector: View {
    enum Item { case server(Server), project(Server, Project) }

    let item: Item
    let close: () -> Void
    let open: (MapItem) -> Void
    let editServer: (Server, _ addingLogin: Bool) -> Void
    let editProject: (Server, Project?) -> Void
    @EnvironmentObject private var model: AppModel
    @State private var confirmingRemove = false
    /// The copy button that was just used, so it can say "Copied".
    @State private var copied: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Spacer()
                Button(action: close) { Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).frame(width: 22, height: 22) }
                    .buttonStyle(.plain).foregroundStyle(Theme.muted).keyboardShortcut(.cancelAction).accessibilityLabel("Close")
            }
            .padding([.top, .trailing], 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch item {
                    case .server(let server): serverBody(server)
                    case .project(let server, let project): projectBody(server, project)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 16)
            }
        }
        .glass(in: .rect(cornerRadius: 20), tint: 0.45)
        .shadow(color: .black.opacity(0.35), radius: 24, y: 10)
    }

    // MARK: Server

    @ViewBuilder private func serverBody(_ server: Server) -> some View {
        header(Image(systemName: server.kind.symbol).font(.system(size: 15)), server.name, server.host)
        HStack(spacing: 8) {
            if server.admin == nil {
                Button("Add login") { editServer(server, true) }.buttonStyle(PrimaryButton())
            } else {
                Button { model.selection = server.id; Task { await model.connect(server) } } label: { Label("Connect", systemImage: "terminal") }
                    .buttonStyle(PrimaryButton())
            }
            Button("Open") { model.selection = server.id }.buttonStyle(QuietButton())
            Button { editServer(server, false) } label: { Label("Edit", systemImage: "pencil") }.buttonStyle(QuietButton())
        }
        HStack(spacing: 8) {
            if let command = server.connectCommand {
                copyButton(server.kind == .ssh ? "SSH command" : "psql command", command)
            }
            copyButton("Address", server.host)
        }
        facts {
            fact("Type", server.kind.label)
            fact("Login", server.admin.map { "\($0.user) · port \($0.port)" } ?? "Not set")
            if server.kind == .ssh {
                fact("Sign-in", server.admin?.auth.label ?? "—")
                fact("Chip", server.arch == "arm64" ? "ARM" : "Intel/AMD")
            }
            if !server.note.isEmpty { fact("Note", server.note) }
        }
        if let billing = server.billing {
            section("Billing") {
                facts {
                    fact("Cost", billing.priceText ?? "—")
                    if let date = billing.dateText() {
                        fact(billing.cycle.dateLabel, "\(date)\(billing.relativeText().map { " · \($0)" } ?? "")", tone: billing.needsAttention ? Theme.bad : nil)
                    }
                    if !billing.account.isEmpty { fact("Account", billing.account) }
                }
            }
        }
        section(server.kind == .postgres ? "Databases" : "Projects", action: ("Add", { editProject(server, nil) })) {
            if server.projects.isEmpty {
                Text("Nothing written down yet.").font(.system(size: 12)).foregroundStyle(Theme.muted)
            }
            ForEach(server.projects) { project in
                Button { open(.project(server: server.id, project: project.id)) } label: {
                    HStack(spacing: 8) {
                        Text(project.name).font(.system(size: 12)).lineLimit(1)
                        Spacer()
                        if let deploy = project.deploy { Circle().fill(deploy.tone.color).frame(width: 6, height: 6) }
                        Image(systemName: "chevron.right").font(.system(size: 9)).foregroundStyle(Theme.muted)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: Project

    @ViewBuilder private func projectBody(_ server: Server, _ project: Project) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(project.name).font(.system(size: 15, weight: .semibold)).lineLimit(2)
            Text(server.name).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
        }
        HStack(spacing: 8) {
            Button(project.entryId == nil ? "Add Details" : "Edit") { editProject(server, project) }.buttonStyle(PrimaryButton())
            Button("Server") { open(.server(server.id)) }.buttonStyle(QuietButton())
            Spacer()
            if project.entryId != nil {
                Button(role: .destructive) { confirmingRemove = true } label: { Image(systemName: "trash") }
                    .buttonStyle(.plain).foregroundStyle(Theme.muted).help(project.app == nil ? "Remove project" : "Remove the details. The Ops app stays.")
            }
        }
        facts {
            if !project.environment.isEmpty { fact("Environment", project.environment) }
            if !project.location.isEmpty {
                if let url = project.url { linkFact("Location", project.location, url) } else { fact("Location", project.location) }
            }
            if let url = project.repoURL { linkFact("Repository", project.repo, url) }
        }
        if let app = project.app, let deploy = project.deploy {
            section("Deploys with Ops") {
                facts {
                    fact("App", app)
                    fact("Status", deploy.statusLabel, tone: deploy.tone == .none ? nil : deploy.tone.color)
                    if let version = deploy.shortVersion { fact("Version", version) }
                    if let date = deploy.deployedAt { fact("Last deploy", date.formatted(.relative(presentation: .named))) }
                }
                Link(destination: model.panel.appending(path: "apps/\(app)")) { Label("Open in Ops", systemImage: "arrow.up.right") }
                    .font(.system(size: 12))
            }
        }
        if !project.notes.isEmpty {
            section("Notes") { Text(project.notes).font(.system(size: 12)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
        }
        Color.clear.frame(height: 0)
            .confirmationDialog("Remove \(project.name)?", isPresented: $confirmingRemove) {
                Button("Remove", role: .destructive) {
                    guard let entry = project.entryId else { return }
                    Task { await model.removeProject(server: server.id, entry: entry) }
                }
            } message: { Text(project.app == nil ? "This removes it from the map, on every Mac." : "Only the notes go. \(project.app!) stays on the map because Ops deploys it here.") }
    }

    // MARK: Pieces

    private func header(_ icon: some View, _ title: String, _ subtitle: String) -> some View {
        HStack(spacing: 10) {
            icon.frame(width: 36, height: 36).background(Theme.well, in: .rect(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 15, weight: .semibold)).lineLimit(2)
                Text(subtitle).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.muted).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
            }
        }
    }

    private func section(_ title: String, action: (String, () -> Void)? = nil, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.muted)
                Spacer()
                if let action { Button(action: action.1) { Label(action.0, systemImage: "plus") }.buttonStyle(.plain).font(.system(size: 11, weight: .medium)) }
            }
            content()
        }
    }

    private func facts(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 7, content: content)
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.well, in: .rect(cornerRadius: 12))
            .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.white.opacity(0.06)) }
    }

    private func fact(_ label: String, _ value: String, tone: Color? = nil) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(Theme.muted).frame(width: 84, alignment: .leading)
            Text(value).foregroundStyle(tone ?? .white).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .font(.system(size: 12))
    }

    private func linkFact(_ label: String, _ value: String, _ url: URL) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).foregroundStyle(Theme.muted).frame(width: 84, alignment: .leading)
            Link(destination: url) { Text(value).underline().lineLimit(1).truncationMode(.middle) }.foregroundStyle(.white)
            Spacer(minLength: 0)
        }
        .font(.system(size: 12))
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
            Label(copied == title ? "Copied" : title, systemImage: copied == title ? "checkmark" : "doc.on.doc")
                .font(.system(size: 12, weight: .medium))
        }
        .buttonStyle(QuietButton())
        .help("Copy \(text)")
    }

    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}

// MARK: - Project editor

struct ProjectEditor: View {
    let server: Server
    let project: Project?
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var fields: ProjectFields
    @State private var problem: String?
    @State private var saving = false

    init(server: Server, project: Project?) {
        self.server = server
        self.project = project
        _fields = State(initialValue: project.map {
            ProjectFields(name: $0.name, environment: $0.environment, location: $0.location, notes: $0.notes, repo: $0.repo, app: $0.app ?? "")
        } ?? ProjectFields())
    }

    /// Ops apps on this server that no other entry describes yet.
    private var linkable: [String] {
        server.projects.compactMap { p in p.app.flatMap { p.entryId == nil || p.entryId == project?.entryId ? $0 : nil } }
    }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section(project?.entryId == nil ? "Add \(server.kind == .postgres ? "database" : "project") on \(server.name)" : "Edit \(project!.name)") {
                    TextField("Name", text: $fields.name, prompt: Text("Customer portal"))
                    TextField("Environment", text: $fields.environment, prompt: Text("Production"))
                    TextField("URL or path", text: $fields.location, prompt: Text("https://… or /opt/app"))
                    TextField("GitHub repo", text: $fields.repo, prompt: Text("owner/name"))
                    if !linkable.isEmpty || !fields.app.isEmpty {
                        Picker("Ops app", selection: $fields.app) {
                            Text("None").tag("")
                            ForEach(linkable, id: \.self) { Text($0).tag($0) }
                        }
                    }
                }
                Section("Notes") {
                    TextEditor(text: $fields.notes).font(.system(size: 12)).frame(minHeight: 110).scrollContentBackground(.hidden)
                }
            }
            .formStyle(.grouped).scrollContentBackground(.hidden)

            HStack {
                if let problem { Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.bad).font(.callout).fixedSize(horizontal: false, vertical: true) }
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction)
                    .disabled(saving || fields.name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(16)
        }
        .frame(width: 480, height: 520)
        .background(Theme.panel)
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(saving)
    }

    private func save() async {
        problem = nil
        saving = true
        defer { saving = false }
        do {
            try await model.saveProject(server: server.id, entry: project?.entryId, fields)
            dismiss()
        } catch { problem = error.localizedDescription }
    }
}

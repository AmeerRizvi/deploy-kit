import SwiftUI
import UniformTypeIdentifiers

/// Copies servers, logins, billing, notes and hosted projects from ops-v2 into Ops.
/// ops-v2 is only read; nothing there changes.
struct ImportSheet: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss

    private enum Stage { case source, preview([ImportItem]), done([AppModel.ImportResult]) }
    @State private var stage = Stage.source
    @State private var worker = V2Source.workerURL
    @State private var key = ""
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Import from ops-v2").font(.system(size: 17, weight: .semibold))
                Text("Servers, your logins, billing, notes and hosted projects. ops-v2 itself isn’t changed.")
                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
            }
            .padding(20)
            Rectangle().fill(Theme.line).frame(height: 1)
            Group {
                switch stage {
                case .source: source
                case .preview(let items): preview(items)
                case .done(let results): done(results)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            Rectangle().fill(Theme.line).frame(height: 1)
            footer
        }
        .frame(width: 640, height: 560)
        .background(Theme.panel)
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(busy)
    }

    // MARK: Source

    private var source: some View {
        Form {
            Section {
                TextField("Worker", text: $worker)
                SecureField("Access key", text: $key, prompt: Text("The key ops-v2 asks for under Vaults"))
            } header: { Text("Fetch from the Worker (recommended)") } footer: {
                Text("Brings everything, hosted projects included. The key is used for this one request and isn’t saved.").foregroundStyle(Theme.muted)
            }
            Section {
                HStack {
                    Button("Paste from Clipboard") { load(NSPasteboard.general.string(forType: .string).map { Data($0.utf8) }) }
                    Button("Choose File…", action: chooseFile)
                }
            } header: { Text("Or use a copy") } footer: {
                Text("From ops-v2’s “Copy servers JSON”, or ALL_SERVERS_V2.json. That copy has no hosted projects.").foregroundStyle(Theme.muted)
            }
        }
        .formStyle(.grouped).scrollContentBackground(.hidden)
    }

    private func load(_ data: Data?) {
        problem = nil
        guard let data else { return problem = "The clipboard has no text." }
        do { plan(try V2Source.decode(data)) } catch { problem = error.localizedDescription }
    }

    private func chooseFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        guard panel.runModal() == .OK, let url = panel.url else { return }
        load(try? Data(contentsOf: url))
    }

    private func fetch() async {
        problem = nil
        busy = true
        defer { busy = false }
        do {
            let servers = try await V2Source.fetch(worker: worker, key: key)
            key = ""
            plan(servers)
        } catch { problem = error.localizedDescription }
    }

    private func plan(_ sources: [V2Server]) {
        guard !sources.isEmpty else { return problem = "ops-v2 has no servers to import." }
        stage = .preview(ImportPlan.make(sources, existing: model.servers))
    }

    // MARK: Preview

    private func preview(_ items: [ImportItem]) -> some View {
        List {
            ForEach(items) { item in
                HStack(alignment: .top, spacing: 10) {
                    Toggle("", isOn: Binding(get: { item.included }, set: { on in
                        guard case .preview(var list) = stage, let i = list.firstIndex(where: { $0.id == item.id }) else { return }
                        list[i].included = on
                        stage = .preview(list)
                    }))
                    .labelsHidden().toggleStyle(.checkbox)
                    Image(systemName: item.fields.kind.symbol).foregroundStyle(Theme.muted).frame(width: 18)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(item.originalName).fontWeight(.medium)
                            Image(systemName: "arrow.right").font(.system(size: 9)).foregroundStyle(Theme.muted)
                            Text(item.name).font(.system(size: 12, design: .monospaced))
                            Text(item.isMerge ? "Adds to existing" : "New").font(.system(size: 10, weight: .semibold))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(item.isMerge ? Theme.running.opacity(0.18) : Theme.raised, in: .capsule)
                        }
                        Text(summary(item)).font(.system(size: 11)).foregroundStyle(Theme.muted)
                        ForEach(item.problems, id: \.self) { Text($0).font(.system(size: 11)).foregroundStyle(Theme.running) }
                    }
                }
                .padding(.vertical, 3)
            }
        }
        .scrollContentBackground(.hidden)
    }

    private func summary(_ item: ImportItem) -> String {
        var parts = [item.fields.host]
        if let admin = item.admin { parts.append("login \(admin.user) · \(admin.auth.label)") }
        else if case .merge(let s) = item.target, s.admin != nil { parts.append("keeps its login") }
        if item.fillsDetails || (!item.isMerge && item.fields.billing != nil) { parts.append(item.fields.billing?.priceText ?? "billing") }
        parts.append("\(item.projects.count) project\(item.projects.count == 1 ? "" : "s")")
        if item.skippedProjects > 0 { parts.append("\(item.skippedProjects) already there") }
        return parts.joined(separator: " · ")
    }

    // MARK: Done

    private func done(_ results: [AppModel.ImportResult]) -> some View {
        List(results) { r in
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: r.failed == nil ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                    .foregroundStyle(r.failed == nil ? Theme.ok : Theme.bad)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).fontWeight(.medium)
                    Text(r.done.isEmpty ? "Nothing new" : r.done.joined(separator: " · ")).font(.system(size: 11)).foregroundStyle(Theme.muted)
                    if let failed = r.failed { Text(failed).font(.system(size: 11)).foregroundStyle(Theme.bad) }
                }
            }
        }
        .scrollContentBackground(.hidden)
    }

    // MARK: Footer

    private var footer: some View {
        HStack {
            if let problem { Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.bad).font(.callout).fixedSize(horizontal: false, vertical: true) }
            Spacer()
            switch stage {
            case .source:
                Button("Cancel") { dismiss() }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
                Button(busy ? "Fetching…" : "Fetch") { Task { await fetch() } }
                    .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction).disabled(busy || key.isEmpty)
            case .preview(let items):
                Button("Back") { stage = .source }.buttonStyle(QuietButton()).disabled(busy)
                let count = items.filter(\.included).count
                Button(busy ? "Importing…" : "Import \(count) Server\(count == 1 ? "" : "s")") {
                    Task {
                        busy = true
                        let results = await model.runImport(items)
                        busy = false
                        stage = .done(results)
                    }
                }
                .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction).disabled(busy || count == 0)
            case .done:
                Button("Done") { dismiss() }.buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction)
            }
        }
        .padding(16)
    }
}

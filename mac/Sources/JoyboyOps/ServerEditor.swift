import SwiftUI

struct ServerEditor: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss
    /// Set once the server exists, so retrying after a login error doesn't add it twice.
    @State private var id: String?
    private let savedAuth: AuthKind?
    @State private var fields: ServerFields
    @State private var admin: AdminFields
    @State private var port: String
    @State private var usesLogin: Bool
    @State private var problem: String?
    @State private var saving = false
    private let isNew: Bool

    init(server: Server?) {
        isNew = server == nil
        savedAuth = server?.admin?.auth
        _id = State(initialValue: server?.id)
        _fields = State(initialValue: server.map { .init(name: $0.name, host: $0.host, arch: $0.arch, note: $0.note) } ?? .init())
        _admin = State(initialValue: server?.admin.map { .init(user: $0.user, port: $0.port, auth: $0.auth) } ?? .init())
        _port = State(initialValue: String(server?.admin?.port ?? 22))
        _usesLogin = State(initialValue: true)
    }

    private var keepsSecret: Bool { savedAuth == admin.auth }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section(isNew ? "Add server" : "Edit server") {
                    TextField("Name", text: $fields.name, prompt: Text("contabo-1"))
                    TextField("IP or hostname", text: $fields.host, prompt: Text("203.0.113.10"))
                    Picker("Chip", selection: $fields.arch) { Text("Intel/AMD").tag("amd64"); Text("ARM").tag("arm64") }
                    TextField("Note", text: $fields.note, prompt: Text("Optional"))
                }
                Section {
                    if savedAuth == nil { Toggle("Save my SSH login", isOn: $usesLogin) }
                    if usesLogin {
                        TextField("User", text: $admin.user)
                        TextField("Port", text: $port)
                        Picker("Sign in with", selection: $admin.auth) { ForEach(AuthKind.allCases, id: \.self) { Text($0.label) } }
                        if admin.auth == .password {
                            SecureField("Password", text: $admin.password, prompt: Text(keepsSecret ? "Saved. Leave blank to keep it." : ""))
                        } else {
                            LabeledContent("Private key") {
                                HStack {
                                    Text(admin.privateKey.isEmpty ? (keepsSecret ? "Saved" : "None") : "New key ready").foregroundStyle(Theme.muted)
                                    Button("Paste") { useKey(NSPasteboard.general.string(forType: .string)) }
                                    Button("Choose file…", action: chooseKey)
                                }
                            }
                            SecureField("Passphrase", text: $admin.passphrase, prompt: Text("Only if the key has one"))
                        }
                    }
                } header: { Text("Your login") } footer: {
                    Text("For your terminal only. Encrypted in Ops and never given to deploys, which use their own key.").foregroundStyle(Theme.muted)
                }
            }
            .formStyle(.grouped).scrollContentBackground(.hidden)

            HStack {
                if let problem { Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(Theme.bad).font(.callout).fixedSize(horizontal: false, vertical: true) }
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction)
                    .disabled(saving || fields.name.isEmpty || fields.host.isEmpty)
            }
            .padding(16)
        }
        .frame(width: 500, height: 560)
        .background(Theme.panel)
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(saving)
    }

    private func useKey(_ text: String?) {
        guard let text, text.contains("PRIVATE KEY-----") else {
            problem = "That isn’t an SSH private key. Pick the file without .pub at the end."
            return
        }
        problem = nil
        admin.privateKey = text
    }

    private func chooseKey() {
        let panel = NSOpenPanel()
        panel.showsHiddenFiles = true
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appending(path: ".ssh")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        useKey(try? String(contentsOf: url, encoding: .utf8))
    }

    private func save() async {
        guard let port = Int(port.trimmingCharacters(in: .whitespaces)) else { return problem = "Port must be a number." }
        admin.port = port
        problem = nil
        saving = true
        defer { saving = false }
        do {
            try await model.save(id, fields, admin: usesLogin ? admin : nil) { id = $0 }
            dismiss()
        } catch { problem = error.localizedDescription }
    }
}

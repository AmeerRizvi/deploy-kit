import XCTest
@testable import JoyboyOps

final class JoyboyOpsTests: XCTestCase {
    private func connection(auth: AuthKind, knownHosts: String = "") -> Connection {
        Connection(host: "203.0.113.9", user: "root", port: 2222, auth: auth, password: "pw-secret", privateKey: "key-secret", passphrase: "pass-secret", knownHosts: knownHosts)
    }
    private let directory = URL(filePath: "/tmp/session")

    func testSecretsNeverReachTheArgumentList() {
        for auth in AuthKind.allCases {
            XCTAssertFalse(SSH.arguments(for: connection(auth: auth), directory: directory).joined(separator: " ").contains("secret"))
        }
    }
    func testPinnedHostIsStrictAndNewHostIsNot() {
        XCTAssertTrue(SSH.arguments(for: connection(auth: .key, knownHosts: "x"), directory: directory).contains("StrictHostKeyChecking=yes"))
        XCTAssertTrue(SSH.arguments(for: connection(auth: .key), directory: directory).contains("StrictHostKeyChecking=accept-new"))
        XCTAssertEqual(SSH.arguments(for: connection(auth: .key), directory: directory).suffix(2), ["--", "root@203.0.113.9"])
    }
    func testPKCEMatchesTheSpecExample() {
        XCTAssertEqual(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        XCTAssertEqual(PKCE.random().count, 43)
    }
    func testCallbackMustMatchThisSignIn() {
        XCTAssertEqual(BrowserSignIn.code(from: URL(string: "joyboy-ops://connected?code=abc&state=s")!, state: "s"), "abc")
        XCTAssertNil(BrowserSignIn.code(from: URL(string: "joyboy-ops://connected?code=abc&state=other")!, state: "s"))
    }
    func testPanelAddress() {
        XCTAssertEqual(OpsAPI.panelURL(from: " ops.joyboy.work/ ")?.absoluteString, "https://ops.joyboy.work")
        XCTAssertNotNil(OpsAPI.panelURL(from: "http://localhost:8090"))
        XCTAssertNil(OpsAPI.panelURL(from: "http://ops.joyboy.work"))
        XCTAssertNil(OpsAPI.panelURL(from: "http://localhost.evil.test"))
    }
    func testDecodesAPanelReply() throws {
        let json = #"{"id":"1","name":"a","host":"h","arch":"amd64","note":"","kind":"ssh","notebook":"","billing":{"cycle":"monthly","account":"x","amount":12.5,"currency":"EUR","expiresOn":"2027-01-31"},"hostKeyPinned":true,"deployAccess":false,"admin":{"user":"root","port":22,"auth":"key"},"projects":[{"entryId":null,"app":"api","name":"api","environment":"","location":"","notes":"","repo":"a/b","deploy":{"kind":"container","version":"0123456789012345678901234567890123456789","status":"success","deployedAt":"2026-12-15T10:00:00.123Z"}},{"entryId":"e1","app":null,"name":"Legacy CMS","environment":"Production","location":"https://cms.example.test/admin","notes":"","repo":"","deploy":null}]}"#
        let server = try OpsAPI.decoder.decode(Server.self, from: Data(json.utf8))
        XCTAssertEqual(server.projects[0].deploy?.shortVersion, "0123456")
        XCTAssertEqual(server.projects[0].deploy?.tone, .ok)
        XCTAssertNotNil(server.projects[0].deploy?.deployedAt)
        XCTAssertEqual(server.projects[1].url?.host(), "cms.example.test")
        XCTAssertEqual(server.projects[1].initials, "LC")
        XCTAssertEqual(server.billing?.amount, 12.5)
        XCTAssertTrue(server.matches("legacy"))
        XCTAssertFalse(server.matches("nothing-like-this"))
        XCTAssertEqual(server.connectCommand, "ssh root@h")
    }

    func testTurningBillingOffSendsNull() throws {
        var fields = ServerFields()
        fields.name = "a"
        let json = String(decoding: try JSONEncoder().encode(fields), as: UTF8.self)
        XCTAssertTrue(json.contains(#""billing":null"#), json)
    }

    private func day(_ text: String) -> Date { Billing.dayFormat.date(from: text)! }
    private func bill(_ cycle: BillingCycle, _ date: String) -> Billing { Billing(cycle: cycle, account: "", amount: nil, currency: "USD", expiresOn: date) }

    func testRecurringBillingRollsForwardAndFixedTermsExpire() {
        let calendar = Calendar(identifier: .gregorian)
        // Billed on the 31st: February clamps to its last day, March goes back to the 31st.
        XCTAssertEqual(bill(.monthly, "2026-01-31").nextDate(today: day("2026-02-10"), calendar: calendar), day("2026-02-28"))
        XCTAssertEqual(bill(.monthly, "2026-01-31").nextDate(today: day("2026-03-01"), calendar: calendar), day("2026-03-31"))
        XCTAssertEqual(bill(.yearly, "2024-06-01").nextDate(today: day("2026-12-15"), calendar: calendar), day("2027-06-01"))
        XCTAssertEqual(bill(.fixed, "2026-12-01").status(today: day("2026-12-15"), calendar: calendar), .expired(days: 14))
        XCTAssertEqual(bill(.fixed, "2026-12-20").status(today: day("2026-12-15"), calendar: calendar), .dueSoon(days: 5))
        XCTAssertEqual(bill(.monthly, "2026-12-15").status(today: day("2026-12-15"), calendar: calendar), .dueSoon(days: 0))
        XCTAssertEqual(bill(.yearly, "2027-06-01").status(today: day("2026-12-15"), calendar: calendar), .ok(days: 168))
        XCTAssertEqual(Billing(cycle: .monthly, account: "", amount: nil, currency: "", expiresOn: nil).status(), .none)
    }

    func testPsqlKeepsThePasswordOutOfItsArguments() {
        let c = Connection(kind: .postgres, host: "db.example.test", user: "admin@db", port: 5432, auth: .password, password: "pw:with\\colon", privateKey: "", passphrase: "", knownHosts: "")
        XCTAssertFalse(Psql.arguments(for: c).joined(separator: " ").contains("pw"))
        XCTAssertEqual(Psql.passLine(for: c), "db.example.test:5432:*:admin@db:pw\\:with\\\\colon\n")
    }

    // MARK: Import from ops-v2

    private let workerJSON = #"""
    {"servers":[
      {"id":"a","name":"AMEER MAIN 8GB","host":"95.111.246.225","user":"root","port":22,"password":"pw1","privateKey":"","privateKeyPassphrase":"","notes":"main box","createdAt":"x","updatedAt":"x",
       "billing":{"account":"Contabo","cycle":"monthly","amount":9.5,"currency":"eur","expiresOn":"2027-01-05"},
       "hostedProjects":[
         {"id":"p1","name":"Strength365","environment":"Production","location":"https://s365.test","notes":"","github":{"configurationId":"c","repository":{"id":1,"name":"strength-365","fullName":"joyboy-ae/strength-365","owner":"joyboy-ae","isPrivate":true,"htmlUrl":"https://github.com/joyboy-ae/strength-365","defaultBranch":"main","updatedAt":null}}},
         {"id":"p2","name":"WA WhatsApp","environment":"Production\nline","location":"","notes":"n","github":null,"avatar":null}]},
      {"id":"b","kind":"postgres","name":"ameer-postgres-free-2026","host":"pg.postgres.database.azure.com","user":"pgadminuser","port":5432,"password":"pw2","privateKey":"","privateKeyPassphrase":"","notes":null,"billing":{"broken":true},"createdAt":"x","updatedAt":"x"},
      {"id":"c","name":"ORACLE ALWAYS FREE SERVER (ARM)","host":"193.123.87.188","user":"opc","port":22,"password":"","privateKey":"-----BEGIN OPENSSH PRIVATE KEY-----\nk\n-----END OPENSSH PRIVATE KEY-----\n","privateKeyPassphrase":"pp","notes":"","hostedProjects":[],"createdAt":"x","updatedAt":"x"},
      {"id":"d","name":"no login","host":"203.0.113.50","user":"root","port":22,"password":"","privateKey":"","privateKeyPassphrase":"","notes":"","hostedProjects":[],"createdAt":"x","updatedAt":"x"}
    ]}
    """#

    func testSlugs() {
        XCTAssertEqual(ImportPlan.slug("AMEER MAIN 8GB"), "ameer-main-8gb")
        XCTAssertEqual(ImportPlan.slug("ORACLE ALWAYS FREE SERVER (ARM)"), "oracle-always-free-server-arm")
        XCTAssertEqual(ImportPlan.slug("  Café — Prod! "), "cafe-prod")
        XCTAssertEqual(ImportPlan.slug("***"), "server")
    }

    func testNewServersGetEverything() throws {
        let items = ImportPlan.make(try V2Source.decode(Data(workerJSON.utf8)), existing: [])
        XCTAssertEqual(items.map(\.name), ["ameer-main-8gb", "ameer-postgres-free-2026", "oracle-always-free-server-arm", "no-login"])
        let main = items[0]
        XCTAssertFalse(main.isMerge)
        XCTAssertEqual(main.fields.note, "AMEER MAIN 8GB")
        XCTAssertEqual(main.fields.notebook, "main box")
        XCTAssertEqual(main.fields.billing?.currency, "EUR")
        XCTAssertEqual(main.admin?.auth, .password)
        XCTAssertEqual(main.admin?.password, "pw1")
        XCTAssertEqual(main.projects.map(\.repo), ["joyboy-ae/strength-365", ""])
        XCTAssertEqual(main.projects[1].environment, "Production line")
        // A broken billing block is dropped, not fatal; PostgreSQL always signs in with a password.
        XCTAssertEqual(items[1].fields.kind, .postgres)
        XCTAssertNil(items[1].fields.billing)
        XCTAssertEqual(items[1].admin?.auth, .password)
        XCTAssertEqual(items[1].fields.note, "")
        XCTAssertEqual(items[2].fields.arch, "arm64")
        XCTAssertEqual(items[2].admin?.auth, .key)
        XCTAssertEqual(items[2].admin?.passphrase, "pp")
        XCTAssertNil(items[3].admin)
        XCTAssertEqual(items[3].problems, ["No login saved in ops-v2"])
    }

    func testTheShortExportHasNoProjects() throws {
        let json = #"{"servers":[{"id":"a","name":"x","host":"h","user":"root","port":22,"kind":"ssh","auth":"password","password":"p","privateKey":"","privateKeyPassphrase":"","notes":"","billing":null}]}"#
        let item = ImportPlan.make(try V2Source.decode(Data(json.utf8)), existing: [])[0]
        XCTAssertTrue(item.projects.isEmpty)
        XCTAssertEqual(item.problems.count, 1)
        XCTAssertThrowsError(try V2Source.decode(Data("[]".utf8)))
    }

    func testAnExistingServerIsOnlyFilledIn() throws {
        let existingJSON = #"{"id":"s1","name":"contabo-1","host":"95.111.246.225","arch":"amd64","note":"","kind":"ssh","notebook":"","billing":null,"hostKeyPinned":false,"deployAccess":true,"admin":{"user":"root","port":22,"auth":"key"},"projects":[{"entryId":null,"app":"strength-api","name":"strength-api","environment":"","location":"","notes":"","repo":"joyboy-ae/strength-365","deploy":null},{"entryId":"e1","app":null,"name":"wa whatsapp","environment":"","location":"","notes":"","repo":"","deploy":null}]}"#
        let existing = try OpsAPI.decoder.decode(Server.self, from: Data(existingJSON.utf8))
        let item = ImportPlan.make(try V2Source.decode(Data(workerJSON.utf8)), existing: [existing])[0]
        XCTAssertTrue(item.isMerge)
        XCTAssertEqual(item.name, "contabo-1")
        XCTAssertTrue(item.fillsDetails)
        XCTAssertEqual(item.fields.notebook, "main box")
        XCTAssertNil(item.admin, "a saved login is never replaced")
        XCTAssertEqual(item.projects.map(\.name), ["Strength365"])
        XCTAssertEqual(item.projects[0].app, "strength-api", "linked to the Ops app with the same repo")
        XCTAssertEqual(item.skippedProjects, 1)
        // New names never collide with what's there.
        let renamed = ImportPlan.make(try V2Source.decode(Data(workerJSON.utf8)), existing: [try OpsAPI.decoder.decode(Server.self, from: Data(existingJSON.replacingOccurrences(of: "contabo-1", with: "no-login").replacingOccurrences(of: "95.111.246.225", with: "198.51.100.1").utf8))])
        XCTAssertEqual(renamed[3].name, "no-login-2")
    }
}

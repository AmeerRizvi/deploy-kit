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
}

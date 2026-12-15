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
        let json = #"{"id":"1","name":"a","host":"h","arch":"amd64","note":"","hostKeyPinned":true,"deployAccess":false,"admin":{"user":"root","port":22,"auth":"key"},"apps":[{"name":"api","repo":"a/b","kind":"container","version":"0123456789012345678901234567890123456789","status":"success","deployedAt":"2026-12-15T10:00:00.123Z"}]}"#
        let server = try OpsAPI.decoder.decode(Server.self, from: Data(json.utf8))
        XCTAssertEqual(server.apps[0].shortVersion, "0123456")
        XCTAssertEqual(server.apps[0].tone, .ok)
        XCTAssertNotNil(server.apps[0].deployedAt)
    }
}

import AppKit
import AuthenticationServices
import CryptoKit
import Security

/// The device token, one per panel address.
enum TokenStore {
    private static func query(_ panel: URL) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "joyboy-ops", kSecAttrAccount as String: panel.absoluteString]
    }
    static func read(_ panel: URL) -> String? {
        var query = query(panel)
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ token: String, for panel: URL) throws {
        SecItemDelete(query(panel) as CFDictionary)
        var item = query(panel)
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw APIError(status: 0, message: "Couldn’t save the sign-in to your Keychain (\(status)).") }
    }
    static func delete(_ panel: URL) { SecItemDelete(query(panel) as CFDictionary) }
}

enum PKCE {
    static func random() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        precondition(SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess)
        return base64url(Data(bytes))
    }
    static func challenge(for verifier: String) -> String { base64url(Data(SHA256.hash(data: Data(verifier.utf8)))) }
    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

/// Opens the panel in the browser, where you log in with GitHub and approve this Mac.
@MainActor
final class BrowserSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    nonisolated static let scheme = "joyboy-ops"
    private var session: ASWebAuthenticationSession?

    func start(panel: URL) async throws -> OpsAPI.SignedIn {
        let verifier = PKCE.random(), state = PKCE.random()
        let url = panel.appending(path: "devices/connect").appending(queryItems: [
            .init(name: "name", value: Host.current().localizedName ?? "Mac"),
            .init(name: "challenge", value: PKCE.challenge(for: verifier)),
            .init(name: "state", value: state),
        ])
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.scheme) { url, error in
                if let url { continuation.resume(returning: url) } else { continuation.resume(throwing: error ?? CancellationError()) }
            }
            session.presentationContextProvider = self
            self.session = session
            // On failure to start, the completion handler reports the error.
            session.start()
        }
        session = nil
        guard let code = Self.code(from: callback, state: state) else { throw APIError(status: 0, message: "The browser’s reply didn’t match this sign-in. Try again.") }
        return try await OpsAPI(base: panel, token: nil).redeem(code: code, verifier: verifier)
    }

    nonisolated static func code(from callback: URL, state: String) -> String? {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard callback.scheme == scheme, items.first(where: { $0.name == "state" })?.value == state else { return nil }
        return items.first { $0.name == "code" }?.value
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { NSApp.keyWindow ?? NSApp.windows.first ?? ASPresentationAnchor() }
}

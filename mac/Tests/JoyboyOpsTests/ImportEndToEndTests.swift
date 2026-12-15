import XCTest
@testable import JoyboyOps

/// Runs a real import against a running panel and an ops-v2-shaped Worker. Skipped unless
/// OPS_IMPORT_E2E=1, with OPS_URL, OPS_TOKEN and V2_WORKER/V2_KEY pointing at test services.
@MainActor
final class ImportEndToEndTests: XCTestCase {
    func testImportTwice() async throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["OPS_IMPORT_E2E"] == "1", "Set OPS_IMPORT_E2E=1 to run against a demo panel")
        let model = AppModel()
        await model.refresh()
        XCTAssertNil(model.offline)
        let before = model.servers.count

        let sources = try await V2Source.fetch(worker: env["V2_WORKER"]!, key: env["V2_KEY"]!)
        let plan = ImportPlan.make(sources, existing: model.servers)
        for item in plan { print("PLAN", item.originalName, "→", item.name, item.isMerge ? "merge" : "new", item.projects.map(\.name), item.problems) }
        let results = await model.runImport(plan)
        for r in results { print("RESULT", r.name, r.done, r.failed ?? "ok") }
        XCTAssertTrue(results.allSatisfy { $0.failed == nil })
        XCTAssertEqual(model.servers.count, before + plan.filter { !$0.isMerge }.count)

        // A second run adds nothing.
        let again = ImportPlan.make(try await V2Source.fetch(worker: env["V2_WORKER"]!, key: env["V2_KEY"]!), existing: model.servers)
        XCTAssertTrue(again.allSatisfy { $0.isMerge && $0.projects.isEmpty && $0.admin == nil && !$0.fillsDetails }, "\(again.map { ($0.name, $0.projects.map(\.name)) })")
    }
}

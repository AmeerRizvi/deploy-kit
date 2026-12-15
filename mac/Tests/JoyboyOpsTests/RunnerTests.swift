import XCTest
@testable import JoyboyOps

final class RunnerTests: XCTestCase {
    private func folder(_ runner: String, svc: String? = nil) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "runner-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // Written the way the runner writes it: with a UTF-8 byte-order mark.
        try (Data([0xEF, 0xBB, 0xBF]) + Data(runner.utf8)).write(to: dir.appending(path: ".runner"))
        if let svc { try svc.write(to: dir.appending(path: "svc.sh"), atomically: true, encoding: .utf8) }
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        return dir
    }

    func testReadsRepositoryRunnerWithByteOrderMark() throws {
        let dir = try folder(#"{"agentName":"ameermacstudios-Mac-Studio","gitHubUrl":"https://github.com/joyboy-ae/wabridge","workFolder":"_work"}"#,
                             svc: "#!/bin/bash\n\nSVC_NAME=\"actions.runner.joyboy-ae-wabridge.ameermacstudios-Mac-Studio\"\nSVC_NAME=${SVC_NAME// /_}\n")
        let r = try XCTUnwrap(LocalRunner.read(dir))
        XCTAssertEqual(r.scope, "joyboy-ae/wabridge")
        XCTAssertFalse(r.isOrganisation)
        XCTAssertEqual(r.serviceLabel, "actions.runner.joyboy-ae-wabridge.ameermacstudios-Mac-Studio")
        XCTAssertEqual(r.settingsURL?.absoluteString, "https://github.com/joyboy-ae/wabridge/settings/actions/runners")
    }

    func testReadsOrganisationRunnerWithoutSvcScript() throws {
        let dir = try folder(#"{"agentName":"mac studio joyboy","gitHubUrl":"https://github.com/joyboy-ae"}"#)
        let r = try XCTUnwrap(LocalRunner.read(dir))
        XCTAssertTrue(r.isOrganisation)
        XCTAssertEqual(r.serviceLabel, "actions.runner.joyboy-ae.mac_studio_joyboy")
        XCTAssertEqual(r.settingsURL?.absoluteString, "https://github.com/organizations/joyboy-ae/settings/actions/runners")
    }

    func testIgnoresFoldersThatAreNotRunners() throws {
        let dir = try folder("not json")
        XCTAssertNil(LocalRunner.read(dir))
        XCTAssertNil(LocalRunner.read(dir.appending(path: "missing")))
    }

    func testActivityFromLog() {
        let log = """
        [2026-12-12 19:47:57Z INFO Terminal] WRITE LINE: 2026-12-12 19:47:57Z: Job deploy / Build (shipworkz) completed with result: Succeeded
        [2026-12-12 19:48:00Z INFO Terminal] WRITE LINE: 2026-12-12 19:48:00Z: Running job: deploy / Build and deploy web (production)
        [2026-12-12 19:48:01Z INFO JobDispatcher] something else
        """
        XCTAssertEqual(RunnerStatus.activity(fromLog: log[...]), .busy(job: "deploy / Build and deploy web (production)"))
        XCTAssertEqual(RunnerStatus.activity(fromLog: (log + "\n[x] WRITE LINE: Job deploy completed with result: Succeeded")[...]), .idle)
        XCTAssertEqual(RunnerStatus.activity(fromLog: "[x] WRITE LINE: 2026-12-13 15:09:05Z: Listening for Jobs"), .idle)
        XCTAssertEqual(RunnerStatus.activity(fromLog: "nothing useful"), .unknown)
    }

    func testStatusLabels() {
        var s = RunnerStatus()
        XCTAssertEqual(s.label, "Not a service yet")
        s.serviceInstalled = true
        XCTAssertEqual(s.label, "Stopped")
        s.servicePID = 42; s.activity = .idle
        XCTAssertEqual(s.label, "Online")
        s.servicePID = nil; s.manualPID = 7
        XCTAssertEqual(s.label, "Online, outside the service")
    }

    func testShellRunsWithoutAShell() async {
        let r = await Shell.run("/bin/echo", ["a; rm -rf /", "$HOME"])
        XCTAssertEqual(r.status, 0)
        XCTAssertEqual(r.output, "a; rm -rf / $HOME\n")
    }

    func testProtectedFolders() {
        let home = FileManager.default.homeDirectoryForCurrentUser
        XCTAssertTrue(RunnerControl.isProtected(home.appending(path: "Documents/RUNNERS/WABRIDGE")))
        XCTAssertTrue(RunnerControl.isProtected(home.appending(path: "Desktop/x")))
        XCTAssertFalse(RunnerControl.isProtected(home.appending(path: "Runners/joyboy-ae")))
        XCTAssertFalse(RunnerControl.isProtected(home.appending(path: "DocumentsArchive/x")))
        XCTAssertFalse(RunnerControl.isProtected(RunnerControl.home))
    }
}

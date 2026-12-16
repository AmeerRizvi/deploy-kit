// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "Ops",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/migueldeicaza/SwiftTerm", from: "1.2.1")
    ],
    targets: [
        .executableTarget(name: "Ops", dependencies: ["SwiftTerm"]),
        .testTarget(name: "OpsTests", dependencies: ["Ops"]),
    ]
)

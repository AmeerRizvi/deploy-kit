// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "JoyboyOps",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/migueldeicaza/SwiftTerm", from: "1.2.1")
    ],
    targets: [
        .executableTarget(name: "JoyboyOps", dependencies: ["SwiftTerm"]),
        .testTarget(name: "JoyboyOpsTests", dependencies: ["JoyboyOps"]),
    ]
)

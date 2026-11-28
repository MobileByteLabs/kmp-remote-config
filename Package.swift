// swift-tools-version:5.9
// Swift Package for iOS-only (and macOS) apps. RConfigCore is the KMP SDK as an XCFramework —
// build it first: ./gradlew :cmp-remote-config-compose:assembleRConfigCoreReleaseXCFramework
// RConfig is the Swift layer over it: async/await, an AsyncStream of updates, a SwiftUI template view.
//
// Consuming from another repo: replace the binaryTarget's `path:` with
//   url: "https://…/RConfigCore.xcframework.zip", checksum: "<swift package compute-checksum>"
// (documented, not wired — nothing is published from this repository).
import PackageDescription

let package = Package(
    name: "RConfig",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "RConfig", targets: ["RConfig"]),
    ],
    targets: [
        .binaryTarget(
            name: "RConfigCore",
            path: "cmp-remote-config-compose/build/XCFrameworks/release/RConfigCore.xcframework"
        ),
        .target(
            name: "RConfig",
            dependencies: ["RConfigCore"],
            path: "ios/Sources/RConfig"
        ),
    ]
)

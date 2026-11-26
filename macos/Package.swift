// swift-tools-version: 6.0
import Foundation
import PackageDescription

// Refract.app is assembled from this package by build-app.sh (see the README,
// "Building the macOS app"). RefractCore holds everything that doesn't touch
// the screen (the server's lifecycle) so that it is tested with `swift test`.
var packageDependencies: [Package.Dependency] = [
    // Exact: the framework is embedded in a signed app and verified by its checksum.
    .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.10.1"),
]
var appDependencies: [Target.Dependency] = ["RefractCore", .product(name: "Sparkle", package: "Sparkle")]
var appSettings: [SwiftSetting] = []
if let path = ProcessInfo.processInfo.environment["REFRACT_LATEX_EDITOR_PATH"], !path.isEmpty {
    packageDependencies.append(.package(name: "LatexEditor", path: path))
    appDependencies.append(.product(name: "LaTeXEditor", package: "LatexEditor"))
    appSettings.append(.define("REFRACT_NATIVE_EDITOR"))
}

let package = Package(
    name: "Refract",
    platforms: [.macOS(.v13)],
    products: [.executable(name: "Refract", targets: ["Refract"])],
    dependencies: packageDependencies,
    targets: [
        .target(name: "RefractCore"),
        .executableTarget(name: "Refract", dependencies: appDependencies, swiftSettings: appSettings),
        .testTarget(name: "RefractCoreTests", dependencies: ["RefractCore"]),
    ],
    swiftLanguageModes: [.v5]
)

// swift-tools-version: 6.4
import PackageDescription

let package = Package(
    name: "ReAIUpdates",
    platforms: [.macOS(.v15)],
    products: [.library(name: "ReAIUpdates", targets: ["ReAIUpdates"])],
    dependencies: [
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.0"),
    ],
    targets: [.target(name: "ReAIUpdates", dependencies: ["Sparkle"])]
)

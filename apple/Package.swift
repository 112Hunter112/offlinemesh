// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "OfflineMesh",
    platforms: [.iOS(.v16)],
    products: [.library(name: "OfflineMesh", targets: ["OfflineMesh"])],
    targets: [.target(name: "OfflineMesh", path: ".", exclude: [
        "Generated", "Info.plist", "xtool.yml", "project.yml", "bundle.cjs", "client.js", "check.cjs"
    ], sources: ["Mesh.swift"])],
    swiftLanguageModes: [.v5]
)

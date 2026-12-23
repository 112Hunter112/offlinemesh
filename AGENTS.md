# OfflineMesh

## Windows PowerShell checks

Run at the repository root. Stop at the first error. Use Node 22, a JDK 17 toolchain and Android SDK 36.
The local tools folder supplies Node, esbuild and Playwright for this machine.

    $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
    $env:Path = "$HOME\mesh-tools\node_modules\node-win-x64\bin;$env:Path"
    $env:NODE_PATH = "$HOME\mesh-tools\node_modules"
    .\gradlew.bat :app:testDebugUnitTest --tests "*DialSlotsTest"
    node --test uiserver/src/test/js/meshcore.test.mjs
    .\gradlew.bat build :desktop:installDist
    $env:SKIP_BUILD = "1"
    node uiserver/src/test/js/webnode-interop.mjs
    git diff --check

The Node test refreshes core/build/web-vectors before the JVM suite.
Run .\Start-Mesh.cmd in a separate console with Rust available. Press Enter to release the four nodes.
In a second console with the same Node environment, run these browser checks.

    node scripts/check-ui.cjs
    node apple/bundle.cjs
    node apple/check.cjs

Use a separate fresh simulation for scripts/e2e.sh. It changes the test identities and bans a peer.
The Apple test runs in WebKit with a simulated stream. Verify the native target on physical hardware separately.
After Swift, xtool and the iOS SDK are configured, run this in WSL from apple/ after bundling.

    ~/.local/bin/xtool dev build --configuration release

## Project map
- Read STATUS.md and Part 5 of OFFLINEMESH_COMPLETE_GUIDE.md. CLAUDE.md records the shared workflow.
- core has the wire format, routing and persistence. Keep the frozen protocol and API 29 compatibility.
- app owns Android BLE. Compare DialSlotsTest and ScanLimiterTest before changing connection lifetime.
- lan and desktop own sockets and launch flags. Simulated nodes bind to loopback.
- uiserver/src/main/resources/web/index.html is shared by Android, desktop and Apple. Keep the UI framework-free.
- apple/Mesh.swift uses Core Bluetooth and a locally bundled page. Regenerate Generated/mesh.html through bundle.cjs.
- Versions live in gradle/libs.versions.toml and gradle/wrapper/gradle-wrapper.properties.

## Boundaries and review
- Ask before adding dependencies, editing CI, changing identity or auth, or changing persisted formats.
- Never stage secrets, local node identities, build products, .env files or machine-specific configuration.
- Validate incoming frame lengths and use textContent for peer-controlled values.
- Test disconnects, failed handshakes and retry limits. Report real-device coverage separately.
- Keep changes local until the owner requests a push. Update STATUS.md with outcomes and blockers.

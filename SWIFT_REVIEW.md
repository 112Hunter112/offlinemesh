# Swift review: apple/ (OfflineMesh iOS prototype)

Date: 17 December 2026. Review only: no `.swift`, plist or yml file was changed.
Files read: `apple/Mesh.swift` (177 lines), `apple/Package.swift`, `apple/project.yml`, `apple/xtool.yml`, `apple/Info.plist`. I also read `BleL2capTransport.kt` to check the Android advertisement and `uiserver/.../index.html` for safe-area use.

Not verified: nothing was compiled. WSL has xtool 1.25.0 but no Swift toolchain and no iOS SDK yet, so every finding comes from reading the code and the xtool docs. The Apple behaviour described in finding 1 is from Apple's published migration guidance as I know it; confirm it against the Xcode 27 release notes before relying on the exact failure mode.

## Summary

| #   | Severity | Where                        | Problem                                                                                   |
| --- | -------- | ---------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | High     | Mesh.swift:5-26, Info.plist  | No UIScene lifecycle; an app built with the iOS 27 SDK may refuse to launch               |
| 2   | High     | Mesh.swift:117-137           | Bluetooth connect and L2CAP open have no timeout; a silent peer hangs the session forever |
| 3   | Medium   | Mesh.swift:106, 121          | Status text contains a literal `?` where an ellipsis was lost                             |
| 4   | Medium   | Mesh.swift:77, 100-105       | False "Enable Bluetooth" message while Bluetooth state is still unknown                   |
| 5   | Medium   | Mesh.swift:22                | Force unwrap crashes the app at launch if `mesh.html` is not bundled                      |
| 6   | Low      | Mesh.swift:35, 74-93         | `psm` is not cleared in `reset()`                                                         |
| 7   | Low      | Mesh.swift:66                | `String.count` is O(n); use `utf8.count`                                                  |
| 8   | Low      | Mesh.swift:18                | `UIScreen.main` is deprecated (goes away with finding 1)                                  |
| 9   | Low      | Info.plist:7, project.yml:17 | The two Bluetooth usage strings differ                                                    |
| 10  | Info     | Package.swift:5, 7           | `@main` in a library target: confirm on first xtool build                                 |

## 1. High: add the UIScene lifecycle (Mesh.swift:5-26, Info.plist)

Root cause: `MeshApp` is a `UIApplicationDelegate` that creates and owns the `UIWindow` inside `application(_:didFinishLaunchingWithOptions:)` (lines 9-24), and `Info.plist` has no `UIApplicationSceneManifest`. Apple has said UIKit apps must move to the scene-based lifecycle, and that apps built with the iOS 27-era SDK without it will fail at launch. The target device in this project (iOS 27.0.1 in vphone, an iPhone 18 Pro Max) is on that side of the change.

There are no URL or other lifecycle handlers in the current file, so nothing else has to move off the app delegate.

Fix, `Mesh.swift` (replace lines 5-26):

```swift
@main
final class MeshApp: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var radio: MeshRadio?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let root = UIViewController()
        let web = WKWebView(frame: .zero)
        let radio = MeshRadio(web)
        self.radio = radio
        web.configuration.userContentController.add(radio, name: "mesh")
        web.navigationDelegate = radio
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        root.view = web
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = root
        self.window = window
        window.makeKeyAndVisible()
        guard let page = Bundle.main.url(forResource: "mesh", withExtension: "html") else { return }
        web.loadFileURL(page, allowingReadAccessTo: page)
    }

    func sceneDidDisconnect(_ scene: UIScene) { radio = nil }
}
```

Fix, `Info.plist`: add this entry (xtool applies the file on top of its generated plist, so only the new key is needed). `UILaunchScreen` is already present at lines 10-11, so nothing to add there.

```xml
<key>UIApplicationSceneManifest</key>
<dict>
	<key>UIApplicationSupportsMultipleScenes</key>
	<false/>
</dict>
```

Fix, `project.yml` (XcodeGen path), under `settings.base`:

```yaml
INFOPLIST_KEY_UIApplicationSceneManifest_Generation: YES
```

Notes: the scene is wired from code through `configurationForConnecting`, so no class name has to be written into the plist. That avoids guessing the module name that xtool and XcodeGen each give the target. Keeping a strong reference to `MeshRadio` in the scene delegate matters because `WKWebView.navigationDelegate` is weak. The script message handler holds it strongly today, but do not rely on that.

## 2. High: no timeout on connect or L2CAP open (Mesh.swift:117-137)

Root cause: after a service-data match, `didDiscover` stops scanning, stores `peer` and calls `central.connect(peripheral)` (lines 117-122). Core Bluetooth never times out a pending connect, and `openL2CAPChannel` (line 126) has no timeout either. If the Android side stops advertising, leaves range, or never accepts the channel, `didFailToConnect` and `didOpen` are never called. `peer` stays set, `scan()` returns early on `peer == nil` (line 101), and the page shows "Connecting over Bluetooth" forever. The project rules ask for tests of failed handshakes and retry limits; this is the missing path.

Fix: a single deterministic timer that covers both phases. Add a property:

```swift
private var connectTimeout: DispatchWorkItem?
private let connectTimeoutSeconds = 12.0
```

Start it right after `central.connect(peripheral)` (line 122):

```swift
armConnectTimeout()
```

Add these methods:

```swift
private func armConnectTimeout() {
    connectTimeout?.cancel()
    let item = DispatchWorkItem { [weak self] in
        guard let self, self.channel == nil, let p = self.peer else { return }
        self.central.cancelPeripheralConnection(p)
        self.emit("status", "Could not reach the device. Move closer and try again.")
        self.reset()
    }
    connectTimeout = item
    DispatchQueue.main.asyncAfter(deadline: .now() + connectTimeoutSeconds, execute: item)
}
```

Cancel it when the link opens (in `didOpen`, after `channel = link`, line 141) and in `reset()` (add as the first line of the function, line 75):

```swift
connectTimeout?.cancel(); connectTimeout = nil
```

Peer cleanup: there is a single `peer`, not a peer table. `reset()` already clears `peer`, `channel`, `pending` and the delegate, and cancels the peripheral connection when Bluetooth is on (lines 86-92). The timeout path calls `cancelPeripheralConnection` first, so the cancel still happens when `reset()` sees Bluetooth off.

Add a retry cap as well, per the project rule: count timeouts in a `private var failures = 0` that resets on a successful open, and stop re-arming `scan()` after 3 failures until the page sends a new `scan` message.

## 3. Medium: literal `?` in status text (Mesh.swift:106, 121)

`"Looking for a nearby Android device?"` and `"Connecting over Bluetooth?"` read like questions. They look like an ellipsis lost to an encoding step. Change to `"Looking for a nearby Android device…"` and `"Connecting over Bluetooth…"`, and keep the file saved as UTF-8.

## 4. Medium: false "Enable Bluetooth" message (Mesh.swift:77, 95-105)

`reset()` reads `central.isScanning` (line 77). `central` is a lazy var (line 31), so the first `scan` message creates the manager. `scan()` then runs while `central.state` is still `.unknown`, so it falls into the `guard central.state == .poweredOn` branch and emits "Enable Bluetooth and allow OfflineMesh to use it in Settings." before the real state arrives. `centralManagerDidUpdateState` then calls `scan()` again and fixes it, but the user sees a wrong message first.

Fix, replace the guard in `scan()`:

```swift
switch central.state {
case .poweredOn: break
case .unknown, .resetting: return                       // wait for centralManagerDidUpdateState
case .unauthorized:
    emit("status", "Allow OfflineMesh to use Bluetooth in Settings."); return
default:
    emit("status", "Turn on Bluetooth to find nearby devices."); return
}
```

## 5. Medium: force unwrap at launch (Mesh.swift:22)

`Bundle.main.url(forResource: "mesh", withExtension: "html")!` crashes the app if the resource is missing. `apple/Generated/` is git-ignored, so a clone that skips `node apple/bundle.cjs` builds an app that crashes on start (both `xtool.yml` and `project.yml` reference the file). The fix is already in the finding 1 code (`guard let ... else { return }`). Better: load a small inline error page that says to run `node apple/bundle.cjs`.

## 6. Low: `psm` not cleared (Mesh.swift:35, 74-93)

`reset()` clears `peer`, `channel` and `pending` but leaves `psm` at its last value. It is overwritten on the next discovery, so there is no live bug. Add `psm = 0` to `reset()` so stale state cannot leak into a later connect.

## 7. Low: `encoded.count` (Mesh.swift:66)

`String.count` walks every Character, so it is O(n) on up to 80,008 characters per message. Use `encoded.utf8.count`, which is O(1) for native strings and gives the same bound for base64.

## 8. Low: `UIScreen.main` (Mesh.swift:18)

Deprecated since iOS 16 (project minimum is 16). Finding 1's `UIWindow(windowScene:)` removes it.

## 9. Low: usage strings differ (Info.plist:7, project.yml:17)

`Info.plist` says "Connect to nearby OfflineMesh devices without internet." and `project.yml` says "Find nearby OfflineMesh phones and exchange messages without internet." Pick one. The user sees this text in the permission prompt.

## 10. Info: `@main` inside a library target (Package.swift:5-7)

The product is `.library` and the target holds `@main`. xtool's own templates use a library product, so this should be fine, but I could not confirm that `@main` on a UIKit delegate class links as the entry point under xtool 1.25.0. If the first `xtool dev build` fails with an undefined `main`, that is the place to look.

## Checked and fine

- Android advertises both the service UUID and service data (`BleL2capTransport.kt:154, 164`), so the iOS scan filter `scanForPeripherals(withServices:)` at Mesh.swift:107 will match, and the 6-byte service data with a 2-byte PSM at bytes 4-5 (lines 114-116) matches `encodeServiceData`.
- Web page uses `viewport-fit=cover` and `env(safe-area-inset-*)` (index.html lines 5, 18, 20, 51), so `contentInsetAdjustmentBehavior = .never` is correct.
- `web.configuration.userContentController.add(...)` after init works because the controller is a shared reference.
- Navigation is locked to the bundled page (lines 41-45) and message handlers check frame, id, type and size (lines 53-68). Base64 and size limits look sound.
- `drain()` and the stream handlers close and unschedule streams in a safe order.
- No `UIBackgroundModes`: the Bluetooth link will drop when the app is backgrounded. Fine for a foreground prototype; say so in the docs.

## Build requirements (from xtool's documentation)

I read these from xtool's `Installation-Linux.md` and `Control.md` through a page summarizer, so confirm them on xtool.sh before downloading anything.

- Swift toolchain: 6.4, installed in the Linux or WSL distro. `Package.swift` uses tools-version 6.0 and `swiftLanguageModes: [.v5]`, which a 6.4 toolchain accepts.
- Apple download: Xcode 27.1 as `Xcode.xip`, from developer.apple.com/download/all/?q=Xcode (browser sign-in with an Apple ID; `curl` will not work).
- Where it goes: nowhere in advance. Run `xtool setup` in WSL; after login it asks "Path to Xcode.xip:" and builds the iOS SDK from it. Verify with `swift sdk list`, which should list `darwin`. Keep the `.xip` on `D:` (136 GB free) and give the `/mnt/d/...` path.
- Signing: xtool accepts either an App Store Connect API key (paid Developer Program, Team Key with App Manager role) or an Apple ID password login that works for any Apple ID but uses private Apple APIs. The docs suggest a throwaway Apple ID for the password route.
- Bundle ID: on a real device xtool prepends a prefix such as `XTL-1234.`, so the installed ID will be `XTL-<id>.com.offlinemesh.local.ios`. Free accounts cannot share an identical ID across two accounts. This does not affect the Android or web side.
- `xtool.yml` is valid for the fields documented: `version`, `bundleID`, `infoPath` (keys layered over xtool's generated plist) and `resources` (files placed at the app bundle root, so `Generated/mesh.html` ends up where `Bundle.main.url(forResource: "mesh")` looks). No `iconPath` is set, so the app gets the default icon.
- No entitlements are needed: Core Bluetooth central mode only needs `NSBluetoothAlwaysUsageDescription`, which both plist paths set.
- USB install from WSL needs `usbmuxd` and USBIPD passthrough for a physical iPhone. This is only needed to deploy to a device, not to build.
- Build order: `node apple/bundle.cjs`, then in `apple/`: `~/.local/bin/xtool dev build --configuration release`. Build only after vphone finishes.

## Suggested order of work

1. Finding 1 and finding 2 together (both touch `Mesh.swift` and `Info.plist`).
2. Findings 3 to 5 in the same pass.
3. Run `node apple/check.cjs` (WebKit page test) to make sure the page side is untouched.
4. First `xtool dev build`, then a physical-device Bluetooth test. The simulated-stream test does not exercise Core Bluetooth.

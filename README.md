# OfflineMesh

Secure messaging for phones with no internet and no server. Phones pass messages to each other over Bluetooth LE (or a LAN), and every relay is assumed to be a stranger.

**Not audited. Do not rely on it where your safety depends on it.** This is a hackathon build. Read `docs/THREATS.md` for what it does and does not protect against.

## What it does

- Direct messages encrypted end to end (ECDH + AES-256-GCM) and padded to a size bucket. Relays cannot read them.
- Every message signed; the node ID is a hash of the public key. A changed message is rejected at the next honest phone.
- Public posts limited to 3 per 10 seconds per key, with cryptographic proof and a ban for cheaters. Link scoring closes misbehaving links.
- DMs are routed, not flooded, with a backup route if a relay drops them. Group chats up to 16 people.
- Panic wipe, impersonation warning, QR hop for short messages, mission profiles, photo DMs.
- Android app (R8 release APK about 2.4 MB) and a desktop node over TCP.
- Browser guests (for example an iPhone) join through the host phone's hotspot and run a full web client in the page: their own key, signed posts, encrypted DMs. They cannot relay. The host can also hand out the APK offline.

## How it works

There is no server and no account. Each phone makes its own key pair on first run, and its ID is a hash of the public key. Phones link to whoever is in range, up to five at a time, and carry messages for each other.

```mermaid
flowchart LR
    A["Phone A<br/>writes a DM to C"] -- "encrypted for C" --> B["Phone B<br/>relays, cannot read it"]
    B -- "same sealed message" --> C["Phone C<br/>decrypts it"]
    C -. "signed receipt" .-> B
    B -. "signed receipt" .-> A
    B <--> D["Phone D"]
    G["iPhone browser guest"] -- "host phone's hotspot" --> B
```

**Finding a route.** Each phone sends a signed presence beacon every 30 seconds. As beacons travel, every phone learns which neighbour leads to whom. A direct message then follows one path and the receipt comes back the same way. If no receipt arrives, the sender tries a backup route.

**Public posts** have to reach everyone, so each phone forwards a post once per link and stops after six hops.

**Catching up.** When two phones meet, they compare which messages from the last hour each one holds and exchange what is missing.

**Trusting nobody.** Every phone checks every message before it shows or forwards it. Cheap checks run first, so junk costs little to refuse:

```mermaid
flowchart LR
    M["Message arrives"] --> S{"Seen before?"}
    S -- yes --> X["Drop"]
    S -- no --> P{"Well formed,<br/>proof of work ok?"}
    P -- no --> R["Drop and lower<br/>the link's score"]
    P -- yes --> V{"Signature ok?"}
    V -- no --> R
    V -- yes --> F{"Under an hour old?"}
    F -- no --> X
    F -- yes --> L{"Within rate limits?"}
    L -- no --> R
    L -- yes --> K["Show or forward"]
```

A link whose score falls below zero is closed. The phone that delivered the bad message is penalised, not the name written on it, because that name could be forged. Posting over the limit is different: it leaves two signatures for the same slot, which proves who cheated, and that key is banned for ten minutes.

| Mesh map | Group chat | Attack console |
|---|---|---|
| ![Map of phones by hop count](docs/img/mesh-map.png) | ![Group chat with delivery status](docs/img/chat-roll-call.png) | ![Buttons that attack the mesh and counters of what was blocked](docs/img/attack-console.png) |

## Try it on one PC

Windows, with JDK 17, the Android SDK and Rust installed:

```
Start-Mesh.cmd
```

This starts four nodes in a line, A-B-C-D. Open A at http://127.0.0.1:8181 and C at http://127.0.0.1:8183, send a message from A to C, and B relays it. Press Enter in the console to stop. The nodes talk over local TCP, so this shows the protocol and the UI, not Bluetooth range.

For many phones at once (Node 22, desktop node already built):

```
node scripts/sim-many.mjs 25 3
```

## Project layout

| Folder | What is in it |
|---|---|
| `core/` | Protocol, cryptography, routing and storage. Shared by every platform |
| `app/` | Android app: Bluetooth LE transport, background service, QR screen |
| `lan/`, `desktop/` | TCP transport and the desktop node |
| `uiserver/` | Shared web UI, browser guest client and guest server |
| `apple/` | Native iPhone prototype. Not yet built or run on a device |
| `scripts/` | Simulators, demo pages and acceptance tests |

## Build and test

```
./gradlew test                       # all JVM and Android unit tests, including the red-team suite
./gradlew :app:assembleRelease       # Android APK, R8-shrunk
./gradlew :core:bench                # forwarding benchmark, writes docs/NUMBERS.md
scripts/run-3-desktop.sh             # three desktop nodes A <-> B <-> C, UIs on 8081..8083
scripts/e2e.sh 8081 8082 8083        # acceptance checks against running nodes
scripts/deploy-all.sh                # install and launch on every adb device
```

## Docs

- `docs/THREATS.md`: threat model and honest limits.
- `docs/ARCHITECTURE_NEXT.md`: design and test plan for the planned work below.
- `docs/BACKLOG.md`: work that is left, in order.
- `docs/NUMBERS.md`: every measured figure, and where it was measured (simulator, emulator, real phone).
- `docs/DEMO.md`: demo script, fallback plan and booth setup.
- `docs/DEVPOST.md`: project write-up.
- `OFFLINEMESH_COMPLETE_GUIDE.md`: the full specification.

## Roadmap (not in the demo build)

Planned work. None of it is in the demo build, and none of it is claimed to work.

- **Real-phone measurements:** record the acceptance checks, Bluetooth range (including long-range mode where the phone has it) and proof-of-work timing from real phones in `docs/NUMBERS.md`.
- **Phase B, protocol upgrades (planned):** a sync fingerprint so in-sync neighbours skip the ID exchange; separate signing and encryption keys; forward secrecy through rotating signed encryption keys; per-link encryption between neighbours; Sender Keys so a group message is one ciphertext instead of one DM per member; a post-quantum hybrid (ML-KEM-768 + P-256) for DMs.
- **Phase C, platform work (planned):** identity keys in the Android hardware keystore (StrongBox where present); Wi-Fi Aware as a faster phone-to-phone link; store readiness (current targetSdk, F-Droid metadata, a licence).
- **iPhone as a full node (prototype, never run):** iPhones join as browser guests today and cannot relay. `apple/` has a Core Bluetooth prototype that still has to be built with Apple's SDK and tested on a phone.
- **`extras/` (code present, untested on hardware):** not in any Gradle build, never run on a device.
  - `extras/portal-box/`: captive-portal Wi-Fi for guests. ESP32 sketch (serves the web client, cannot host the mesh) and a Raspberry Pi setup script (hostapd + captive dnsmasq + desktop node as a service).
  - `extras/lora-bridge/`: a `Transport` over a Meshtastic radio's serial API that bridges signed public posts only. Its framing, chunking and filter have a self-test that runs without a radio (`extras/lora-bridge/run-selftest.sh`).

## Status

The simulator, desktop nodes and four Android emulators pass all eight acceptance checks. One run on two real phones plus a laptop passed six of seven checks; the seventh failed because the phone's battery saving stopped the app. Details in `docs/NUMBERS.md`. The team has since tested on four real phones; those results have not been written up there yet.

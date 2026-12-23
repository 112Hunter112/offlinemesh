# Backlog

Work that is left, in order. Take the first open item under Ready. Remove an item when it is done.

## Ready

Each of these can be proved with a test on a PC.

1. **Many-phone simulation stops at 80 of 100 phones.** `node scripts/sim-many.mjs 100 2` connects 80 phones on 5 hosts and also on 7 hosts, so the 16-link limit per host is not the only cause. Find the cause first. It may be in the script rather than the product.
2. **Simulate a relay leaving.** Extend `scripts/sim-many.mjs` with an option that stops a middle host and starts it again, then checks that waiting direct messages still arrive.
3. **Simulate group messages.** Send to a group in `scripts/sim-many.mjs` and check that every member receives each message once.
4. **Malformed frames.** Add tests that feed random and truncated bytes to the frame decoder and check that it rejects them without crashing or allocating more than `MAX_FRAME`.
5. **Web vector test depends on run order.** `WebVectorsTest` needs `meshcore.test.mjs` to run first. Make the failure say so plainly.

Then the planned protocol work, in this order. The design is in `docs/ARCHITECTURE_NEXT.md`. Everything stays off in `Features.kt` until the owner turns it on.

6. **Switches and capabilities** (section 1). Add `Features.kt` with every switch `false`. Read and write the capability bits in the `HELLO` nonce, in Kotlin and in `meshcore.js`, with shared vectors. Test old and new nodes together and a changed nonce.
7. **Measure sync offers** (section 2). Count in the simulator how often an offer repeats the previous one on a link, quiet and busy. Record it in `docs/NUMBERS.md` as a simulator figure. Stop here if repeats are rare.
8. **Short sync offers** (section 2). `SYNC_SAME` and `SYNC_RESEND`, with the same deliveries for the same seed, on and off.
9. **HKDF** (section 3). Kotlin and JavaScript, checked against the RFC 5869 vectors.
10. **Link encryption in core** (section 3). `LINK_KEY` and `SEALED`, with the attack tests listed there.
11. **Link encryption in the browser client** (section 3), checked by the interoperability test.
12. **Rotating keys, in memory** (section 4). Key ring, DM kind 6, new DM body, fallback, old-node tests. Leave stored history alone; it needs the owner.
13. **Measure group cost** (section 5). Transmissions for fan-out and for one flooded envelope by group size, in the simulator.
14. **Group chain keys** (section 5). Only for the group sizes where step 13 shows a gain.
15. **Link replacement rule** (section 8). Let a faster link to the same peer replace a slower one, tested with fake transports.

## Needs a phone or a Mac

- Run the four-phone test sheet in `docs/ARCHITECTURE_NEXT.md` on the current build, then again for each switch before it is turned on.
- Confirm the battery prompt keeps the app alive with the screen off. Battery saving caused the one failed check in the recorded phone run.
- Build `apple/` with Apple's SDK, fix the findings in `SWIFT_REVIEW.md`, and connect an iPhone to an Android phone over Bluetooth.
- Wi-Fi Aware transport: discovery, range, speed and battery.

## Needs the owner

These change stored formats, identity, dependencies or release setup.

- Turning on any switch in `Features.kt`.
- Encrypted message history on the phone, which forward secrecy needs before it covers restarts.
- A dependency for ML-KEM-768 in Kotlin and in JavaScript (post-quantum hybrid).
- Identity key in the Android keystore. A hardware key means a new ID for that phone.
- Licence, current `targetSdk` and store metadata.
- A review of the new cryptography by someone outside the team.

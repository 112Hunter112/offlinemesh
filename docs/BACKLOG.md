# Backlog

Work that is left, in order. Take the first open item under Ready. Remove an item when it is done.

## Ready

Each of these can be proved with a test on a PC.

1. **Many-phone simulation stops at 80 of 100 phones.** `node scripts/sim-many.mjs 100 2` connects 80 phones on 5 hosts and also on 7 hosts, so the 16-link limit per host is not the only cause. Find the cause first. It may be in the script rather than the product.
2. **Simulate a relay leaving.** Extend `scripts/sim-many.mjs` with an option that stops a middle host and starts it again, then checks that waiting direct messages still arrive.
3. **Simulate group messages.** Send to a group in `scripts/sim-many.mjs` and check that every member receives each message once.
4. **Malformed frames.** Add tests that feed random and truncated bytes to the frame decoder and check that it rejects them without crashing or allocating more than `MAX_FRAME`.
5. **Web vector test depends on run order.** `WebVectorsTest` needs `meshcore.test.mjs` to run first. Make the failure say so plainly.

## Needs a phone or a Mac

- Confirm the battery prompt keeps the app alive with the screen off. Battery saving caused the one failed check in the recorded phone run.
- Write up the four-phone test: phone models, distance per hop, pass or fail for each check, proof-of-work time.
- Build `apple/` with Apple's SDK, fix the findings in `SWIFT_REVIEW.md`, and connect an iPhone to an Android phone over Bluetooth.

## Needs the owner

These change the protocol, keys, dependencies or release setup.

- Sync fingerprint, so neighbours that already agree skip the ID exchange.
- Encryption on each link, separate signing and encryption keys, forward secrecy.
- One ciphertext per group message instead of one per member.
- Post-quantum hybrid for direct messages.
- Identity keys in the Android hardware keystore.
- Wi-Fi Aware links, licence and store metadata.

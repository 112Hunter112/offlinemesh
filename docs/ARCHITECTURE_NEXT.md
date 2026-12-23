# Architecture for the planned work

How the items under "Roadmap" in the README should be built. **Nothing on this page is built yet**, and nothing here has been reviewed by a cryptographer. `THREATS.md` describes what the current build does.

The wire format in section 6 of `OFFLINEMESH_COMPLETE_GUIDE.md` stays as it is for nodes that do not opt in. Each step that adds a frame or a message kind updates the guide in the same commit.

## Rules for every feature here

1. **Old and new nodes stay on one mesh.** A node without a feature keeps working next to one that has it.
2. **Off by default.** Each feature has a switch in `core/src/main/kotlin/mesh/core/Features.kt`, set to `false`. The owner turns it on after the phone tests at the end of this page.
3. **Core first.** The logic goes in `core` with tests in the virtual-time simulator, then in the browser client with shared vectors, then in the UI.
4. **No silent downgrade.** When a feature falls back to the current behaviour, the UI says which protection a message had.
5. **Measure before optimising.** The sync and group changes start with a measurement and stop there if the gain is not real.

## What the current protocol allows

These facts come from the code and decide most of the design.

| Fact | Where | Consequence |
|---|---|---|
| An unknown frame type costs the sender 20 of its 100 link points | `Codec`, `MeshNode.penalize` | Never send a new frame before the other side has said it understands it |
| `HELLO` is exactly a public key and a 16-byte nonce. `PRESENCE` is exactly a name | `Codec` | No spare field for a feature list in either |
| Each side signs the other side's nonce in `HELLO_AUTH` | `Crypto.helloVerify` | Bits placed in the nonce are covered by the peer's signature |
| Unknown envelope types are rejected by every old node, so they are not relayed | `Codec` | New end-to-end messages must travel as `DM` envelopes |
| An unknown DM kind is dropped by the recipient without an ACK or a penalty | `MeshNode.onDm` | A new DM kind is safe to send to an old node |
| A DM without an ACK is sent again and its route is marked as failed | `MeshNode.watchAck` | DM kinds that an old node will not ACK must skip this timer |
| An ACK counts only when it comes from the DM's `dst` | `MeshNode`, ACK check | A message for a whole group needs its own receipts |
| A DM body is at most 40,988 bytes, checked by every relay | `Codec` | Extra key material has to fit inside this limit |
| Envelopes older than one hour are rejected | `Guard.fresh` | A decryption key can be deleted one hour after its last use by senders |
| `messages.log` keeps envelopes and opens them again at start-up | `Store`, `MeshNode.accept` | Deleting old keys also needs a new way to store history |

## Order of work

```mermaid
flowchart TD
  F[Features.kt switches] --> C[1 Capabilities in HELLO]
  C --> S[2 Short sync offers]
  C --> L[3 Link encryption]
  F --> K[4 Rotating encryption keys]
  K --> H[History encrypted on the phone]
  K --> G[5 One ciphertext per group message]
  K --> Q[6 Post-quantum hybrid]
  K --> A[7 Hardware identity key]
  W[8 Wi-Fi Aware transport]
```

## 1. Capabilities

**Problem.** Two neighbours need to learn what the other supports without breaking old nodes.

**Design.** Use the last 6 bytes of the `HELLO` nonce: a 4-byte marker, then 16 capability bits. The first 10 bytes stay random.

- The layout and length of `HELLO` do not change. Old nodes see an ordinary nonce.
- The peer signs the whole nonce it received. If someone on the path changes the bits, `HELLO_AUTH` fails.
- A node uses a feature on a link only when both sides set its bit.
- An old node's random nonce matches the marker once in about 4 billion links.
- 80 random bits remain, enough to keep an old `HELLO_AUTH` from matching a new nonce.

| Bit | Meaning |
|---|---|
| 0 | Understands short sync offers |
| 1 | Understands link encryption |
| 2 to 15 | Reserved. Send 0, ignore on receipt |

These bits describe one link. Support for end-to-end features is learned from the recipient itself, in section 4.

**Tests.** Old with old, old with new, new with new. Changed bits fail the handshake. Reserved bits are ignored. The browser client reads and writes the same vectors.

## 2. Short sync offers

**Problem.** Every 15 seconds each link gets a list of up to 512 message IDs, about 4 KB, even when nothing changed.

Two neighbours hold different sets on purpose (age, hop limit and ownership differ), so comparing one hash of "everything I hold" would rarely match. The design compares a list with the *previous list on the same link* instead.

**Design.** Two frames, sent only when bit 0 is set on both sides.

| Frame | Body | Meaning |
|---|---|---|
| `SYNC_SAME` 0x18 | 16-byte hash | "My offer is the list you already have from me" |
| `SYNC_RESEND` 0x19 | empty | "I do not have that list, send it in full" |

- The hash is the first 16 bytes of SHA-256 over the IDs in the order sent.
- The receiver keeps the last full list per link, 4 KB at most, and handles `SYNC_SAME` exactly as if the full list had arrived again. Delivery behaviour is therefore unchanged.
- If the hash differs from the stored list, it asks for the full list, at most once per sync interval.

**Measure first.** Count in the simulator how often an offer equals the previous one, for a quiet and a busy mesh. If a busy mesh rarely repeats a list, add a frame with only the added and removed IDs, or drop the idea.

**Tests.** Same deliveries with the switch on and off for the same random seed. A lost list leads to one resend. A peer that sends wrong hashes gains nothing.

## 3. Link encryption

**Problem.** DM text is encrypted end to end, but anyone listening to a link can read who writes to whom, public posts and sync lists.

**Design.** After `HELLO_AUTH`, when both sides set bit 1:

1. Each side makes a one-time P-256 key pair and sends `LINK_KEY` (0x1A): the public key and an identity signature over `"offlinemesh-link-v1"`, both nonces, both node IDs and the public key.
2. Both compute the shared secret and derive two keys with HKDF-SHA-256, one per direction. The salt is both nonces in node ID order.
3. Every later frame travels inside `SEALED` (0x1B), encrypted with AES-256-GCM. The nonce is a 64-bit frame counter, which both sides count themselves because links deliver in order.
4. Private keys are deleted right after step 2.
5. Presence, sync and messages wait until the keys are ready. Today they are sent as soon as `HELLO_AUTH` is accepted.

Once both sides have announced bit 1, a plain frame after the handshake closes the link. That stops a downgrade.

**What it gives.** A listener sees only frame sizes and timing. It also closes the relayed-handshake gap in `THREATS.md` ("Built this way on purpose", item 3): the person in the middle cannot derive the keys.

**What it does not give.** Relays still see source and destination of what they carry. `HELLO` still shows both public keys to a listener.

**Tests.** Both directions, wrong key, changed byte, repeated frame, reordered frame, plain frame after the switch, largest allowed frame. The browser client connects with and without it. HKDF is written on top of the HMAC and SHA-256 already present on both sides, so it needs no dependency, and is checked against the RFC 5869 vectors.

## 4. Rotating encryption keys and forward secrecy

**Problem.** One key pair signs and encrypts. Whoever gets it can read every recorded DM to and from that phone.

**Design.** The identity key stays, so node IDs and verified contacts do not change, and it only signs. Encryption moves to keys that are replaced and deleted.

- Each node makes a new P-256 encryption key every 24 hours.
- It sends the public part to a contact as **DM kind 6**: `u32 keyId | u32 epoch | 65-byte key`. The envelope signature proves who made it. Old relays carry it, old recipients ignore it. This DM skips the ACK timer.
- Receiving kind 6 tells a node that the contact supports the new format.
- The private key is deleted one hour after it is replaced, plus the allowed clock difference. The one-hour limit on envelopes makes a longer wait pointless.

**New DM body**, sent only to a contact whose current key is known:

```
u8 2 | u32 keyId | 65-byte one-time public key | 12-byte IV | ciphertext and tag
key = HKDF(ECDH(one-time key, contact's key), info = "offlinemesh-dm-v2" | srcId | dstId | keyId)
```

A receiver tries this format when the first byte is 2 and it holds that `keyId`, otherwise the current format. A random IV that looks like the new format fails decryption and is then tried as the current format.

The format adds 70 bytes. The largest photo bucket drops from 40,960 to 36,864 bytes so that old relays still accept it.

**First message.** With no key for a contact, the node sends the current format together with its own kind 6. The reply can then use the new format.

**Fallback.** If the contact's key is out of date, the node uses the current format and the message shows "no forward secrecy". Losing an emergency message is worse than sending it with today's protection. A strict setting can hold it back instead.

**History.** After a key is deleted, `messages.log` cannot be opened at start-up. Received text has to be encrypted again under a local storage key. This changes a stored format, so the owner approves it first. Forward secrecy then covers recorded radio traffic. It does not cover messages still kept on a seized phone, which needs panic wipe or disappearing messages.

**Tests.** Rotation at the boundary, a message in flight during rotation, clock difference, deleted key cannot open an old DM, old node on either end or in the middle, restart, panic wipe removes all keys.

## 5. One ciphertext per group message

**Problem.** A message to a group of 16 is 15 separate DMs, each with its own proof of work.

**Design.** Each sender has a chain key per group and gives it to the members in **DM kind 7**, protected as in section 4.

- Every message uses the next key: `messageKey = HMAC(chain, 1)`, `chain = HMAC(chain, 2)`. Used keys are deleted. A receiver skips at most 256 missing messages.
- The message is one `DM` envelope addressed to an 8-byte group tag derived from the chain. Old relays carry it as a DM to someone they do not know. The tag changes with the chain, so relays cannot follow a group for long.
- Members keep relaying the envelope after opening it, because other members still need it.
- Removing a member makes every sender start a new chain and send it to the remaining members.
- The normal ACK does not apply. Members send one small receipt DM for several messages.
- When any member lacks support, the group uses today's fan-out.

**Measure first.** One flooded envelope can cost more transmissions than a few DMs on known routes. Find the group size where it wins, in the simulator, and use fan-out below it.

**Tests.** Every member gets each message once. A removed member cannot read later messages. Lost and reordered messages. Mixed old and new members. A member without the chain gets it after an invite.

## 6. Post-quantum hybrid

**Problem.** Someone can record DMs today and decrypt them if quantum computers break P-256 later.

**Design.** Extend section 4: kind 6 also carries an ML-KEM-768 public key (1,184 bytes) and the DM body also carries its ciphertext (1,088 bytes). The message key is derived from both secrets and from both public values, so breaking one of the two is not enough.

- The largest photo bucket stays at 36,864 bytes, which leaves room for the extra data.
- A short text grows by about 1.1 KB. Time on Bluetooth needs measuring on phones.
- Signatures stay ECDSA. This protects content against later decryption, not identity against a future forger.

**Needs the owner.** Java 17 and Android 10 have no ML-KEM, and neither does the bundled `noble.js`. Both sides need a new dependency.

**Tests.** NIST test vectors, Kotlin with JavaScript, a wrong value in either half fails.

## 7. Identity key in the Android keystore

**Problem.** `identity.bin` can be copied from a rooted phone.

**Design.** `Identity` becomes an interface with a public key and `sign(bytes)`. The file version stays for desktop and tests. The Android version creates the key inside the keystore, in StrongBox where present.

- This needs section 4 first. The app supports Android 10, and the keystore can do key agreement only from Android 12.
- A key that cannot leave the hardware cannot open DMs in the current format on Android 10 and 11. Those phones need contacts with the new format, or keep the file key.
- An existing phone keeps its ID by keeping its file key. A hardware key means a new ID, and contacts must verify it again. The app has to ask first.

**Tests.** The interface and the file version on a PC. Everything else on phones: signing time per message and per handshake, reboot, app update, panic wipe.

## 8. Wi-Fi Aware

**Problem.** Bluetooth is slow for photos and short in range.

**Design.** A new `Transport` in `app`, next to Bluetooth and LAN. It finds neighbours with a random tag per start, opens a data path and then uses the same length-prefixed framing as LAN. The wire format does not change.

- Only phones that report the Wi-Fi Aware feature use it. Bluetooth stays on.
- Today core keeps the first link to a peer and refuses a second one (`MeshNode.onHelloAuth`). A phone already linked over Bluetooth would never move to Wi-Fi. Core needs a small rule that lets a faster link replace a slower one, and Bluetooth reconnects when the fast link drops.

**Tests.** Link choice and fallback with fake transports on a PC. Discovery, range, speed and battery need two phones that support it.

## Proof on a PC and proof on phones

| Work | Provable on a PC | Needs phones or a Mac |
|---|---|---|
| Capabilities | All of it | One old and one new app on real Bluetooth |
| Short sync offers | Correctness, bytes saved | Battery effect |
| Link encryption | Correctness, attacks, browser client | Connect time and speed over Bluetooth |
| Rotating keys | Correctness, old and new nodes, restart | A phone asleep across a rotation |
| Group ciphertext | Correctness, transmissions | Group of four on phones |
| Post-quantum | Vectors, sizes | Send time over Bluetooth |
| Hardware key | Interface only | All behaviour |
| Wi-Fi Aware | Link choice only | All behaviour |
| iPhone node | Browser guest, frame adapter | Native build and Bluetooth |

### Four-phone test sheet

Run this before turning any switch on, with the switch off and then on. Write the results in `NUMBERS.md`, including failures.

1. Phone models, Android versions, app commit and which switches are on.
2. Chain A, B, C, D with only neighbours in range. Record the distance of each hop.
3. 50 DMs from A to D: number delivered, median and slowest time.
4. Screen off for 30 minutes on B and C, then 20 more DMs.
5. Turn B off during a send and record the time until delivery resumes.
6. One photo and one group message to all four.
7. One phone on the previous app version in the middle of the chain.
8. Battery level before and after one hour.

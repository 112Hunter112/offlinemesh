// Many-phone simulation. From the repo root (Node 22, java on PATH, desktop already built by Start-Mesh.cmd or gradlew :desktop:installDist):
//   node scripts/sim-many.mjs [phones=5] [messagesPerPhone=3]
// Starts throwaway desktop hosts (3, or one per 15 phones) in a chain on free ports with temp data dirs (never the live simulator on 8181-8184),
// joins N browser-leaf phones (meshnode.js, in-memory storage) round-robin across the hosts, waits until every phone knows every
// other, then each phone sends direct messages to random other phones. Reports delivered / total and latency. Cleans up on exit.
// Leaf phones cannot relay: multi-hop routing happens between the hosts. This tests protocol and load, not Bluetooth.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWebNode } from "../uiserver/src/main/resources/web/meshnode.js";

const N = Math.max(2, Math.min(200, +process.argv[2] || 5));
const PER = Math.max(1, Math.min(20, +process.argv[3] || 3));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = path.join(root, "desktop/build/install/desktop/lib");
if (!existsSync(lib)) {
  console.error("desktop is not built: run gradlew :desktop:installDist first");
  process.exit(2);
}
const tmp = mkdtempSync(path.join(tmpdir(), "sim-many-"));
const procs = [],
  phones = [];

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer()
      .once("error", rej)
      .listen(0, "127.0.0.1", () => {
        const p = s.address().port;
        s.close(() => res(p));
      });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* not up yet */
    }
    if (Date.now() > end) throw new Error("timed out: " + what);
    await sleep(250);
  }
}
function host(name, args) {
  const out = [];
  const java = process.env.JAVA_HOME
    ? path.join(
        process.env.JAVA_HOME,
        "bin",
        process.platform === "win32" ? "java.exe" : "java",
      )
    : "java";
  const p = spawn(
    java,
    [
      "-Xmx160m",
      "-cp",
      path.join(lib, "*"),
      "mesh.desktop.MainKt",
      "--data",
      path.join(tmp, name),
      "--no-discovery",
      ...args.map(String),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  p.stdout.on("data", (d) => out.push(String(d)));
  p.stderr.on("data", (d) => out.push(String(d)));
  procs.push(p);
  return { out: () => out.join("") };
}
const snap = async (ui) =>
  (await fetch(`http://127.0.0.1:${ui}/api/snapshot`)).json();
function cleanup() {
  for (const ph of phones)
    try {
      ph.node.stop();
    } catch {
      /* stopped */
    }
  for (const p of procs)
    try {
      p.kill();
    } catch {
      /* gone */
    }
}
process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});

let failed = false;
try {
  const ports = [];
  // A host accepts at most 16 guest links (WebTransport maxLinks) and 24 connections per IP (GuestServer MAX_CONNS_PER_IP),
  // and every phone here is 127.0.0.1, so keep at most 15 phones on each host.
  const H = Math.max(3, Math.ceil(N / 15));
  for (let i = 0; i < H; i++)
    ports.push({
      ui: await freePort(),
      lan: await freePort(),
      guest: await freePort(),
    });
  const hosts = ports.map((p, i) =>
    host("H" + (i + 1), [
      "--ui-port",
      p.ui,
      "--listen",
      p.lan,
      "--guest-port",
      p.guest,
      ...(i ? ["--peer", `127.0.0.1:${ports[i - 1].lan}`] : []),
    ]),
  );
  const pins = [];
  for (const [i, h] of hosts.entries())
    pins.push(
      await until(
        `H${i + 1} guest PIN`,
        () => h.out().match(/mesh\?pin=(\w+)/)?.[1],
      ),
    );
  const ids = [];
  for (const p of ports)
    ids.push((await until("host up", () => snap(p.ui))).self.id);
  await until("hosts chained", async () =>
    (await snap(ports[0].ui)).contacts.some((c) => c.id === ids[H - 1]),
  );
  console.log(`hosts up: ${H} chained (temp data ${tmp})`);

  for (let i = 0; i < N; i++) {
    const h = i % H;
    const events = [];
    const node = createWebNode({
      url: `ws://127.0.0.1:${ports[h].guest}/mesh?pin=${pins[h]}`,
      storage: new Map(),
    });
    node.onEvent((e) => events.push(e));
    phones.push({ i, host: h, node, events });
    if (i % 10 === 9) await sleep(200);
  }
  await until(
    `all ${N} phones connected`,
    () => phones.every((p) => p.node.connected),
    180_000,
  ).catch((e) => {
    const up = phones.filter((p) => p.node.connected).length;
    const perHost = Array.from(
      { length: H },
      (_, k) => phones.filter((p) => p.host === k && p.node.connected).length,
    );
    throw new Error(
      `${e.message}: ${up}/${N} connected, per host [${perHost}]`,
    );
  });
  console.log(`${N} phones connected across ${H} hosts`);
  const t0 = Date.now();
  await until(
    "every phone sees every other",
    () =>
      phones.every((p) =>
        phones.every(
          (q) =>
            q === p ||
            p.node.snapshot().contacts.some((c) => c.id === q.node.id),
        ),
      ),
    120_000,
  ).catch((e) => console.log("warning: " + e.message + " (sending anyway)"));
  console.log(
    `discovery settled in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );

  const sent = [];
  for (const p of phones) {
    for (let k = 0; k < PER; k++) {
      let q;
      do {
        q = phones[Math.floor(Math.random() * N)];
      } while (q === p);
      const text = `sim ${p.i}->${q.i} #${k}`;
      const at = Date.now();
      p.node.cmd({ t: "dm", to: q.node.id, text });
      sent.push({ p, q, text, at });
      await sleep(30);
    }
  }
  console.log(`sent ${sent.length} direct messages, waiting for delivery...`);
  const delivered = () =>
    sent.filter((m) =>
      m.p.node
        .snapshot()
        .dms[m.q.node.id]?.some(
          (x) => x.text === m.text && x.status === "DELIVERED",
        ),
    );
  await until(
    "all delivered",
    () => delivered().length === sent.length,
    90_000,
  ).catch(() => {});
  const ok = delivered();
  const lat = [];
  for (const m of ok) {
    const ev = m.p.events.find(
      (e) =>
        e.t === "status" &&
        e.status === "DELIVERED" &&
        m.p.node
          .snapshot()
          .dms[m.q.node.id]?.some((x) => x.id === e.id && x.text === m.text),
    );
    if (ev) lat.push((ev.at ?? Date.now()) - m.at);
  }
  const sameHost = sent.filter((m) => m.p.host === m.q.host).length;
  console.log(
    `delivered ${ok.length}/${sent.length}  (${sameHost} same host, ${sent.length - sameHost} across hosts)`,
  );
  for (const m of sent.filter((x) => !ok.includes(x)).slice(0, 10))
    console.log(
      `  NOT delivered: ${m.text} (host ${m.p.host + 1} -> ${m.q.host + 1})`,
    );
  failed = ok.length !== sent.length;
} catch (e) {
  failed = true;
  console.log("FAIL: " + e.message);
} finally {
  cleanup();
  await sleep(500);
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* java may still hold files on Windows */
  }
}
console.log(failed ? "RESULT: some messages missing" : "RESULT: all delivered");
process.exit(failed ? 1 : 0);

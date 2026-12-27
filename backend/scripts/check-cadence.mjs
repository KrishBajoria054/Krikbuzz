import assert from "node:assert/strict";
import WebSocket from "ws";
import { localUrl, multiConfig } from "./multi-config.mjs";

// One observer, constant memory. Run on a clock-synchronized host so stored
// timestamps and receipt times can be compared. No writes or admin calls.
const seconds = Number(process.argv[2] ?? 120);
assert.ok(Number.isSafeInteger(seconds) && seconds >= 10 && seconds <= 604800,
  "Supply the observation time in seconds (10 to 604800)");
const origin = process.argv[3] ?? localUrl(multiConfig().proxyPort);
const response = await fetch(new URL("/api/matches", origin), { signal: AbortSignal.timeout(5000) });
assert.ok(response.ok, "Matches unavailable");
const demo = (await response.json()).find(m => m.id === "demo");
assert.ok(demo, "Missing demo match");
const url = new URL("/ws", origin);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
url.search = new URLSearchParams({ matchId: demo.id, since: demo.lastSeq });
const socket = new WebSocket(url, { handshakeTimeout: 5000 });
let cursor = demo.lastSeq;
let previous;
let started;
let watchdog;
let violations = 0;
let savedMaxMs = 0, arrivalMaxMs = 0, latencyMaxMs = 0;
const done = Promise.withResolvers();

function report() {
  console.log({ seconds: Math.round((performance.now() - started) / 1000),
    balls: cursor - demo.lastSeq, lastSeq: cursor, savedMaxMs, arrivalMaxMs, latencyMaxMs, violations });
}

function arm() {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => done.reject(new Error("No delivery for six seconds after " + cursor)), 6000);
}

socket.on("error", done.reject);
socket.on("close", code => done.reject(new Error("Unexpected socket close " + code)));
socket.on("open", () => {
  started = performance.now();
  arm();
});
socket.on("message", raw => {
  try {
    const received = Date.now();
    const ball = JSON.parse(raw.toString());
    if (ball.type !== "ball") return;
    assert.equal(ball.matchId, "demo");
    assert.equal(ball.seq, cursor + 1, "Duplicate or missing delivery");
    cursor = ball.seq;
    const saved = Date.parse(ball.createdAt);
    assert.ok(Number.isFinite(saved));
    const latency = received - saved;
    const savedGap = previous ? saved - previous.saved : 0;
    const arrivalGap = previous ? received - previous.received : 0;
    previous = { saved, received };
    savedMaxMs = Math.max(savedMaxMs, savedGap);
    arrivalMaxMs = Math.max(arrivalMaxMs, arrivalGap);
    latencyMaxMs = Math.max(latencyMaxMs, latency);
    if (savedGap > 3000 || arrivalGap > 3000 || savedGap < 0 || arrivalGap < 0 ||
        latency < 0 || latency >= 1000) {
      violations++;
      console.error("Timing violation", { seq: cursor, savedGap, arrivalGap, latency });
    }
    arm();
    if (performance.now() - started >= seconds * 1000) done.resolve();
  } catch (error) {
    done.reject(error);
  }
});
const progress = setInterval(report, 60000);
try {
  await done.promise;
  report();
  assert.equal(violations, 0, "Cadence or latency limit exceeded");
} finally {
  clearInterval(progress);
  clearTimeout(watchdog);
  socket.terminate();
}

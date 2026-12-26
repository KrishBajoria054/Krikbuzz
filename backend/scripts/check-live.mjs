import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";

const base = new URL(process.argv[2] ?? "http://localhost:3000");
const controller = AbortSignal.timeout(45_000);
async function head() {
  const response = await fetch(new URL("/api/matches", base), { signal: controller });
  assert.equal(response.status, 200);
  return (await response.json()).find(m => m.id === "demo").lastSeq;
}

const clients = [];
const created = new Map();
let failure;
function connect(since) {
  const url = new URL("/ws", base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams({ matchId: "demo", since });
  const ws = new WebSocket(url);
  const fan = { ws, cursor: since, arrivals: new Map(), closing: false };
  clients.push(fan);
  ws.on("error", error => { failure ??= error; });
  ws.on("close", code => {
    if (!fan.closing) failure ??= Error("Unexpected disconnect " + code);
  });
  ws.on("message", data => {
    const now = Date.now();
    try {
      const ball = JSON.parse(data.toString());
      if (ball.type !== "ball") return;
      assert.equal(ball.matchId, "demo");
      assert.equal(ball.seq, fan.cursor + 1);
      fan.cursor = ball.seq;
      const timestamp = Date.parse(ball.createdAt);
      created.set(ball.seq, timestamp);
      fan.arrivals.set(ball.seq, now - timestamp);
    } catch (error) {
      failure ??= error;
    }
  });
  return fan;
}

async function until(fans, target) {
  while (fans.some(f => f.cursor < target)) {
    if (failure) throw failure;
    controller.throwIfAborted();
    await wait(10);
  }
  if (failure) throw failure;
}

try {
  const since = await head();
  const fans = Array.from({ length: 50 }, () => connect(since));
  await Promise.all(fans.map(({ ws }) => once(ws, "open", { signal: controller })));
  const start = await head();
  const end = start + 5;
  await until(fans, end);
  const timings = [];
  for (let seq = start + 1; seq <= end; seq++) {
    if (seq > start + 1) {
      const gap = created.get(seq) - created.get(seq - 1);
      console.log(`Delivery gap: ${gap} ms`);
      assert.ok(gap <= 3000, "Demo exceeded the 3-second delivery limit");
    }
    const delays = fans.map(fan => fan.arrivals.get(seq));
    assert.ok(delays.every(ms => Number.isFinite(ms) && ms >= 0), "Check clock sync");
    timings.push(...delays);
    console.log(`seq ${seq}: ${delays.length}/50 received, worst ${Math.max(...delays)} ms`);
  }
  timings.sort((a,b) => a-b);
  console.log(`${timings.length} live messages, p95 ${timings[Math.ceil(timings.length*0.95)-1]} ms`);
  assert.ok(timings.at(-1) < 1000, "Delivery took at least one second");
  const offline = fans.pop();
  offline.closing = true;
  offline.ws.terminate();
  const last = offline.cursor;
  await until(fans, last + 2);
  const back = connect(last);
  await until([...fans, back], last + 3);
  assert.deepEqual([...back.arrivals.keys()].slice(0,3), [last + 1, last + 2, last + 3]);
  console.log(`Reconnected after ${last}: both missed deliveries and the next live one arrived in order`);
} finally {
  for (const fan of clients) {
    fan.closing = true;
    fan.ws.terminate();
  }
}

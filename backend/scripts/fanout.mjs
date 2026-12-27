import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";

// Commentary may be finalized between the original broadcast and replay.
function scoringFields({ commentary, commentarySource, inningsSummary, ...delivery }) {
  return delivery;
}

export async function verifyFanout(urls, { matchId = "demo", onReady, checkProxy = false } = {}) {
  const origins = urls.map(url => new URL(url).origin);
  assert.ok(origins.length === 1 || origins.length === 2, "Supply one or two API URLs");
  assert.equal(new Set(origins).size, origins.length, "Use distinct API origins");
  const signal = AbortSignal.timeout(45_000);
  const clients = [];
  let failure;

  async function head() {
    const response = await fetch(new URL("/api/matches", origins[0]), { signal });
    assert.equal(response.status, 200);
    const match = (await response.json()).find(m => m.id === matchId);
    assert.ok(match, "Missing match " + matchId);
    return match.lastSeq;
  }

  function connect(origin, since) {
    const url = new URL("/ws", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams({ matchId, since });
    const ws = new WebSocket(url);
    const fan = { origin, ws, cursor: since, balls: new Map(), closing: false };
    ws.once("upgrade", response => { fan.api = response.headers["x-krikbuzz-api"]; });
    clients.push(fan);
    ws.on("error", error => { failure ??= error; });
    ws.on("close", code => {
      if (!fan.closing) failure ??= Error(origin + " disconnected: " + code);
    });
    ws.on("message", data => {
      const now = Date.now();
      try {
        const ball = JSON.parse(data.toString());
        if (ball.type !== "ball") return;
        assert.equal(ball.matchId, matchId);
        assert.equal(ball.seq, fan.cursor + 1, origin + " sent a duplicate or gap");
        fan.cursor = ball.seq;
        fan.balls.set(ball.seq, { ball, delay: now - Date.parse(ball.createdAt) });
      } catch (error) {
        failure ??= error;
      }
    });
    return fan;
  }

  async function until(fans, target) {
    while (fans.some(fan => fan.cursor < target)) {
      if (failure) throw failure;
      signal.throwIfAborted();
      await wait(10);
    }
    if (failure) throw failure;
  }

  try {
    const since = await head();
    const fans = Array.from({ length: 50 }, (_, i) => connect(origins[i % origins.length], since));
    await Promise.all(fans.map(({ ws }) => once(ws, "open", { signal })));
    if (checkProxy) {
      const split = Object.groupBy(fans, fan => fan.api);
      assert.deepEqual(Object.keys(split).sort(), ["A", "B"], "Expected both API instances via Nginx");
      console.log("WebSocket connections by API", Object.fromEntries(
        Object.entries(split).map(([api, group]) => [api, group.length])));
    }
    const start = await head();
    await until(fans, start);
    // The isolated integration test starts its worker only after all fans join.
    await onReady?.();
    const end = start + 5;
    await until(fans, end);

    const reference = fans[0].balls;
    const gaps = [];
    function verifyLive(seq, connected) {
      const expected = reference.get(seq).ball;
      if (seq > start + 1) {
        const gap = Date.parse(expected.createdAt) - Date.parse(reference.get(seq - 1).ball.createdAt);
        assert.ok(gap >= 0 && gap <= 3000, "Invalid delivery gap: " + gap + " ms");
        gaps.push(gap);
      }
      for (const fan of connected) {
        const { ball, delay } = fan.balls.get(seq);
        assert.deepEqual(ball, expected, fan.origin + " disagrees on delivery " + seq);
        assert.ok(delay >= 0 && delay < 1000, fan.origin + " delivery " + seq + " took " + delay + " ms");
      }
    }

    for (let seq = start + 1; seq <= end; seq++) verifyLive(seq, fans);
    const timings = [];
    for (const origin of origins) {
      const group = fans.filter(fan => fan.origin === origin);
      const latencies = group.flatMap(fan => Array.from({ length: 5 }, (_, i) =>
        fan.balls.get(start + i + 1).delay));
      timings.push(...latencies);
      console.log(origin, group.length, "fans,", latencies.length, "messages, worst", Math.max(...latencies), "ms");
    }
    timings.sort((a, b) => a - b);
    console.log("Sequences", start + 1, "through", end, "matched on all 50 sockets. p95",
      timings[Math.ceil(timings.length * 0.95) - 1], "ms");

    const offline = fans.pop();
    offline.closing = true;
    offline.ws.terminate();
    const last = offline.cursor;
    await until(fans, last + 2);
    const back = connect(origins[0], last);
    await until([back], last + 2);
    assert.equal(fans[0].cursor, last + 2, "Replay did not finish before the next live delivery");
    assert.deepEqual([...back.balls.keys()], [last + 1, last + 2]);
    for (const seq of [last + 1, last + 2]) {
      assert.deepEqual(scoringFields(back.balls.get(seq).ball), scoringFields(reference.get(seq).ball));
      verifyLive(seq, fans);
    }
    fans.push(back);
    await until(fans, last + 3);
    verifyLive(last + 3, fans);
    // Compare the live stream with each API's ordered PostgreSQL history.
    const path = "/api/matches/" + encodeURIComponent(matchId) + "/balls?since=" + start;
    const expected = Array.from({ length: last + 3 - start }, (_, i) =>
      scoringFields(reference.get(start + i + 1).ball));
    for (const origin of origins) {
      const response = await fetch(new URL(path, origin), { signal });
      assert.equal(response.status, 200);
      const { balls } = await response.json();
      assert.deepEqual(balls.slice(0, expected.length).map(scoringFields), expected, origin + " history differs");
    }
    if (failure) throw failure;
    console.log("Reconnect", offline.origin, "→", back.origin, "replayed", last + 1, "and", last + 2,
      "before live", last + 3, "· max delivery gap", Math.max(...gaps), "ms");
  } finally {
    for (const fan of clients) {
      fan.closing = true;
      fan.ws.terminate();
    }
  }
}

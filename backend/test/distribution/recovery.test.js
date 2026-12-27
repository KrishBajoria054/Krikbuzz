import assert from "node:assert/strict";
import { after, test } from "node:test";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { getDatabase } from "../../dist/db.js";
import { annotate } from "../../dist/ai/worker.js";
import { createRedisConnections } from "../../dist/redis/client.js";
import { randomUUID } from "node:crypto";
import { saveApproved } from "../../dist/chat/store.js";
import { advance, testMatch } from "../db/match-fixture.js";
import { signup } from "../db/fan-fixture.js";
import { predict } from "../db/prediction-fixture.js";
import { apiAt, startApi } from "../api.js";
import { connect, processes, until } from "../processes.js";

after(() => getDatabase().$disconnect());

// Cut only this test API's connections. Never stop Redis or touch the demo.
async function link(t) {
  const url = new URL(process.env.REDIS_URL || "redis://127.0.0.1:6380");
  const port = Number(url.port || 6379);
  const host = url.hostname;
  const sockets = new Set();
  let enabled = false;
  const proxy = createServer(client => {
    if (!enabled) return client.destroy();
    const upstream = createConnection(port, host);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  }).listen(0, "127.0.0.1");
  await once(proxy, "listening");
  url.hostname = "127.0.0.1";
  url.port = String(proxy.address().port);
  function disconnect() {
    enabled = false;
    for (const socket of sockets) socket.destroy();
  }
  t.after(() => { disconnect(); proxy.close(); });
  return { url: url.href, disconnect, restore() { enabled = true; } };
}

test("readiness follows Redis, open fans recover the final ball and secondary views without another event",
  { timeout: 25000 }, async t => {
    const id = await testMatch(t);
    const local = await startApi(t);
    const { token, user } = await signup(t, local);
    const prediction = await predict(local, id, token, { innings: 1, over: 1, bucket: "0-5" });
    assert.equal(prediction.status, 201);
    for (let i = 0; i < 5; i++) await advance(id, "admin", () => 0);
    const redis = await link(t);
    const { launch, base } = await processes(t, id, { REDIS_URL: redis.url, SIMULATOR: "off" });
    await launch("server", "listening on port");
    const api = apiAt(base);
    async function readiness(expected) {
      const deadline = Date.now() + 7000;
      while (true) {
        const res = await api("/ready");
        const body = await res.json();
        if (res.status === expected || Date.now() >= deadline) {
          assert.equal(res.status, expected);
          assert.deepEqual(body, { status: expected === 200 ? "ready" : "unavailable" });
          return;
        }
        await wait(50);
      }
    }
    await readiness(503);
    assert.deepEqual(await (await api("/health")).json(), { status: "ok" });
    redis.restore();
    await readiness(200);
    const fans = await Promise.all([connect(t, base, id, 4), connect(t, base, id, 5)]);
    await until(() => fans[0].frames.some(f => f.seq === 5), "initial replay");
    redis.disconnect();
    await readiness(503);
    const status = await (await api("/live-status")).json();
    assert.equal(status.redis, "unavailable");
    assert.equal(status.worker, "unknown");
    assert.equal(status.feed, "manual");
    assert.equal((await api("/health")).status, 200);

    const closing = await advance(id, "admin", () => 0);
    const both = check => fans.every(fan => fan.frames.some(check));
    await until(() => both(f => f.type === "ball" && f.seq === 6), "final ball during outage");
    const latency = Date.now() - closing.createdAt.getTime();
    assert.ok(latency >= 0 && latency < 1000, "Recovery took " + latency + " ms");
    console.log("Recovered final delivery on both sockets after", latency, "ms");
    await until(() => both(f => f.type === "sync" && f.board.leaderboard[0]?.points === 10),
      "settlement while disconnected");
    await annotate(closing, async () => null);
    const chat = await saveApproved(id, user.id, "Good over");
    redis.restore();
    await readiness(200);
    await until(() => both(f => f.type === "sync" && f.messages[0]?.id === chat.message.id &&
      f.updates.some(u => u.ballSeq === 6) && f.summaries[0]?.ballSeq === 6), "post-reconnect refresh");
    // Confirm the original chat subscription itself was restored, independently
    // of the private readiness probe and PostgreSQL recovery.
    const publisher = createRedisConnections(process.env.REDIS_URL || "redis://127.0.0.1:6380");
    t.after(publisher.close);
    await publisher.connect();
    const next = await saveApproved(id, user.id, "Well played");
    await publisher.publisher.publish("krikbuzz:test:" + id + ":chat:v1",
      JSON.stringify({ origin: randomUUID(), event: { type: "chat", ...next.message } }));
    await until(() => both(f => f.type === "chat" && f.id === next.message.id), "restored Pub/Sub");
    for (const [i, fan] of fans.entries()) {
      assert.equal(fan.socket.readyState, WebSocket.OPEN);
      assert.deepEqual(fan.frames.filter(f => f.type === "ball").map(f => f.seq), i ? [6] : [5, 6]);
      assert.ok(fan.frames.findIndex(f => f.seq === 6) < fan.frames.findIndex(f => f.type === "sync" && f.through === 6));
    }
  });

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "node:net";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { localUrl } from "../../scripts/multi-config.mjs";
import { testMatch } from "../db/match-fixture.js";
import { connect, until } from "../processes.js";

const db = getDatabase();
after(() => db.$disconnect());

async function reserve(t) {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const release = () => server.listening && new Promise(resolve => server.close(resolve));
  t.after(release);
  return { port, release };
}

function launch(t, id, ports, dev = false) {
  const child = spawn(process.execPath, ["scripts/multi.mjs", ...(dev ? ["--dev"] : [])], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env, MATCH_AI: "off", SIMULATOR: "on", SIMULATOR_MATCH_ID: id,
      REDIS_PREFIX: "krikbuzz:test:" + id, API_A_PORT: String(ports[0]),
      API_B_PORT: String(ports[1]), WEB_PORT: String(ports[2] ?? 5173),
      PROXY_PORT: String(ports[3] ?? 3000),
    },
  });
  const done = once(child, "exit");
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", data => { output += data; });
  }
  const stop = () => {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
    return done;
  };
  t.after(stop);
  const pids = label => [...output.matchAll(new RegExp(label + " ready (\\d+)", "g"))].map(m => Number(m[1]));
  return { done, stop, pids, logs: () => output };
}

test("the multi-server launcher refuses duplicate or occupied ports without starting a worker",
  { timeout: 15000 }, async t => {
    const id = await testMatch(t);
    const busy = await reserve(t);
    const free = await reserve(t);
    const second = await reserve(t);
    await Promise.all([free.release(), second.release()]);
    for (const [ports, error] of [
      [[free.port, free.port], /distinct port/],
      [[free.port, busy.port], /EADDRINUSE/],
      [[free.port, second.port, undefined, busy.port], /bind\(\).*failed/],
    ]) {
      const app = launch(t, id, ports);
      assert.equal((await app.done)[0], 1, app.logs());
      assert.match(app.logs(), error);
      assert.deepEqual(app.pids("Worker"), []);
      assert.equal((await db.match.findUniqueOrThrow({ where: { id } })).lastSeq, 0);
    }
  });

test("a session created through one compiled API works on the other through Nginx",
  { timeout: 25000 }, async t => {
    const id = await testMatch(t, 20);
    const reserved = await Promise.all([reserve(t), reserve(t), reserve(t)]);
    const [a, b, proxy] = reserved.map(r => r.port);
    await Promise.all(reserved.map(r => r.release()));
    const app = launch(t, id, [a, b, undefined, proxy]);
    await until(() => app.logs().includes("multi-server ready") || app.logs().includes("startup failed"),
      "compiled launcher", 18000);
    assert.match(app.logs(), /multi-server ready/, app.logs());
    const email = randomUUID() + "@example.invalid";
    t.after(() => db.user.deleteMany({ where: { email } }));
    const url = localUrl(proxy) + "/api/auth/";
    const signup = await fetch(url + "signup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: randomUUID(), name: "Proxy test" }),
    });
    assert.equal(signup.status, 201);
    const { token, user } = await signup.json();
    const me = await fetch(url + "me", { headers: { Authorization: "Bearer " + token } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.id, user.id);
    assert.deepEqual([signup, me].map(r => r.headers.get("x-krikbuzz-api")).sort(), ["A", "B"]);
    await app.stop();
  });

test("Nginx balances HTTP and WebSockets, survives an API restart and releases all ports",
  { timeout: 30000 }, async t => {
    const id = await testMatch(t, 20);
    const reserved = await Promise.all([reserve(t), reserve(t), reserve(t), reserve(t)]);
    const ports = reserved.map(r => r.port);
    await Promise.all(reserved.map(r => r.release()));
    const app = launch(t, id, ports, true);
    await until(() => app.logs().includes("multi-server ready") || app.logs().includes("startup failed"),
      "the multi-server launcher", 18000);
    assert.match(app.logs(), /multi-server ready/, app.logs());
    for (const port of ports) {
      const response = await fetch(localUrl(port) + "/api/ready");
      assert.deepEqual(await response.json(), { status: "ready" });
    }
    const proxy = localUrl(ports[3]);
    const health = async () => {
      const response = await fetch(proxy + "/api/health");
      assert.deepEqual(await response.json(), { status: "ok" });
      return response.headers.get("x-krikbuzz-api");
    };
    assert.deepEqual([await health(), await health()].sort(), ["A", "B"]);
    const viaVite = await fetch(localUrl(ports[2]) + "/api/health");
    assert.match(viaVite.headers.get("x-krikbuzz-api"), /^[AB]$/);
    const base = "127.0.0.1:" + ports[3];
    const fans = [await connect(t, base, id), await connect(t, base, id)];
    assert.deepEqual(fans.map(fan => fan.api).sort(), ["A", "B"]);
    const sockets = [...fans, await connect(t, "127.0.0.1:" + ports[2], id)];
    const seqs = fan => fan.frames.filter(f => f.type === "ball").map(f => f.seq);
    await until(() => sockets.every(fan => seqs(fan).length >= 2), "live traffic including the Vite proxy");
    for (const fan of sockets) assert.deepEqual(seqs(fan).slice(0, 2), [1, 2]);

    // Only terminate the child belonging to this isolated launcher.
    const [original] = app.pids("API B");
    assert.ok(original > 1);
    const lost = once(fans.find(fan => fan.api === "B").socket, "close");
    process.kill(original, "SIGTERM");
    await lost;
    // Reconnect through the same URL while B is down, deliberately one ball behind.
    const replay = await connect(t, base, id, 1);
    assert.equal(replay.api, "A");
    assert.equal(await health(), "A");
    await until(() => seqs(replay).length >= 2, "replay and live delivery through nginx");
    assert.deepEqual(seqs(replay).slice(0, 2), [2, 3]);
    await until(() => app.pids("API B").length === 2, "API B restart", 7000);
    assert.notEqual(app.pids("API B")[1], original);
    assert.equal(app.pids("API A").length, 1);
    assert.equal(app.pids("Worker").length, 1);
    assert.equal(app.pids("Nginx").length, 1);
    // Allow the two-second passive failure window to expire. API A still has fans.
    await until(() => seqs(replay).includes(4), "next ball after failover");
    const resumed = await connect(t, base, id, 2);
    assert.equal(resumed.api, "B");
    await until(() => seqs(resumed).length > 0, "delivery on replacement API");
    assert.equal(seqs(resumed)[0], 3);
    assert.deepEqual(await app.stop(), [0, null]);
    for (const port of ports) {
      const check = createServer().listen(port, "127.0.0.1");
      await once(check, "listening");
      await new Promise(resolve => check.close(resolve));
    }
  });

test("a warm replacement keeps one deadline through graceful and abrupt worker exits",
  { timeout: 30000 }, async t => {
    const id = await testMatch(t, 20);
    const reserved = await Promise.all([reserve(t), reserve(t), reserve(t)]);
    const [a, b, port] = reserved.map(r => r.port);
    await Promise.all(reserved.map(r => r.release()));
    const app = launch(t, id, [a, b, undefined, port]);
    await until(() => app.logs().includes("multi-server ready"), "launcher", 15000);
    const { frames } = await connect(t, "127.0.0.1:" + port, id);
    const balls = () => frames.filter(f => f.type === "ball");
    await until(() => balls().length === 1, "opening ball");

    for (const [index, signal] of ["SIGTERM", "SIGKILL"].entries()) {
      await until(() => app.pids("Standby").length > index, "loaded standby");
      const old = app.pids("Worker")[index];
      const spare = app.pids("Standby")[index];
      assert.ok(old > 1 && spare > 1 && old !== spare);
      const previous = Date.parse(balls()[index].createdAt);
      // Leave less time than the old launcher's one-second restart delay.
      await wait(Math.max(0, previous + 2600 - Date.now()));
      assert.equal(balls().length, index + 1);
      process.kill(old, signal);
      await until(() => app.pids("Worker").length > index + 1, "promotion");
      assert.equal(app.pids("Worker")[index + 1], spare);
      await until(() => balls().length >= index + 2, "next scheduled ball");
      const gap = Date.parse(balls()[index + 1].createdAt) - previous;
      console.log(signal, "handover gap", gap, "ms");
      assert.ok(gap >= 2750 && gap <= 3000, "Restart gap " + gap);
    }
    await until(() => balls().length >= 4, "steady play");
    assert.deepEqual(balls().map(b => b.seq), [1, 2, 3, 4]);
    assert.equal((await db.match.findUniqueOrThrow({ where: { id } })).lastSeq, 4);
    assert.deepEqual(await app.stop(), [0, null]);
  });

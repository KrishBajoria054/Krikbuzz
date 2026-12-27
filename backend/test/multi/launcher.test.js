import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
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
    await free.release();
    for (const [port, error] of [[free.port, /distinct port/], [busy.port, /EADDRINUSE/]]) {
      const app = launch(t, id, [free.port, port]);
      assert.equal((await app.done)[0], 1, app.logs());
      assert.match(app.logs(), error);
      assert.deepEqual(app.pids("Worker"), []);
      assert.equal((await db.match.findUniqueOrThrow({ where: { id } })).lastSeq, 0);
    }
  });

test("one command starts two APIs, Vite and a single worker, replaces one API and releases the ports",
  { timeout: 30000 }, async t => {
    const id = await testMatch(t, 20);
    const reserved = await Promise.all([reserve(t), reserve(t), reserve(t)]);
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
    const sockets = await Promise.all(ports.map(port => connect(t, "127.0.0.1:" + port, id)));
    const seqs = fan => fan.frames.filter(f => f.type === "ball").map(f => f.seq);
    await until(() => sockets.every(fan => seqs(fan).length >= 2), "live traffic including the Vite proxy");
    for (const fan of sockets) assert.deepEqual(seqs(fan).slice(0, 2), [1, 2]);

    // Only terminate the child belonging to this isolated launcher.
    const [original] = app.pids("API B");
    assert.ok(original > 1);
    process.kill(original, "SIGTERM");
    await until(() => app.pids("API B").length === 2, "API B restart", 7000);
    assert.notEqual(app.pids("API B")[1], original);
    assert.equal(app.pids("API A").length, 1);
    assert.equal(app.pids("Worker").length, 1);
    const resumed = await connect(t, "127.0.0.1:" + ports[1], id, 2);
    await until(() => seqs(resumed).length > 0, "delivery on replacement API");
    assert.equal(seqs(resumed)[0], 3);
    assert.deepEqual(await app.stop(), [0, null]);
    for (const port of ports) {
      const check = createServer().listen(port, "127.0.0.1");
      await once(check, "listening");
      await new Promise(resolve => check.close(resolve));
    }
  });

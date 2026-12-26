import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { getDatabase } from "../../dist/db.js";
import { advance, testMatch } from "../db/match-fixture.js";
import { signup } from "../db/fan-fixture.js";
import { predict } from "../db/prediction-fixture.js";
import { startApi } from "../api.js";

const db = getDatabase();
after(() => db.$disconnect());

async function until(condition, label, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > end) assert.fail("Timed out waiting for " + label);
    await wait(20);
  }
}

async function processes(t, id) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const env = {
    ...process.env, PORT: String(port), MATCH_AI: "off", SIMULATOR: "on",
    SIMULATOR_MATCH_ID: id, REDIS_PREFIX: "krikbuzz:test:" + id,
    REDIS_URL: process.env.REDIS_URL || "redis://127.0.0.1:6380",
  };

  async function launch(role, ready) {
    const child = spawn(process.execPath, ["dist/" + role + ".js"], {
      env, stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = once(child, "exit");
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      return exited;
    };
    t.after(stop);
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    await until(() => output.includes(ready), role + " startup");
    return stop;
  }

  return { launch, base: "127.0.0.1:" + port };
}

async function connect(t, base, id, since = 0) {
  const socket = new WebSocket("ws://" + base + "/ws?matchId=" + id + "&since=" + since);
  t.after(() => socket.terminate());
  const frames = [];
  socket.on("message", data => frames.push(JSON.parse(data.toString())));
  await once(socket, "open");
  return { socket, frames };
}

test("only the worker ticks, handles manual balls and resumes the same stream after restart",
  { timeout: 25000 }, async t => {
    const id = await testMatch(t);
    const { user, token } = await signup(t, await startApi(t));
    await db.user.update({ where: { id: user.id }, data: { role: "admin" } });
    const { launch, base } = await processes(t, id);
    await launch("server", "API subscribed");
    const { socket, frames } = await connect(t, base, id);
    const latest = async () => (await db.match.findUniqueOrThrow({ where: { id } })).lastSeq;
    await wait(300);
    assert.equal(await latest(), 0);
    const stopWorker = await launch("worker", "Worker connected");
    const patched = seq => frames.some(f => f.type === "commentary" && f.ballSeq === seq);
    await until(() => patched(1), "automatic ball and commentary");
    const url = "http://" + base + "/api/matches/" + id + "/simulate";
    const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).seq, 2);
    await until(() => patched(2), "manual ball and commentary");
    assert.deepEqual(await stopWorker(), [0, null]);
    await wait(3200);
    assert.equal(await latest(), 2);
    assert.equal(socket.readyState, WebSocket.OPEN);
    await launch("worker", "Worker connected");
    await until(() => patched(3), "resumed ball and commentary");
    assert.deepEqual(frames.map(f => [f.type, f.seq ?? f.ballSeq]), [
      ["ball", 1], ["commentary", 1], ["ball", 2], ["commentary", 2], ["ball", 3], ["commentary", 3],
    ]);
    assert.equal(frames[0].matchId, id);
    assert.equal(frames[1].commentarySource, "fallback");
  });

test("one-command startup relays the closing ball, settlement and recap from the child worker",
  { timeout: 25000 }, async t => {
    const id = await testMatch(t);
    const api = await startApi(t);
    const { token } = await signup(t, api);
    assert.equal((await predict(api, id, token, { innings: 1, over: 1, bucket: "0-5" })).status, 201);
    for (let i = 0; i < 5; i++) await advance(id, "admin", () => 0);
    const { launch, base } = await processes(t, id);
    await launch("main", "API subscribed");
    const { frames } = await connect(t, base, id, 5);
    const recap = () => frames.find(f => f.type === "commentary" && f.inningsSummary);
    const board = () => frames.find(f => f.type === "leaderboard");
    // An opening wide/no-ball by the worker may postpone the closing delivery.
    await until(() => recap() && board(), "end of innings", 20000);
    const closing = frames.find(f => f.type === "ball" && f.legalBalls === 6);
    assert.ok(closing);
    assert.equal(board().asOfSeq, closing.seq);
    assert.equal(board().leaderboard.length, 1);
    assert.equal(recap().ballSeq, closing.seq);
    assert.equal(recap().inningsSummary.highlights.length, 3);
    assert.ok(frames.indexOf(closing) < frames.indexOf(board()));
    assert.ok(frames.indexOf(closing) < frames.indexOf(recap()));
  });

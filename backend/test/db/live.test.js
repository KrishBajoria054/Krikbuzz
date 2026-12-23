import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";
import { WebSocket } from "ws";
import { app } from "../../dist/app.js";
import { getDatabase } from "../../dist/db.js";
import { advance } from "../../dist/cricket/matches.js";
import { attachHub } from "../../dist/live/hub.js";
import { testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

async function start(t, heartbeat) {
  const server = app.listen(0, "127.0.0.1");
  attachHub(server, heartbeat);
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, "listening");
  const base = `ws://127.0.0.1:${server.address().port}/ws`;
  return async (query, options) => {
    const ws = new WebSocket(base + query, options);
    sockets.push(ws);
    const frames = [];
    ws.on("message", raw => frames.push(JSON.parse(raw.toString())));
    await once(ws, "open", { signal: AbortSignal.timeout(3000) });
    return { ws, frames };
  };
}

test("only committed timer and admin balls reach fans of that match", async t => {
  const id = await testMatch(t);
  const other = await testMatch(t);
  const open = await start(t);
  const a = await open(`?matchId=${id}&since=0`);
  const b = await open(`?matchId=${other}&since=0`);
  await assert.rejects(advance(id, "admin", () => { throw Error("abort"); }), /abort/);
  const first = await advance(id, "timer", () => 0);
  const second = await advance(id, "admin", () => 0.8);
  const received = once(b.ws, "message", { signal: AbortSignal.timeout(3000) });
  await advance(other, "timer", () => 0.9);
  await received;
  assert.deepEqual(a.frames, JSON.parse(JSON.stringify([first, second])));
  assert.deepEqual(b.frames.map(ball => [ball.matchId, ball.seq]), [[other, 1]]);
});

test("bad cursors and missing IDs are rejected, unknown matches close with 1008", async t => {
  const open = await start(t);
  for (const query of ["", "?matchId=demo&since=-1", "?matchId=demo&since=0&since=1"]) {
    await assert.rejects(open(query), /400/);
  }
  const { ws } = await open("?matchId=unknown");
  const [code] = await once(ws, "close", { signal: AbortSignal.timeout(3000) });
  assert.equal(code, 1008);
});

test("heartbeat disconnects a silent client while a responsive fan stays connected", async t => {
  const id = await testMatch(t);
  const open = await start(t, 100);
  const active = await open(`?matchId=${id}`);
  const silent = await open(`?matchId=${id}`, { autoPong: false });
  await once(silent.ws, "close", { signal: AbortSignal.timeout(3000) });
  assert.equal(active.ws.readyState, WebSocket.OPEN);
});

test("a reconnecting fan gets missed balls across a game boundary before live ones", { timeout: 10000 }, async t => {
  const id = await testMatch(t);
  const open = await start(t);
  const first = await open(`?matchId=${id}&since=0`);
  const firstFrame = once(first.ws, "message", { signal: AbortSignal.timeout(3000) });
  await advance(id, "timer", () => 0);
  await firstFrame;
  const closed = once(first.ws, "close");
  first.ws.close();
  await closed;
  // Finish an all-dot innings and win the chase with a wide.
  for (let i = 0; i < 5; i++) await advance(id, "admin", () => 0);
  await advance(id, "admin", () => 0.96);
  const cursor = first.frames.at(-1).seq;
  const back = await open(`?matchId=${id}&since=${cursor}`);
  const received = new Promise(resolve => back.ws.on("message", () => {
    if (back.frames.at(-1).seq === 8) resolve();
  }));
  await advance(id, "admin", () => 0);
  await received;
  assert.deepEqual(back.frames.map(b => b.seq), [2,3,4,5,6,7,8]);
  assert.deepEqual(back.frames.map(b => b.gameNumber), [1,1,1,1,1,1,2]);
});

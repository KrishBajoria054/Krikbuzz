import assert from "node:assert/strict";
import { after, test } from "node:test";
import { once } from "node:events";
import { WebSocket } from "ws";
import { app } from "../../dist/app.js";
import { attachHub } from "../../dist/live/hub.js";
import { getDatabase } from "../../dist/db.js";
import { advance } from "../../dist/cricket/matches.js";
import { settleOver } from "../../dist/predictions/scoring.js";
import { startApi } from "../api.js";
import { signup } from "./fan-fixture.js";
import { predict } from "./prediction-fixture.js";
import { testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

async function play(id, ...draws) {
  let ball;
  for (const draw of draws) ball = await advance(id, "admin", () => draw);
  return ball;
}

async function rankings(api, id) {
  const response = await api("/matches/" + id + "/leaderboard");
  assert.equal(response.status, 200);
  return response.json();
}

test("score once on the sixth legal ball, including extras, and aggregate ties", async t => {
  const api = await startApi(t);
  const id = await testMatch(t, 2);
  assert.equal((await api("/matches/unknown/leaderboard")).status, 404);
  const fans = [];
  for (const [name, bucket] of [["A","0-5"],["B","6-10"],["C","11+"],["D","6-10"]]) {
    const fan = await signup(t, api, name);
    fans.push(fan);
    assert.equal((await predict(api, id, fan.token, { innings: 1, over: 1, bucket })).status, 201);
  }
  // Four, four dots, a wide and a no-ball leave the sixth legal ball pending.
  await play(id, 0.8, 0, 0, 0, 0, 0.96, 0.98);
  assert.deepEqual((await rankings(api, id)).leaderboard, []);
  const ball = await play(id, 0);
  const snapshot = await rankings(api, id);
  assert.equal(snapshot.asOfSeq, ball.seq);
  const board = snapshot.leaderboard;
  assert.deepEqual(board.map(r => r.points), [10,10,3,3]);
  assert.deepEqual(board.map(r => r.rank), [1,1,3,3]);
  assert.deepEqual(board.map(r => r.correct), [1,1,0,0]);
  assert.ok(board.every(r => r.predictions === 1 && !("email" in r) && !("bucket" in r)));
  const rows = await db.prediction.findMany({ where: { matchId: id } });
  assert.ok(rows.every(r => r.settledSeq === 8 && r.actualRuns === 6));
  // Even a retry with a different supplied total cannot rewrite settled picks.
  assert.equal(await db.$transaction(tx => settleOver(tx, ball, [], false)), false);
  assert.deepEqual(await rankings(api, id), snapshot);

  const again = await predict(api, id, fans[0].token, { innings: 1, over: 2, bucket: "11+" });
  assert.equal(again.status, 201);
  await play(id, 0.9, 0.9, 0, 0, 0, 0);
  const next = (await rankings(api, id)).leaderboard;
  assert.deepEqual(next.map(r => r.points), [13,10,10,3]);
  assert.equal(next[0].name, "A");
  assert.equal(next[0].predictions, 2);
  assert.equal(next[0].correct, 1);
});

test("short final over scores, unplayed pick is void, and game 2 accepts a fresh pick", async t => {
  const api = await startApi(t);
  const id = await testMatch(t, 2);
  const { token } = await signup(t, api);
  const first = { innings: 1, over: 1, bucket: "0-5" };
  assert.equal((await predict(api, id, token, first)).status, 201);
  // Target 2. First ball of the chase is a dot, then a boundary ends the game.
  await play(id, 0.4, ...Array(11).fill(0));
  const chase = { ...first, innings: 2 };
  assert.equal((await predict(api, id, token, chase)).status, 201);
  await play(id, 0);
  assert.equal((await predict(api, id, token, { ...chase, over: 2 })).status, 201);
  await play(id, 0.8);
  const history = await (await api("/matches/" + id + "/predictions", { token })).json();
  assert.deepEqual(history.predictions.map(p => [p.actualRuns, p.points, p.settledSeq]),
    [[null,null,14], [4,10,14], [1,10,6]]);
  const board = await rankings(api, id);
  assert.equal(board.leaderboard[0].points, 20);
  assert.equal(board.leaderboard[0].predictions, 2);
  assert.equal((await predict(api, id, token, { ...first, gameNumber: 1 })).status, 409);
  const game2 = await predict(api, id, token, { ...first, gameNumber: 2 });
  assert.equal(game2.status, 201);
  await play(id, 0.9, 0.9, 0, 0, 0, 0);
  const row = (await rankings(api, id)).leaderboard[0];
  assert.equal(row.points, 20);
  assert.equal(row.predictions, 3);
});

test("the closing ball precedes a public WebSocket leaderboard matching REST", { timeout: 8000 }, async t => {
  const id = await testMatch(t);
  const api = await startApi(t);
  const { token } = await signup(t, api);
  const pick = await predict(api, id, token, { innings: 1, over: 1, bucket: "0-5" });
  assert.equal(pick.status, 201);
  const server = app.listen(0, "127.0.0.1");
  attachHub(server);
  await once(server, "listening");
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws?matchId=${id}&since=0`);
  t.after(async () => {
    ws.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  const frames = [];
  const received = Promise.withResolvers();
  ws.on("message", msg => {
    const frame = JSON.parse(msg.toString());
    frames.push(frame);
    if (frame.type === "leaderboard") received.resolve(frame);
  });
  await once(ws, "open");
  await play(id, 0,0,0,0,0,0);
  const snapshot = await received.promise;
  assert.deepEqual(frames.slice(0,6).map(f => f.seq), [1,2,3,4,5,6]);
  assert.deepEqual(snapshot, { type: "leaderboard", ...await rankings(api,id) });
  assert.equal(snapshot.leaderboard[0].points, 10);
});

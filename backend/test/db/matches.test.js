import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { advanceScheduled, ballsSince, listMatches } from "../../dist/cricket/matches.js";
import { startApi } from "../api.js";
import { advance, testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());
const dot = () => 0;
const wide = () => 0.96;
const card = async id => (await listMatches()).find(m => m.id === id);

test("a new scheduler uses the remaining database delay, including after an admin delivery", async t => {
  const id = await testMatch(t);
  await db.$executeRaw`UPDATE matches SET next_ball_at = clock_timestamp() + interval '1150 ms'
    WHERE id = ${id}`;
  const start = performance.now();
  const deadline = await advanceScheduled(id);
  assert.ok(deadline - start > 900 && deadline - start < 1350);
  assert.equal((await card(id)).lastSeq, 0);
  const manual = await advance(id, "admin", dot);
  const reset = await advanceScheduled(id);
  assert.ok(reset > deadline + 1000);
  assert.equal((await card(id)).lastSeq, manual.seq);
  // An expired deadline never replays a backlog of simulated balls.
  await db.$executeRaw`UPDATE matches SET next_ball_at = clock_timestamp() - interval '1 hour'
    WHERE id = ${id}`;
  await Promise.all([advanceScheduled(id), advanceScheduled(id)]);
  assert.deepEqual((await ballsSince(id, 0)).map(b => b.seq), [1, 2]);
});

test("two timers claim only one delivery and rollback keeps the cursor gapless", async t => {
  const id = await testMatch(t);
  const first = await Promise.all([advance(id, "timer", dot), advance(id, "timer", dot)]);
  assert.deepEqual(first.filter(Boolean).map(b => b.seq), [1]);
  await assert.rejects(advance(id, "admin", () => { throw new Error("interrupted"); }), /interrupted/);
  assert.equal((await card(id)).lastSeq, 1);
  const concurrent = await Promise.all([advance(id, "admin", dot), advance(id, "admin", dot)]);
  assert.deepEqual(concurrent.map(b => b.seq).sort(), [2, 3]);
  const balls = await ballsSince(id, 0);
  assert.deepEqual(balls.map(b => b.legalBalls), [1, 2, 3]);
});

test("a chase won on a wide rolls into the next game and replays across the boundary", async t => {
  const id = await testMatch(t);
  const api = await startApi(t);
  for (let i = 0; i < 6; i++) await advance(id, "admin", dot);
  const end = await card(id);
  assert.equal(end.status, "inningsBreak");
  assert.equal(end.overs, "1.0");
  const winning = await advance(id, "admin", wide);
  assert.equal(winning.seq, 7);
  assert.equal(winning.innings, 2);
  assert.equal(winning.runs, 1);
  assert.equal(winning.isLegal, false);
  const finished = await card(id);
  assert.equal(finished.target, 1);
  assert.equal(finished.status, "finished");
  assert.equal(finished.winnerId, "AUS");
  assert.equal(finished.scorecards.length, 2);
  assert.equal(finished.scorecards[1].legalBalls, 0);
  await advance(id, "admin", () => 0.8);
  const response = await api("/matches");
  assert.equal(response.status, 200);
  const active = (await response.json()).find(m => m.id === id);
  assert.equal(active.status, "live");
  assert.equal(active.battingId, "AUS");
  assert.equal(active.gameNumber, 2);
  assert.equal(active.lastSeq, 8);
  assert.equal(active.runs, 4);
  assert.equal(active.scorecards[0].batting[0].fours, 1);
  const history = await api(`/matches/${id}/balls?since=5`);
  assert.equal(history.status, 200);
  const { balls } = await history.json();
  assert.deepEqual(balls.map(b => [b.seq, b.gameNumber, b.innings]), [[6,1,1], [7,1,2], [8,2,1]]);
  assert.deepEqual(balls[1], JSON.parse(JSON.stringify(winning)));
  assert.deepEqual(await (await api(`/matches/${id}/balls?since=8`)).json(), { balls: [] });
});

test("a tie is distinguished from a still-live game", async t => {
  const id = await testMatch(t);
  for (let i = 0; i < 12; i++) await advance(id, "admin", dot);
  const match = await card(id);
  assert.equal(match.status, "finished");
  assert.equal(match.winnerId, null);
  assert.equal(match.scorecards[1].ballsLeft, 0);
});

test("rebuilding the current innings preserves free hits, strike and bowler totals", async t => {
  const id = await testMatch(t);
  await advance(id, "admin", () => 0.995);
  await advance(id, "admin", wide);
  const next = await advance(id, "admin", () => 0.94);
  assert.equal(next.strikerId, "b4b99816");
  assert.equal(next.isWicket, false);
  assert.equal(next.totalRuns, 3);
  assert.equal(next.legalBalls, 1);
  const scores = (await card(id)).scorecards[0];
  assert.equal(scores.bowling[0].runs, 3);
  assert.equal(scores.batting[0].runs, 1);
  assert.equal(scores.runRate, 18);
});

test("invalid replay cursors, unknown matches and anonymous writes are rejected", async t => {
  const api = await startApi(t);
  for (const cursor of ["-1", "1.5", "xyz", "0&since=1", "2147483648"]) {
    assert.equal((await api("/matches/demo/balls?since=" + cursor)).status, 400);
  }
  assert.equal((await api("/matches/missing/balls")).status, 404);
  assert.equal((await api("/matches/demo/simulate", { method: "POST" })).status, 401);
});

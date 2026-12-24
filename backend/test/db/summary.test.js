import assert from "node:assert/strict";
import { test, after } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { advance, ballsSince } from "../../dist/cricket/matches.js";
import { annotate } from "../../dist/ai/worker.js";
import { testMatch } from "./match-fixture.js";
import { startApi } from "../api.js";

after(() => getDatabase().$disconnect());

test("recaps survive rollover, an extra can close a chase and history respects the client's cursor", async t => {
  const api = await startApi(t);
  const id = await testMatch(t);
  const path = "/matches/" + id + "/analysis";
  assert.equal((await api(path + "?through=-1")).status, 400);
  assert.equal((await api("/matches/unknown/analysis")).status, 404);
  assert.deepEqual(await (await api(path)).json(), { updates: [], summaries: [] });
  const balls = [];
  for (const draw of [0,0,0,0,0,0,0.96,0.8]) {
    balls.push(await advance(id, "admin", () => draw));
  }
  const valid = async (_, prompt, choices) => choices[0];
  await annotate(balls[4], valid);
  await annotate(balls[5], valid);
  await annotate(balls[6], async () => "9000 runs");
  const history = await (await api(path + "?through=6")).json();
  assert.deepEqual(history.updates.map(u => u.ballSeq), [5,6]);
  assert.equal(history.summaries.length, 1);
  const [first] = history.summaries;
  assert.equal(first.source, "model");
  assert.match(first.summary, /India.*0\/0/);
  assert.equal(first.highlights.length, 3);
  assert.match(first.highlights[2], /target is 1/);
  const { summaries } = await (await api(path)).json();
  assert.equal(summaries.length, 2);
  const chase = summaries[1];
  assert.equal(chase.source, "fallback");
  assert.equal(chase.gameNumber, 1);
  assert.equal(chase.innings, 2);
  assert.equal(chase.highlights.length, 3);
  assert.match(chase.summary, /Australia.*1\/0.*0\.0/);
  assert.match(chase.highlights[0], /extras/);
  assert.match(chase.highlights[2], /reached the target/);
  assert.doesNotMatch(JSON.stringify(chase), /9000/);
  const replay = await ballsSince(id, 4);
  assert.deepEqual(replay.map(b => b.inningsSummary), [null, first, chase, null]);
});

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { advance } from "../../dist/cricket/matches.js";
import { testMatch } from "./match-fixture.js";
import { startApi } from "../api.js";
import { scoreboard } from "../../../frontend/src/score.mjs";

after(() => getDatabase().$disconnect());

test("match centre bootstraps only the latest game with a matching cursor and public teams", async t => {
  const api = await startApi(t);
  const id = await testMatch(t);
  const get = async () => (await api("/matches/" + id + "/centre")).json();
  assert.equal((await api("/matches/missing/centre")).status, 404);
  assert.deepEqual((await get()).balls, []);
  for (const draw of [0,0,0,0,0,0,0.96,0.8,0.995,0.96,0.4]) await advance(id, "admin", () => draw);
  const data = await get();
  assert.equal(data.gameNumber, 2);
  assert.equal(data.lastSeq, 11);
  assert.deepEqual(data.balls.map(b => b.seq), [8,9,10,11]);
  assert.equal(data.teams[0].players.length, 11);
  assert.equal("analysisDue" in data.balls[0], false);
  const card = (await (await api("/matches")).json()).find(m => m.id === id).scorecards.at(-1);
  const { current } = scoreboard(data);
  assert.equal(current.team.id, card.battingId);
  for (const key of ["runs", "overs", "strikerId", "batting", "bowling"]) assert.deepEqual(current[key], card[key]);
});

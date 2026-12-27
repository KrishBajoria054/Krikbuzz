import { test } from "node:test";
import assert from "node:assert/strict";
import { validateScore } from "../src/offline.mjs";
import { scoreboard } from "../src/score.mjs";

const match = {
  id: "demo", gameNumber: 3, lastSeq: 103, oversLimit: 20,
  teams: ["IND", "AUS"].map(id => ({
    id, players: Array.from({ length: 11 }, (_, i) => ({ id: id + i, name: id + i })),
  })),
  balls: ["wide", "noBall", "none"].map((extra, i) => ({
    matchId: "demo", gameNumber: 3, seq: 101 + i, innings: 1, over: 1,
    batRuns: 0, isWicket: false, extra,
  })),
};

test("offline recovery rebuilds a later game with its legal-ball count and extras", () => {
  const { current } = scoreboard(validateScore(match));
  assert.equal(current.overs, "0.1");
  assert.equal(current.runs, 2);
  assert.equal(validateScore({ ...match, balls: [], lastSeq: 0 }).lastSeq, 0);
});

test("discard missing, inconsistent or unplayable offline scorecards", () => {
  for (const invalid of [
    null, {}, { ...match, lastSeq: 104 }, { ...match, gameNumber: 2 }, { ...match, id: "other" },
    { ...match, balls: [match.balls[0], match.balls[2]] }, { ...match, teams: [{}, {}] },
  ]) assert.equal(validateScore(invalid), null);
});

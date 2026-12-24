import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBall, applyCommentary, scoreboard } from "../src/score.mjs";

const teams = ["IND", "AUS"].map(id => ({ id,
  players: Array.from({ length: 11 }, (_, i) => ({ id: id+i, name: id+i })),
}));
const start = { teams, gameNumber: 1, lastSeq: 0, balls: [], oversLimit: 1 };
const ball = (seq, fields = {}) => ({ seq, gameNumber: 1, innings: 1, over: 1,
  batRuns: 0, isWicket: false, extra: "none", commentarySource: "pending", ...fields });

test("extras, free hits, strike and the prediction window use the server rules", () => {
  let view = applyBall(start, ball(1, { extra: "noBall", batRuns: 1 }));
  view = applyBall(view, ball(2, { extra: "wide" }));
  assert.equal(applyBall(view, ball(1)), view);
  assert.throws(() => applyBall(view, ball(4)), /Missing/);
  const { current, next } = scoreboard(view);
  assert.equal(current.runs, 3);
  assert.equal(current.strikerId, "IND1");
  assert.equal(current.overs, "0.0");
  assert.ok(current.freeHit);
  assert.deepEqual(next, { gameNumber: 1, innings: 2, over: 1 });
  const patch = { ballSeq: 1, commentary: "Single on a no-ball.", commentarySource: "model" };
  const updated = applyCommentary(view, patch);
  assert.equal(updated.balls[0].commentary, patch.commentary);
  assert.equal(applyCommentary(updated, patch), updated);
});

test("chase, winning extra and a new game keep one continuous cursor", () => {
  let state = start;
  for (let i = 1; i <= 6; i++) state = applyBall(state, ball(i));
  assert.ok(scoreboard(state).current.complete);
  state = applyBall(state, ball(7, { innings: 2, extra: "wide" }));
  assert.equal(scoreboard(state).current.winner, "AUS");
  state = applyBall(state, ball(8, { gameNumber: 2, batRuns: 6 }));
  const { current } = scoreboard(state);
  assert.equal(current.team.id, "AUS");
  assert.equal(current.runs, 6);
  assert.equal(state.balls.length, 1);
  assert.equal(state.lastSeq, 8);
});

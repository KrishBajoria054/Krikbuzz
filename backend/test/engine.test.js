import assert from "node:assert/strict";
import { test } from "node:test";
import { generate, runsFor } from "../dist/cricket/delivery.js";
import { InningsState, result } from "../dist/cricket/innings.js";

const side = code => Array.from({ length: 11 }, (_, i) => ({ id: code + i, name: "Player " + i }));
const innings = (limit = 20, target = null) => new InningsState(side("a"), side("b"), limit, target);
const hit = (batRuns = 0, extra = "none") => ({ batRuns, extra, isWicket: false });
const wicket = { ...hit(), isWicket: true };
const repeat = (state, n, outcome = hit()) => {
  for (let i = 0; i < n; i++) state.play(outcome);
};

test("all 100 equal draw intervals produce the intended demo weights", () => {
  const draws = Array.from({ length: 100 }, (_, i) => generate(false, () => (i + 0.5) / 100));
  assert.deepEqual(draws.slice(0, 92).map(b => b.batRuns).reduce((counts, r) => {
    counts[r] = (counts[r] ?? 0) + 1;
    return counts;
  }, {}), {0:29, 1:35, 2:10, 3:1, 4:12, 6:5});
  assert.equal(draws.filter(b => b.isWicket).length, 4);
  assert.equal(draws.filter(b => b.extra === "wide").length, 2);
  assert.equal(draws.filter(b => b.extra === "noBall").length, 2);
  assert.deepEqual(generate(true, () => 0.93), hit());
});

test("wide and no-ball repeat the slot and carry a free hit to the next legal ball", () => {
  const s = innings();
  const nb = s.play(hit(1, "noBall"));
  assert.equal(runsFor(nb), 2);
  assert.equal(s.play(hit(0, "wide")).strikerId, "a1");
  assert.equal(s.legalBalls, 0);
  assert.equal(s.scorecard().runRate, 0);
  assert.throws(() => s.play(wicket), /dismissal/);
  const legal = s.play(hit(4));
  assert.equal(legal.ball, 1);
  assert.equal(s.freeHit, false);
  assert.equal(s.runs, 7);
  assert.equal(s.batting[0].runs, 1);
  assert.equal(s.batting[1].balls, 1);
  assert.equal(s.batting[1].fours, 1);
  assert.equal(s.bowling[0].runs, 7);
  assert.equal(s.bowling[0].balls, 1);
});

test("a single on the last legal ball swaps strike twice and rotates the bowler", () => {
  const s = innings();
  repeat(s, 5);
  s.play(hit(0, "wide"));
  assert.equal(s.scorecard().overs, "0.5");
  assert.equal(s.scorecard().runRate, 1.2);
  assert.equal(s.play(hit(1)).bowlerId, "b6");
  const next = s.play(hit(6));
  assert.equal(next.strikerId, "a0");
  assert.equal(next.bowlerId, "b7");
  assert.equal(next.over, 2);
  assert.equal(next.ball, 1);
  assert.equal(s.scorecard().overs, "1.1");
  assert.equal(s.scorecard().runRate, 6.86);
  assert.equal(s.batting[0].sixes, 1);
  assert.equal(s.scorecard().bowling[0].economy, 2);
});

test("a wicket on the sixth ball replaces the outgoing batter before the over changes", () => {
  const s = innings();
  repeat(s, 5);
  s.play(wicket);
  assert.equal(s.scorecard().strikerId, "a1");
  assert.equal(s.scorecard().nonStrikerId, "a2");
  assert.equal(s.batting[0].out, true);
  repeat(s, 9, wicket);
  assert.equal(s.complete, true);
  assert.equal(s.bowling.reduce((sum,b) => sum + b.wickets, 0), 10);
  assert.throws(() => s.play(hit()), /complete/);
});

test("a full innings lasts 120 legal balls and five bowlers share the overs", () => {
  const s = innings();
  repeat(s, 120, hit(2));
  assert.equal(s.complete, true);
  assert.equal(s.scorecard().overs, "20.0");
  assert.equal(s.runs, 240);
  assert.ok(s.bowling.every(b => b.balls === 24));
  assert.equal(s.scorecard().bowlerId, null);
});

test("the chase can finish on an extra, tie, or fall short", () => {
  const win = innings(1, 1);
  assert.equal(win.scorecard().requiredRate, 1);
  win.play(hit(0, "wide"));
  assert.equal(result(win, "a", "b"), "b");
  assert.equal(win.legalBalls, 0);
  const tie = innings(1, 7);
  repeat(tie, 6, hit(1));
  assert.equal(result(tie, "a", "b"), null);
  const loss = innings(1, 8);
  repeat(loss, 6, hit(1));
  assert.equal(result(loss, "a", "b"), "a");
});

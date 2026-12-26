import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { advance, ballsSince, matchCentre, snapshot } from "../../dist/cricket/matches.js";
import data from "../../dist/cricket/form.json" with { type: "json" };
import { applyBall, scoreboard } from "../../../frontend/src/score.mjs";
import { advance as scripted, testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

test("the live simulator uses the two measured XIs and replay preserves dismissals and spells", async t => {
  const id = await testMatch(t, 20);
  const ball = await advance(id, "timer");
  assert.deepEqual([ball.batsman, ball.nonStriker, ball.bowler],
    ["Abhishek Sharma", "Shubman Gill", "Ben Dwarshuis"]);
  // Complete the over, including a possible extra and free hit on the first ball.
  for (let i = ball.legalBalls; i < 6; i++) await scripted(id, "admin", () => 0);
  const wicket = await advance(id, "admin", () => ({
    extra: "none", isWicket: true, dismissal: "caught", batRuns: 0,
  }));
  assert.equal(wicket.bowler, "Xavier Bartlett");
  assert.match(wicket.commentary, /caught/);
  const centre = await matchCentre(id);
  for (const team of centre.teams) {
    assert.equal(team.players.length, 11);
    for (const [i, p] of team.players.entries()) {
      const record = data.players[p.id];
      assert.deepEqual([p.name, team.name, i + 1], [record.name, record.side, record.position]);
      assert.deepEqual(p.bowlingOvers, record.overs);
      assert.equal(p.form.games, record.games);
    }
  }
  const { current } = scoreboard(centre);
  const card = (await snapshot(id)).scorecards[0];
  assert.deepEqual(current.batting, card.batting);
  assert.deepEqual(current.bowling, card.bowling);
  assert.equal(card.batting.find(p => p.id === wicket.strikerId).dismissal, "caught");
});

test("a legacy chase keeps its original players, then an open client switches XIs without losing a ball", async t => {
  const matchId = await testMatch(t);
  await db.game.create({ data: { matchId, number: 1, lineup: 1 } });
  await db.innings.create({ data: { matchId, gameNumber: 1, number: 1, battingId: "IND" } });
  for (let i = 0; i < 6; i++) await scripted(matchId, "admin", () => 0);
  await scripted(matchId, "admin", () => 0.4);
  const before = await matchCentre(matchId);
  assert.equal(before.balls.at(-1).strikerId, "AUS01");
  const update = await advance(matchId, "admin");
  const state = applyBall(before, update);
  assert.equal(state.lastSeq, 8);
  assert.equal(state.gameNumber, 2);
  assert.deepEqual(state.teams, (await matchCentre(matchId)).teams);
  assert.equal(scoreboard(state).current.batting[0].name, "Mitchell Marsh");
  const history = await ballsSince(matchId, 6);
  assert.deepEqual(history.map(b => b.batsman), ["Finn Wallace", "Mitchell Marsh"]);
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";

const db = getDatabase();
after(() => db.$disconnect());

test("demo has two complete lineups in batting order", async () => {
  const team = { include: { players: { where: { lineup: 2 }, orderBy: { position: "asc" } } } };
  const demo = await db.match.findUniqueOrThrow({
    where: { id: "demo" }, include: { home: team, away: team },
  });
  assert.equal(demo.overs, 20);
  assert.notEqual(demo.home.id, demo.away.id);
  for (const side of [demo.home, demo.away]) {
    assert.deepEqual(side.players.map(p => p.position), [1,2,3,4,5,6,7,8,9,10,11]);
  }
});

test("a wide repeats a ball position, but a sequence cannot repeat across games", async () => {
  const matchId = randomUUID();
  await assert.rejects(db.$transaction(async tx => {
    await tx.match.create({ data: { id: matchId, homeId: "IND", awayId: "AUS" } });
    for (const number of [1, 2]) {
      await tx.game.create({ data: { matchId, number } });
      await tx.innings.create({ data: { matchId, gameNumber: number, number: 1, battingId: "IND" } });
    }
    const ball = {
      matchId, gameNumber: 1, innings: 1, over: 1, ball: 1, strikerId: "IND01",
      nonStrikerId: "IND02", bowlerId: "AUS07", batRuns: 0, totalRuns: 1, totalWickets: 0,
    };
    await tx.ball.create({ data: { ...ball, seq: 1, extra: "wide", legalBalls: 0 } });
    await tx.ball.create({ data: { ...ball, seq: 2, legalBalls: 1 } });
    await tx.ball.create({ data: { ...ball, gameNumber: 2, seq: 1, legalBalls: 1 } });
    assert.fail("The match cursor must survive a new game");
  }), { code: "P2002" });
  assert.equal(await db.match.findUnique({ where: { id: matchId } }), null);
});

test("innings cannot reference a game that does not exist", async () => {
  await assert.rejects(db.innings.create({
    data: { matchId: randomUUID(), gameNumber: 1, number: 1, battingId: "IND" },
  }), { code: "P2003" });
});

import { randomUUID } from "node:crypto";
import { advance as commitBall } from "../../dist/cricket/matches.js";
import { generate } from "../../dist/cricket/delivery.js";
import { getDatabase } from "../../dist/db.js";

// Script scoring scenarios independently of the measured distribution.
export function advance(id, mode, random) {
  return commitBall(id, mode, state => generate(state.freeHit, random));
}

export async function testMatch(t, overs = 1) {
  const db = getDatabase();
  const id = randomUUID();
  // First timer is explicitly due, independently of fixture creation time.
  await db.match.create({
    data: { id, homeId: "IND", awayId: "AUS", overs, nextBallAt: new Date(0) },
  });
  t.after(async () => {
    const where = { matchId: id };
    await db.$transaction([
      db.ball.deleteMany({ where }),
      db.innings.deleteMany({ where }),
      db.game.deleteMany({ where }),
      db.match.delete({ where: { id } }),
    ]);
  });
  return id;
}

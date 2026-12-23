import { randomUUID } from "node:crypto";
import { getDatabase } from "../../dist/db.js";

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

import { Prisma } from "../generated/prisma/client.ts";
import { getDatabase } from "../db.ts";

// A reconnect may miss the commentary for a ball it has already applied.
// Limit refresh to the displayed feed, independently of the ball cursor.
export async function analysisHistory(matchId: string, through?: number) {
  const db = getDatabase();
  const match = await db.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
  if (!match) return null;
  const where = { matchId, seq: { lte: through ?? match.lastSeq } };
  const [latest, endings] = await Promise.all([
    db.ball.findMany({
      where, orderBy: { seq: "desc" }, take: 50,
      select: { seq: true, commentary: true, commentarySource: true },
    }),
    db.ball.findMany({
      where: { ...where, inningsSummary: { not: Prisma.DbNull } },
      orderBy: { seq: "desc" }, take: 2, select: { inningsSummary: true },
    }),
  ]);
  return {
    updates: latest.reverse().filter(b => b.commentary).map(b => ({
      matchId, ballSeq: b.seq, commentary: b.commentary, commentarySource: b.commentarySource,
    })),
    summaries: endings.reverse().map(b => b.inningsSummary),
  };
}

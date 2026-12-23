import { getDatabase } from "../db.ts";

type Entry = {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  correct: number;
};

export async function leaderboard(matchId: string, limit: number | null = null) {
  return getDatabase().$transaction(async tx => {
    const match = await tx.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
    if (!match) return null;

    // Tied points share rank. The secondary sort keeps their display order stable.
    const rows = await tx.$queryRaw<Entry[]>`
      SELECT p.user_id AS "userId", u.name,
        SUM(p.points)::integer AS points,
        COUNT(*)::integer AS predictions,
        (COUNT(*) FILTER (WHERE p.points = 10))::integer AS correct,
        (RANK() OVER (ORDER BY SUM(p.points) DESC))::integer AS rank
      FROM predictions p JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ${matchId} AND p.points IS NOT NULL
      GROUP BY p.user_id, u.name
      ORDER BY points DESC, p.user_id ASC
      LIMIT ${limit}
    `;
    return { matchId, asOfSeq: match.lastSeq, leaderboard: rows };
  }, { isolationLevel: "RepeatableRead" });
}

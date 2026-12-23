import type { Ball, Prisma } from "../generated/prisma/client.ts";
import { runsFor, type Outcome } from "../cricket/delivery.ts";
import { buckets } from "./window.ts";

export function pointsFor(bucket: typeof buckets[number], runs: number) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
  const distance = Math.abs(buckets.indexOf(bucket) - actual);
  return [10, 3, 0][distance];
}

export async function settleOver(
  tx: Prisma.TransactionClient,
  ball: Ball,
  previous: (Outcome & { over: number })[],
  inningsEnded: boolean,
) {
  if (!inningsEnded && (ball.extra !== "none" || ball.ball !== 6)) return false;

  const { matchId, gameNumber, innings, over, seq } = ball;
  const runs = previous.reduce((sum, b) => b.over === over ? sum + runsFor(b) : sum, runsFor(ball));

  // One set-based update for all fans. A repeated settlement finds no pending rows.
  const changed = await tx.$executeRaw`
    UPDATE predictions
    SET settled_seq = ${seq}, actual_runs = ${runs},
        points = CASE bucket
          WHEN '0-5' THEN ${pointsFor("0-5", runs)}::integer
          WHEN '6-10' THEN ${pointsFor("6-10", runs)}::integer
          WHEN '11+' THEN ${pointsFor("11+", runs)}::integer
        END
    WHERE match_id = ${matchId} AND game_number = ${gameNumber}
      AND innings = ${innings} AND "over" = ${over} AND settled_seq IS NULL
  `;

  if (inningsEnded) {
    // No points for an over that never started. Keep the pick in personal history.
    await tx.prediction.updateMany({
      where: { matchId, gameNumber, innings, over: { gt: over }, settledSeq: null },
      data: { settledSeq: seq },
    });
  }
  return changed > 0;
}

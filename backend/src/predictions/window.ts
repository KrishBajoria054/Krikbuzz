export type Target = { gameNumber: number; innings: number; over: number };

export function nextPrediction(overs: number, last?: Target & { complete: boolean }): Target {
  if (!last) return { gameNumber: 1, innings: 1, over: 1 };

  // Use the delivery slot. A wide opens an over even at zero legal balls.
  const { gameNumber, innings, over } = last;
  if (!last.complete && over < overs) return { gameNumber, innings, over: over + 1 };
  if (innings === 1) return { gameNumber, innings: 2, over: 1 };
  return { gameNumber: gameNumber + 1, innings: 1, over: 1 };
}

export const buckets = ["0-5", "6-10", "11+"] as const;

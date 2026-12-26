import type { Ball } from "../generated/prisma/client.ts";

export type Outcome = Pick<Ball, "batRuns" | "extra" | "isWicket"> & { dismissal?: string | null };

// The original weights only finish in-flight legacy games and drive deterministic test fixtures.
const outcomes: [number, number, Outcome["extra"], boolean][] = [
  // weight, runs off the bat, extra, bowled
  [29, 0, "none", false],
  [35, 1, "none", false],
  [10, 2, "none", false],
  [1, 3, "none", false],
  [12, 4, "none", false],
  [5, 6, "none", false],
  [4, 0, "none", true],
  [2, 0, "wide", false],
  [1, 0, "noBall", false],
  [1, 1, "noBall", false],
];

export function generate(freeHit: boolean, random = Math.random): Outcome {
  let draw = random() * 100;
  for (const [weight, batRuns, extra, bowled] of outcomes) {
    draw -= weight;
    if (draw < 0) return { batRuns, extra, isWicket: bowled && !freeHit };
  }
  throw new RangeError("Expected a draw in [0, 1)");
}

export function runsFor(outcome: Outcome) {
  return outcome.batRuns + Number(outcome.extra !== "none");
}

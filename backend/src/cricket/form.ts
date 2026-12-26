import data from "./form.json" with { type: "json" };
import type { Outcome } from "./delivery.ts";

const players: Record<string, (typeof data.players)[keyof typeof data.players]> = data.players;
const total = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0);
function normalize(xs: number[]) {
  const sum = total(xs);
  return xs.map(x => x / sum);
}

// Add prior observations so a handful of balls can't imply certainty.
function smooth(counts: number[], prior: number[], strength: number) {
  return normalize(counts.map((count, i) => count + strength * prior[i]));
}

export function playerInfo({ id, name }: { id: string; name: string }) {
  const p = players[id];
  if (!p) return { id, name };
  const rate = (n: number, d: number) => d ? Number((n / d).toFixed(2)) : null;
  return {
    id, name, bowlingOvers: p.overs,
    role: ["271f83cd", "3d8feaf8"].includes(id) ? "C" :
      ["800d2d97", "989889ff"].includes(id) ? "WK" : null,
    form: {
      games: p.games, runs: p.runs, balls: p.faced, average: rate(p.runs, p.outs),
      strikeRate: rate(p.runs * 100, p.faced), wickets: p.wickets,
      bowlingAverage: rate(p.conceded, p.wickets), economy: rate(6 * p.conceded, p.legal),
    },
  };
}

export function distribution(strikerId: string, bowlerId: string, over: number, freeHit = false) {
  const phase = over <= 6 ? 0 : over <= 15 ? 1 : 2;
  const base = normalize(data.league[phase]);
  const batter = players[strikerId], bowler = players[bowlerId];
  const group = batter && (batter.position <= 3 ? 0 : batter.position <= 7 ? 1 : 2);
  const role = batter ? smooth(data.positions[group][phase], base, 100) : base;
  const bat = batter ? smooth(batter.batting[phase], role, 60) : base;
  const bowl = bowler ? smooth(bowler.bowling[phase], base, 100) : base;

  // Condition on a legal delivery. Multiply the batter's frequencies by the
  // bowler's relative rates, dividing out the common phase effect once.
  const legal = normalize(bat.slice(0, 7).map((p, i) =>
    freeHit && i === 6 ? 0 : p * bowl[i] / base[i]));
  const [wide, noBall] = bowl.slice(7);
  return [...legal.map(p => p * (1 - wide - noBall)), wide, noBall];
}

function draw(weights: number[], random: () => number) {
  const r = random();
  if (!(r >= 0 && r < 1)) throw new RangeError("Expected a draw in [0, 1)");
  let remaining = r * total(weights);
  for (const [i, weight] of weights.entries()) {
    remaining -= weight;
    if (remaining < 0) return i;
  }
  return weights.length - 1 - [...weights].reverse().findIndex(w => w > 0);
}

export function simulate(strikerId: string, bowlerId: string, over: number, freeHit: boolean,
  random = Math.random): Outcome {
  const event = draw(distribution(strikerId, bowlerId, over, freeHit), random);
  if (event === 6) {
    const prior = normalize(data.kinds);
    const bowler = players[bowlerId];
    const kinds = bowler ? smooth(bowler.kinds, prior, 20) : prior;
    return { batRuns: 0, extra: "none", isWicket: true, dismissal: data.dismissals[draw(kinds, random)] };
  }
  if (event === 7) return { batRuns: 0, extra: "wide", isWicket: false };
  if (event === 8) return { batRuns: draw(data.noBallRuns, random), extra: "noBall", isWicket: false };
  return { batRuns: [0, 1, 2, 3, 4, 6][event], extra: "none", isWicket: false };
}

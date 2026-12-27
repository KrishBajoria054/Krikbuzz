import { getDatabase } from "../db.ts";
import type { Ball } from "../generated/prisma/client.ts";
import { overs } from "../cricket/innings.ts";
import { generate, type Generate } from "./model.ts";

type Period = { batting: { name: string }; endedAt: Date | null; target: number | null };

export async function summarize(ball: Ball, period: Period, model: Generate = generate) {
  if (!period.endedAt) return;
  const { matchId, gameNumber, innings, seq, totalRuns, totalWickets, legalBalls } = ball;
  // The demo might already be in another game by the time the worker runs.
  const balls = await getDatabase().ball.findMany({
    where: { matchId, gameNumber, innings }, orderBy: { seq: "asc" },
    select: { seq: true, batRuns: true, isWicket: true, extra: true,
      striker: { select: { id: true, name: true } }, bowler: { select: { name: true } } },
  });
  if (balls.at(-1)?.seq !== seq) return;

  const batters = new Map<string, { name: string; runs: number }>();
  let fours = 0, sixes = 0, extras = 0, dots = 0;
  for (const delivery of balls) {
    const { batRuns, extra, striker } = delivery;
    if (extra !== "wide") {
      const batter = batters.get(striker.id) ?? { name: striker.name, runs: 0 };
      batter.runs += batRuns;
      batters.set(striker.id, batter);
    }
    if (batRuns === 4) fours++;
    if (batRuns === 6) sixes++;
    if (extra !== "none") extras++;
    if (!batRuns && extra === "none" && !delivery.isWicket) dots++;
  }
  const team = period.batting.name;
  const score = totalRuns + "/" + totalWickets;
  const lead = team + " finished on " + score + " in " + overs(legalBalls) + " overs.";
  const result = period.target === null ? "The target is " + (totalRuns + 1) + "."
    : totalRuns >= period.target ? team + " reached the target of " + period.target + "."
    : totalRuns === period.target - 1 ? "The game ended in a tie."
    : team + " lost by " + (period.target - 1 - totalRuns) + (period.target - 1 - totalRuns === 1 ? " run." : " runs.");
  const top = [...batters.values()].sort((a, b) => b.runs - a.runs)[0];
  const batting = top ? top.name + " scored " + top.runs + " off the bat." : "All runs came from extras.";
  const wicket = balls.find(b => b.isWicket);
  const bowling = wicket ? wicket.bowler.name + " dismissed " + wicket.striker.name + " for the first wicket."
    : "No wickets fell.";
  const boundary = fours + sixes === 0 ? "There were no boundaries."
    : team + " hit " + fours + (fours === 1 ? " four" : " fours") + " and " + sixes + (sixes === 1 ? " six." : " sixes.");
  const control = "The innings included " + dots + (dots === 1 ? " dot ball" : " dot balls") +
    " and " + extras + (extras === 1 ? " extra." : " extras.");
  const options = [
    [lead, batting, bowling, result],
    [lead, bowling, boundary, result],
    [lead, batting, control, result],
    [lead, boundary, batting, result],
  ];
  const choices = options.map(lines => lines.join(" "));
  const text = await model(
    "Write a short innings recap with exactly three highlights. Prioritize the decisive scoring and bowling facts.",
    JSON.stringify({ score, fours, sixes, extras, dots, batting, bowling, result }), choices, "summary",
  );
  const index = text ? choices.indexOf(text) : -1;
  const [summary, ...highlights] = options[Math.max(0, index)];
  return { matchId, gameNumber, innings, ballSeq: seq, summary, highlights,
    source: index < 0 ? "fallback" : "model" };
}

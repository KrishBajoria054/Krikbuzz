import type { Outcome } from "../cricket/delivery.ts";
import { generate, type Generate } from "./model.ts";

type Facts = Outcome & { batsman: string; bowler: string; totalRuns: number; totalWickets: number };

const actions = new Map([[1, "a single"], [2, "two"], [3, "three"], [4, "four"], [6, "six"]]);

function phrases({ batsman: bat, bowler, isWicket, extra, batRuns: runs, dismissal }: Facts) {
  if (isWicket && dismissal && dismissal !== "bowled") {
    const kind = dismissal === "lbw" ? "LBW" : dismissal;
    return ["Wicket! " + bat + " is " + kind + " off " + bowler + ".",
      bowler + " strikes! " + bat + " is out " + kind + ".", bat + " is " + kind + "! A wicket for " + bowler + "."];
  }
  if (isWicket) return ["Bowled! " + bowler + " dismisses " + bat + ".",
    bowler + " bowls " + bat + "!", "Wicket! " + bat + " is bowled by " + bowler + "."];
  if (extra === "wide") return ["Wide from " + bowler + ".",
    bowler + " sends down a wide.", "One extra as " + bowler + " bowls a wide."];
  if (extra === "noBall") {
    const offBat = runs ? bat + " adds " + runs + " off the bat." : "One extra, no runs off the bat.";
    return ["No-ball from " + bowler + ". " + offBat,
      bowler + " bowls a no-ball. " + offBat];
  }
  if (!runs) return ["Dot ball from " + bowler + " to " + bat + ".",
    "No run for " + bat + " off " + bowler + ".", bowler + " to " + bat + ", no run."];
  const action = actions.get(runs);
  if (!action) throw new Error("Unsupported run count");
  return [bat + " scores " + action + " off " + bowler + ".",
    bowler + " to " + bat + ", " + action + (runs >= 4 ? "!" : "."),
    bat + (runs >= 4 ? " hits " : " takes ") + action + " off " + bowler + "."];
}

export function immediate(ball: Facts) {
  return phrases(ball)[0];
}

function wordings(ball: Facts) {
  const score = ball.totalRuns + "/" + ball.totalWickets;
  const plays = phrases(ball);
  const endings = ["The score is " + score + ".", "That makes it " + score + ".", score + "."];
  const choices = plays.flatMap((play, i) =>
    [0, 1].map(j => play + " " + endings[(i + j) % endings.length]));
  return { score, choices, delivery: plays[0] };
}

export async function compose(ball: Facts, model: Generate = generate) {
  // The choice only depends on the event and score. Keep player names out
  // of inference and render them from the very same template after selection.
  const { delivery, score, choices } = wordings({ ...ball, batsman: "Batter", bowler: "Bowler" });
  const line = await model(
    "Compose one lively cricket commentary line using only this delivery and the allowed wording.",
    JSON.stringify({ delivery, score }), choices,
  );
  const index = line ? choices.indexOf(line) : -1;
  if (index >= 0) return { commentary: wordings(ball).choices[index], commentarySource: "model" };
  return { commentary: immediate(ball), commentarySource: "fallback" };
}

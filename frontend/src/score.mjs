// These modules contain just the cricket rules. Their Prisma imports are type-only.
import { InningsState, result } from "../../backend/src/cricket/innings.ts";
import { nextPrediction } from "../../backend/src/predictions/window.ts";

export function applyBall(state, ball) {
  if (ball.seq <= state.lastSeq) return state;
  if (ball.seq !== state.lastSeq + 1) throw new Error("Missing delivery");
  const sameGame = ball.gameNumber === state.gameNumber;
  if (!sameGame && state.nextTeams) state = { ...state, teams: state.nextTeams, nextTeams: undefined };
  const balls = sameGame ? [...state.balls, ball] : [ball];
  return { ...state, lastSeq: ball.seq, gameNumber: ball.gameNumber, balls };
}

export function applyCommentary(state, update) {
  const index = state.balls.length - 1 - (state.lastSeq - update.ballSeq);
  const ball = state.balls[index];
  if (ball?.seq !== update.ballSeq || ball.commentarySource !== "pending") return state;
  const balls = [...state.balls];
  balls[index] = { ...ball, commentary: update.commentary, commentarySource: update.commentarySource };
  return { ...state, balls };
}

// Replay only the current T20. The original roster order is home, away.
// The simulator alternates the opening side each time the game loops.
export function scoreboard({ teams, oversLimit, gameNumber, balls }) {
  const sides = gameNumber % 2 ? teams : [...teams].reverse();
  const cards = [];
  for (const i of [0, 1]) {
    const deliveries = balls.filter(b => b.innings === i + 1);
    if (i === 1 && !deliveries.length) break;
    const team = sides[i], opposition = sides[1 - i];
    const state = new InningsState(team.players, opposition.players, oversLimit, i ? cards[0].runs + 1 : null);
    for (const ball of deliveries) state.play(ball);
    cards.push({ ...state.scorecard(), team, opposition, deliveries, innings: i + 1,
      winner: i && state.complete ? result(state, opposition.id, team.id) : null });
  }
  const current = cards.at(-1);
  const last = balls.at(-1);
  const next = nextPrediction(oversLimit, last && { ...last, complete: current.complete });
  const over = current.deliveries.filter(b => b.over === last?.over);
  return { cards, sides, current, last, next, over, gameNumber, oversLimit };
}

export function label(ball) {
  if (ball.isWicket) return "W";
  if (ball.extra === "wide") return "Wd";
  if (ball.extra === "noBall") return ball.batRuns ? ball.batRuns + "Nb" : "Nb";
  return String(ball.batRuns);
}

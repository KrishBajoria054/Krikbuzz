import { immediate } from "../ai/commentary.ts";
import { EventEmitter } from "node:events";
import { settleOver } from "../predictions/scoring.ts";
import { nextPrediction } from "../predictions/window.ts";
import { getDatabase } from "../db.ts";
import type { Ball, Prisma } from "../generated/prisma/client.ts";
import { playerInfo, simulate } from "./form.ts";
import { generate, runsFor, type Outcome } from "./delivery.ts";
import { InningsState, overs, perOver, result } from "./innings.ts";

const activeLineup = 2;
// Leave 200 ms for processing and timer jitter under the 3-second demo limit.
export const deliveryIntervalMs = 2800;

type Tx = Prisma.TransactionClient;

const team = { include: { players: { orderBy: { position: "asc" } } } } as const;

async function load(tx: Tx, id: string) {
  const match = await tx.match.findUniqueOrThrow({
    where: { id }, include: { home: team, away: team },
  });
  // Limit reconstruction to the latest game, regardless of feed age.
  const game = await tx.game.findFirst({
    where: { matchId: id }, orderBy: { number: "desc" },
    include: { innings: { orderBy: { number: "asc" }, include: {
      balls: { orderBy: { seq: "asc" }, select: { over: true, batRuns: true, isWicket: true, dismissal: true, extra: true } },
    } } },
  });
  return { match, game };
}

type Loaded = Awaited<ReturnType<typeof load>>;
type Match = Loaded["match"];
type Period = NonNullable<Loaded["game"]>["innings"][number];

function roster(side: Match["home"], lineup: number) {
  return side.players.filter(p => p.lineup === lineup).map(playerInfo);
}

function teamsFor(match: Match, lineup: number) {
  return [match.home, match.away].map(side => ({
    id: side.id, name: side.name, players: roster(side, lineup),
  }));
}

function restore(match: Match, period: Period, lineup: number) {
  const [batting, fielding] = period.battingId === match.homeId
    ? [match.home, match.away] : [match.away, match.home];
  const state = new InningsState(roster(batting, lineup), roster(fielding, lineup), match.overs, period.target);
  for (const ball of period.balls) state.play(ball);
  return state;
}

function card({ match, game }: Loaded) {
  const scorecards = game?.innings.map(period => ({
    innings: period.number, battingId: period.battingId, ...restore(match, period, game.lineup).scorecard(),
  })) ?? [];
  const live = scorecards.at(-1);
  const last = game?.innings.at(-1)?.balls.at(-1);
  const target = nextPrediction(match.overs, game && live && last ? {
    gameNumber: game.number, innings: live.innings, over: last.over, complete: live.complete,
  } : undefined);
  return {
    id: match.id, lastSeq: match.lastSeq, gameNumber: game?.number ?? 1,
    nextPrediction: target,
    teams: [match.home, match.away].map(({ id, name }) => ({ id, name })),
    oversLimit: match.overs, innings: live?.innings ?? 1, battingId: live?.battingId ?? match.homeId,
    runs: live?.runs ?? 0, wickets: live?.wickets ?? 0, overs: live?.overs ?? "0.0",
    runRate: live?.runRate ?? 0, target: live?.target ?? null, scorecards,
    status: game?.endedAt ? "finished" : live?.complete ? "inningsBreak" : "live",
    winnerId: game?.winnerId ?? null,
  };
}

// Read only this match. Reuse the same reconstruction as the public scorecard
// so questions cannot mix deliveries from opposite sides of a game rollover.
export function snapshot(id: string) {
  return getDatabase().$transaction(async tx => {
    if (!await tx.match.findUnique({ where: { id }, select: { id: true } })) return null;
    const loaded = await load(tx, id);
    const latest = await tx.ball.findUnique({
      where: { matchId_seq: { matchId: id, seq: loaded.match.lastSeq } },
    });
    return { ...card(loaded), last: latest && present(latest, playerNames(loaded.match)) };
  }, { isolationLevel: "RepeatableRead" });
}

export function listMatches() {
  return getDatabase().$transaction(async tx => {
    const ids = await tx.match.findMany({ select: { id: true }, orderBy: { id: "asc" } });
    const matches = [];
    for (const { id } of ids) matches.push(card(await load(tx, id)));
    return matches;
  }, { isolationLevel: "RepeatableRead" });
}

function present(ball: Ball, names: Map<string, string>) {
  const { analysisDue, ...stored } = ball;
  const batsman = names.get(ball.strikerId) ?? ball.strikerId;
  const bowler = names.get(ball.bowlerId) ?? ball.bowlerId;
  return {
    ...stored, type: "ball" as const, runs: runsFor(ball), isLegal: ball.extra === "none",
    batsman, bowler, nonStriker: names.get(ball.nonStrikerId),
    commentary: ball.commentary ?? immediate({ ...ball, batsman, bowler }),
    commentarySource: ball.commentarySource ?? (analysisDue ? "pending" : "fallback"),
    overs: overs(ball.legalBalls),
    runRate: perOver(ball.totalRuns, ball.legalBalls),
  };
}

export type Delivery = ReturnType<typeof present>;
export const deliveries = new EventEmitter<{ ball: [Delivery]; settled: [string] }>();

function playerNames(match: Match) {
  return new Map([...match.home.players, ...match.away.players].map(p => [p.id, p.name]));
}

// Bound the initial page by the current game, even after years of demo loops.
// Snapshot the cursor, rosters and deliveries together before joining /ws.
export function matchCentre(id: string) {
  return getDatabase().$transaction(async tx => {
    const match = await tx.match.findUnique({ where: { id }, include: { home: team, away: team } });
    if (!match) return null;
    const latest = await tx.game.findFirst({
      where: { matchId: id }, orderBy: { number: "desc" }, select: { number: true, lineup: true },
    });
    const gameNumber = latest?.number ?? 1;
    const lineup = latest?.lineup ?? activeLineup;
    const balls = await tx.ball.findMany({
      where: { matchId: id, gameNumber }, orderBy: { seq: "asc" },
    });
    const names = playerNames(match);
    return {
      id, lastSeq: match.lastSeq, gameNumber, oversLimit: match.overs,
      teams: teamsFor(match, lineup),
      nextTeams: lineup === activeLineup ? undefined : teamsFor(match, activeLineup),
      balls: balls.map(ball => present(ball, names)),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function ballsSince(matchId: string, since: number, take?: number) {
  const db = getDatabase();
  const match = await db.match.findUnique({
    where: { id: matchId }, include: { home: team, away: team },
  });
  if (!match) return null;
  const names = playerNames(match);
  const balls = await db.ball.findMany({
    where: { matchId, seq: { gt: since } }, orderBy: { seq: "asc" }, take,
  });
  return balls.map(ball => present(ball, names));
}

async function currentPeriod(tx: Tx, { match, game }: Loaded): Promise<Period> {
  const matchId = match.id;
  const previous = game?.innings.at(-1);
  if (previous && !previous.endedAt) return previous;
  const chase = previous?.number === 1;
  const gameNumber = chase ? previous.gameNumber : (game?.number ?? 0) + 1;
  if (!chase) {
    await tx.game.create({ data: { matchId, number: gameNumber, lineup: activeLineup } });
  }
  const first = gameNumber % 2 === 1 ? match.homeId : match.awayId;
  const second = first === match.homeId ? match.awayId : match.homeId;
  const period = await tx.innings.create({ data: {
    matchId, gameNumber, number: chase ? 2 : 1, battingId: chase ? second : first,
    target: chase ? restore(match, previous, game!.lineup).runs + 1 : null,
  } });
  return { ...period, balls: [] };
}

export async function advance(matchId: string, mode: "timer" | "admin",
  choose?: (state: InningsState) => Outcome) {
  return (await commitDelivery(matchId, mode, choose))?.delivery ?? null;
}

// Return a monotonic deadline, never a database timestamp compared to the
// application wall clock. A replacement worker or an admin ball can move it.
export async function advanceScheduled(matchId: string) {
  const result = await commitDelivery(matchId, "timer");
  if (result) return result.deadline;

  // A competing claim may have committed while our UPDATE waited. Read the
  // remaining time in a fresh statement so that commit is visible.
  const [row] = await getDatabase().$queryRaw<{ remaining: number }[]>`
    SELECT extract(epoch FROM next_ball_at - clock_timestamp())::float8 * 1000 AS remaining
    FROM matches WHERE id = ${matchId}
  `;
  if (!row) throw new Error("Simulator match missing");
  return performance.now() + Math.max(0, Math.min(deliveryIntervalMs, row.remaining));
}

// The first update locks the feed row until commit. A failed delivery also rolls
// back the cursor. Competing timers recheck the deadline after acquiring the lock.
async function commitDelivery(matchId: string, mode: "timer" | "admin",
  choose?: (state: InningsState) => Outcome) {
  const started = performance.now();
  const committed = await getDatabase().$transaction(async tx => {
    const claimed = await tx.$executeRaw`
      UPDATE matches SET last_seq = last_seq + 1,
        next_ball_at = clock_timestamp() + ${deliveryIntervalMs} * interval '1 millisecond'
      WHERE id = ${matchId} AND (${mode === "admin"} OR next_ball_at <= clock_timestamp())
    `;
    if (!claimed) return null;
    // Start the countdown at the claim. Scoring, settlement and commit
    // consume part of this interval rather than extending every ball.
    const claimedAt = performance.now();

    const loaded = await load(tx, matchId);
    const { match } = loaded;
    const period = await currentPeriod(tx, loaded);
    const lineup = loaded.game?.number === period.gameNumber ? loaded.game.lineup : activeLineup;
    const state = restore(match, period, lineup);
    const { gameNumber, number } = period;
    const outcome = choose ? choose(state) : lineup === 1 ? generate(state.freeHit)
      : simulate(state.strikerId, state.bowler.id, Math.floor(state.legalBalls / 6) + 1, state.freeHit);
    const scored = state.play(outcome);
    const ball = await tx.ball.create({ data: {
      matchId, seq: match.lastSeq, gameNumber, innings: number, ...scored, analysisDue: new Date(),
    } });
    if (state.complete) {
      const endedAt = ball.createdAt;
      await tx.innings.update({
        where: { matchId_gameNumber_number: { matchId, gameNumber, number } },
        data: { endedAt },
      });
      if (number === 2) {
        const first = period.battingId === match.homeId ? match.awayId : match.homeId;
        await tx.game.update({
          where: { matchId_number: { matchId, number: gameNumber } },
          data: { endedAt, winnerId: result(state, first, period.battingId) },
        });
      }
    }
    const settled = await settleOver(tx, ball, period.balls, state.complete);
    return { delivery: present(ball, playerNames(match)), settled, claimedAt };
  });
  // Publishing inside the transaction could expose a ball that later rolls back.
  if (!committed) return null;
  const finished = performance.now();
  deliveries.emit("ball", committed.delivery);
  if (committed.settled) deliveries.emit("settled", matchId);
  const dispatched = performance.now();
  if (dispatched - started >= 3000 - deliveryIntervalMs) {
    console.warn("Slow delivery", {
      matchId, seq: committed.delivery.seq,
      claimMs: Math.round(committed.claimedAt - started),
      scoringAndCommitMs: Math.round(finished - committed.claimedAt),
      dispatchMs: Math.round(dispatched - finished),
    });
  }
  return { delivery: committed.delivery, deadline: committed.claimedAt + deliveryIntervalMs };
}

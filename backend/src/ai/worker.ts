import { EventEmitter } from "node:events";
import { deliveries } from "../cricket/matches.ts";
import { getDatabase } from "../db.ts";
import { summarize } from "./summary.ts";
import { compose } from "./commentary.ts";
import { generate, type Generate } from "./model.ts";

type Key = { matchId: string; seq: number };
export type Update = {
  matchId: string;
  ballSeq: number;
  commentary: string;
  commentarySource: string;
  inningsSummary?: Awaited<ReturnType<typeof summarize>>;
};
export const analysis = new EventEmitter<{ commentary: [Update] }>();

// Claim briefly in PostgreSQL, then release the connection before inference.
// The deadline doubles as a lease. A crashed worker leaves recoverable work.
export async function annotate({ matchId, seq }: Key, model: Generate = generate) {
  const db = getDatabase();
  const key = { matchId, seq };
  const lease = new Date(Date.now() + 30_000);
  const claim = await db.ball.updateMany({
    where: { ...key, analysisDue: { lte: new Date() } }, data: { analysisDue: lease },
  });
  if (!claim.count) return;
  const ball = await db.ball.findUnique({
    where: { matchId_seq: key },
    include: {
      striker: { select: { name: true } }, bowler: { select: { name: true } },
      period: { select: { target: true, endedAt: true, batting: { select: { name: true } } } },
    },
  });
  if (!ball) return;
  const [line, inningsSummary] = await Promise.all([
    compose({ ...ball, batsman: ball.striker.name, bowler: ball.bowler.name }, model),
    summarize(ball, ball.period, model),
  ]);
  const saved = await db.ball.updateMany({
    where: { ...key, analysisDue: lease }, data: { ...line, inningsSummary, analysisDue: null },
  });
  if (saved.count) analysis.emit("commentary", { matchId, ballSeq: seq, ...line, inningsSummary });
}

export function startAnalysis(matchId?: string) {
  const active = new Set<Promise<void>>();
  let stopped = false;
  function run(key: Key) {
    if (stopped || active.size >= 3 || (matchId && key.matchId !== matchId)) return;
    const job = annotate(key).catch(() => console.error("Ball analysis deferred"))
      .finally(() => { active.delete(job); });
    active.add(job);
  }

  async function recover() {
    if (active.size >= 3) return;
    const overdue = await getDatabase().ball.findMany({
      where: { matchId, analysisDue: { lte: new Date(Date.now() - 8000) } },
      select: { matchId: true, seq: true }, orderBy: { analysisDue: "asc" }, take: 3 - active.size,
    });
    for (const key of overdue) run(key);
  }

  deliveries.on("ball", run);
  let scan: Promise<void> | undefined;
  const timer = setInterval(() => {
    scan = recover().catch(() => console.error("Analysis recovery failed"));
  }, 3000);

  async function stop() {
    stopped = true;
    clearInterval(timer);
    deliveries.off("ball", run);
    await scan;
    await Promise.all(active);
  }
  return { run, stop };
}

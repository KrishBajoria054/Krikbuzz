import { randomUUID } from "node:crypto";
import { z } from "zod";
import { analysis } from "../ai/worker.ts";
import { deliveries } from "../cricket/matches.ts";
import { createRedisConnections } from "./client.ts";

// Both automatic and authorized manual deliveries use the same committed events.
// Only locally produced events enter the publisher. Remote events go directly
// to a consumer and never get emitted back onto the bus.
const matchId = z.string().min(1).max(128);
const seq = z.int().positive();
const event = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("ball"), matchId, seq, gameNumber: seq, innings: seq,
    over: seq, ball: seq, batRuns: z.int().nonnegative(), extra: z.enum(["none", "wide", "noBall"]),
    isWicket: z.boolean(), totalRuns: z.int().nonnegative(), legalBalls: z.int().nonnegative(),
    strikerId: z.string(), nonStrikerId: z.string(), bowlerId: z.string(),
    totalWickets: z.int().nonnegative(), runs: z.int().nonnegative(), isLegal: z.boolean(),
    createdAt: z.iso.datetime(), commentary: z.string(), commentarySource: z.string(),
  }),
  z.object({ type: z.literal("settled"), matchId }),
  z.object({
    type: z.literal("commentary"), matchId, ballSeq: seq, commentary: z.string(),
    commentarySource: z.enum(["model", "fallback"]),
    inningsSummary: z.object({
      matchId, gameNumber: seq, innings: seq, ballSeq: seq, summary: z.string(),
      highlights: z.array(z.string()).length(3), source: z.enum(["model", "fallback"]),
    }).optional(),
  }),
]);
const envelope = z.object({ origin: z.string(), event });
export type WorkerEvent = z.infer<typeof event>;

export function workerEvents(url: string, receive: (message: WorkerEvent) => void) {
  const redis = createRedisConnections(url);
  const origin = randomUUID();
  const channel = (process.env.REDIS_PREFIX || "krikbuzz") + ":worker:v1";
  function publish(message: unknown) {
    void redis.publisher.publish(channel, JSON.stringify({ origin, event: message }))
      .catch(() => console.error("Redis publish failed. Committed data remains in PostgreSQL."));
  }
  function incoming(raw: string) {
    let data: unknown;
    try { data = JSON.parse(raw); } catch { return; }
    const parsed = envelope.safeParse(data);
    if (parsed.success && parsed.data.origin !== origin) receive(parsed.data.event);
  }
  const settled = (id: string) => publish({ type: "settled", matchId: id });
  const commentary = (update: object) => publish({ type: "commentary", ...update });

  deliveries.on("ball", publish);
  deliveries.on("settled", settled);
  analysis.on("commentary", commentary);
  const ready = redis.connect().then(() => redis.subscriber.subscribe(channel, incoming));

  return {
    ready,
    close() {
      deliveries.off("ball", publish);
      deliveries.off("settled", settled);
      analysis.off("commentary", commentary);
      redis.close();
    },
  };
}

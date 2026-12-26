import { z } from "zod";
import { chatText } from "../chat/content.ts";

const matchId = z.string().min(1).max(128);
const seq = z.int().positive();
const count = z.int().nonnegative();
const innings = z.int().min(1).max(2);
const source = z.enum(["model", "fallback"]);
const recap = z.strictObject({
  matchId, gameNumber: seq, innings, ballSeq: seq, summary: z.string(),
  highlights: z.array(z.string()).length(3), source,
});

const event = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ball"), matchId, seq, gameNumber: seq, innings,
    over: seq, ball: seq.max(6), batRuns: count, extra: z.enum(["none", "wide", "noBall"]),
    isWicket: z.boolean(), totalRuns: count, legalBalls: count,
    strikerId: z.string(), nonStrikerId: z.string(), bowlerId: z.string(),
    batsman: z.string(), nonStriker: z.string(), bowler: z.string(),
    dismissal: z.enum(["caught", "bowled", "lbw", "stumped"]).nullable(),
    totalWickets: count.max(10), runs: count, isLegal: z.boolean(),
    overs: z.string(), runRate: z.number().nonnegative(), createdAt: z.iso.datetime(),
    commentary: z.string(), commentarySource: z.enum(["pending", "model", "fallback"]),
    inningsSummary: recap.nullable(),
  }),
  z.strictObject({ type: z.literal("settled"), matchId }),
  z.strictObject({
    type: z.literal("commentary"), matchId, ballSeq: seq, commentary: z.string(),
    commentarySource: source, inningsSummary: recap.optional(),
  }),
  z.strictObject({
    type: z.literal("chat"), matchId, id: seq, createdAt: z.iso.datetime(), text: chatText,
    user: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(80) }),
  }),
]);

const envelope = z.strictObject({ origin: z.uuid(), event });
export type MatchEvent = z.infer<typeof event>;

export function decodeEvent(raw: string, channel: "worker" | "chat", origin: string) {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return; }
  const parsed = envelope.safeParse(data);
  if (!parsed.success || parsed.data.origin === origin) return;
  const message = parsed.data.event;
  if ((message.type === "chat") !== (channel === "chat")) return;
  if (message.type === "ball" || message.type === "commentary") {
    const summary = message.inningsSummary;
    const cursor = message.type === "ball" ? message.seq : message.ballSeq;
    if (summary && (summary.matchId !== message.matchId || summary.ballSeq !== cursor)) return;
  }
  return message;
}

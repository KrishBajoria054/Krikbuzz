import { leaderboard } from "./leaderboard.ts";
import express from "express";
import { z } from "zod";
import { authenticate } from "../auth/sessions.ts";
import { getDatabase } from "../db.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { buckets, nextPrediction } from "./window.ts";

const pick = z.object({
  gameNumber: z.int().positive().optional(),
  innings: z.int().min(1).max(2),
  over: z.int().min(1).max(20),
  bucket: z.enum(buckets),
});

async function place(matchId: string, userId: string, input: z.infer<typeof pick>) {
  return getDatabase().$transaction(async tx => {
    // Fans may share this lock. advance() must update the same row before
    // inserting a ball, so eligibility cannot change until our insert commits.
    const [match] = await tx.$queryRaw<{ overs: number; lastSeq: number }[]>`
      SELECT overs, last_seq AS "lastSeq" FROM matches WHERE id = ${matchId} FOR SHARE
    `;
    if (!match) return { status: 404, body: { error: "Match not found" } };

    const last = match.lastSeq === 0 ? null : await tx.ball.findUniqueOrThrow({
      where: { matchId_seq: { matchId, seq: match.lastSeq } },
      select: { gameNumber: true, innings: true, over: true, period: { select: { endedAt: true } } },
    });
    const target = nextPrediction(match.overs, last ? { ...last, complete: !!last.period.endedAt } : undefined);
    if (input.innings !== target.innings || input.over !== target.over ||
        (input.gameNumber !== undefined && input.gameNumber !== target.gameNumber)) {
      return { status: 409, body: { error: "Only the next unstarted over is open", nextPrediction: target } };
    }

    const prediction = await tx.prediction.create({
      data: { matchId, userId, ...target, bucket: input.bucket },
    });
    return { status: 201, body: { prediction } };
  });
}

export const predictions = express.Router();

predictions.post("/:id/predictions", authenticate, express.json({ limit: "2kb" }), async (req, res) => {
  const input = pick.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Use innings 1–2, over 1–20 and bucket 0-5, 6-10 or 11+" });
    return;
  }
  try {
    const result = await place(String(req.params.id), res.locals.auth.user.id, input.data);
    res.status(result.status).json(result.body);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ error: "You already predicted this over" });
      return;
    }
    throw error;
  }
});

predictions.get("/:id/predictions", authenticate, async (req, res) => {
  const match = await getDatabase().match.findUnique({
    where: { id: String(req.params.id) },
    select: { predictions: {
      where: { userId: res.locals.auth.user.id },
      orderBy: [{ gameNumber: "desc" }, { innings: "desc" }, { over: "desc" }],
      take: 40,
    } },
  });
  if (!match) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(match);
});

predictions.get("/:id/leaderboard", async (req, res) => {
  const board = await leaderboard(req.params.id);
  if (!board) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(board);
});

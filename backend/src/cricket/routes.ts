import { rateLimit } from "express-rate-limit";
import express from "express";
import { z } from "zod";
import { analysisHistory } from "../ai/history.ts";
import { ask } from "../ai/ask.ts";
import { chat } from "../chat/routes.ts";
import { predictions } from "../predictions/routes.ts";
import { push } from "../push/routes.ts";
import { staleMs } from "../live/status.ts";
import { parseSince } from "./cursor.ts";
import { authenticate, requireAdmin } from "../auth/sessions.ts";
import { advance, ballsSince, listMatches, matchCentre, snapshot } from "./matches.ts";

export const matches = express.Router();
matches.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

matches.use(predictions);
matches.use(chat);
matches.use(push);

matches.get("/", async (_req, res) => {
  res.json(await listMatches());
});

matches.get("/:id/centre", async (req, res) => {
  const centre = await matchCentre(req.params.id);
  if (!centre) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  const automatic = process.env.SIMULATOR !== "off" &&
    centre.id === (process.env.SIMULATOR_MATCH_ID ?? "demo");
  // The browser can judge stale history without trusting its own wall clock.
  res.json({ ...centre, liveClock: automatic ? { now: Date.now(), staleMs } : null });
});

matches.get("/:id/balls", async (req, res) => {
  const since = parseSince(req.query.since);
  if (since === null) {
    res.status(400).json({ error: "since must be a non-negative 32-bit integer" });
    return;
  }
  const balls = await ballsSince(req.params.id, since);
  if (!balls) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json({ balls });
});

matches.get("/:id/analysis", async (req, res) => {
  const through = req.query.through === undefined ? undefined : parseSince(req.query.through);
  if (through === null) {
    res.status(400).json({ error: "Invalid analysis cursor" });
    return;
  }
  const history = await analysisHistory(req.params.id, through);
  if (!history) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(history);
});

const questionBody = z.object({ question: z.string().trim().min(1).max(300) });
const askLimit = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false,
  message: { error: "Too many match questions. Try again in a minute." },
});

matches.post("/:id/ask", askLimit, express.json({ limit: "4kb" }), async (req, res) => {
  const parsed = questionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a question of 1–300 characters" });
    return;
  }
  const match = await snapshot(String(req.params.id));
  if (!match) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  // Release the repeatable-read snapshot before any model work.
  const { answer, source } = await ask(match, parsed.data.question);
  res.set("X-Answer-Source", source);
  res.set("X-Match-Seq", String(match.lastSeq));
  res.json({ answer });
});

matches.post("/:id/simulate", authenticate, requireAdmin, async (req, res) => {
  const ball = await advance(String(req.params.id), "admin");
  if (!ball) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(ball);
});

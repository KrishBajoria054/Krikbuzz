import { chat } from "../chat/routes.ts";
import { predictions } from "../predictions/routes.ts";
import { parseSince } from "./cursor.ts";
import { Router } from "express";
import { authenticate, requireAdmin } from "../auth/sessions.ts";
import { advance, ballsSince, listMatches } from "./matches.ts";

export const matches = Router();
matches.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

matches.use(predictions);
matches.use(chat);

matches.get("/", async (_req, res) => {
  res.json(await listMatches());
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

matches.post("/:id/simulate", authenticate, requireAdmin, async (req, res) => {
  const ball = await advance(String(req.params.id), "admin");
  if (!ball) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(ball);
});

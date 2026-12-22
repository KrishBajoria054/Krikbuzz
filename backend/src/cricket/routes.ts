import { Router } from "express";
import { authenticate, requireAdmin } from "../auth/sessions.ts";
import { advance, ballsSince, listMatches } from "./matches.ts";

export const matches = Router();
matches.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

matches.get("/", async (_req, res) => {
  res.json(await listMatches());
});

matches.get("/:id/balls", async (req, res) => {
  const raw = req.query.since ?? "0";
  if (typeof raw !== "string" || !/^\d+$/.test(raw) || Number(raw) > 2147483647) {
    res.status(400).json({ error: "since must be a non-negative 32-bit integer" });
    return;
  }
  const balls = await ballsSince(req.params.id, Number(raw));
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

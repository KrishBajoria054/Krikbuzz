import { Router } from "express";
import { parseSince } from "../cricket/cursor.ts";
import { history } from "./store.ts";

export const chat = Router();

chat.get("/:id/chat", async (req, res) => {
  const before = req.query.before === undefined ? undefined : parseSince(req.query.before);
  if (before === null || before === 0) {
    res.status(400).json({ error: "before must be a positive message ID" });
    return;
  }
  const page = await history(req.params.id, before);
  if (!page) {
    res.status(404).json({ error: "Match not found" });
    return;
  }
  res.json(page);
});

import { json, Router, type Response } from "express";
import { z } from "zod";
import { authenticate } from "../auth/sessions.ts";
import { getDatabase } from "../db.ts";
import { chatEvents } from "./events.ts";
import { moderate } from "./moderation.ts";
import { parseSince } from "../cricket/cursor.ts";
import { history, retryAfter, saveApproved } from "./store.ts";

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

const content = z.object({
  text: z.string().trim().min(1).max(500).regex(/^[^\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+$/u).refine(text => /[^\s\p{Cf}]/u.test(text)),
});

function limited(res: Response, seconds: number) {
  res.set("Retry-After", String(seconds));
  res.status(429).json({ error: "Five messages per ten seconds", retryAfter: seconds });
}

chat.post("/:id/chat", authenticate, json({ limit: "8kb" }), async (req, res) => {
  const parsed = content.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Send one line of text (1–500 characters)" });
    return;
  }
  const matchId = String(req.params.id);
  const userId = res.locals.auth.user.id;
  const { text } = parsed.data;
  const match = await getDatabase().match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    res.status(404).json({ error: "Match not found" });
    return;
  }

  // Check cheaply first. The transaction checks again after moderation, since
  // another tab could have used the last slot while the model was running.
  const seconds = await retryAfter(userId);
  if (seconds) return limited(res, seconds);

  let allowed: boolean;
  try {
    allowed = await moderate(text);
  } catch {
    res.status(503).json({ error: "Moderation temporarily unavailable. Try again shortly." });
    return;
  }
  if (!allowed) {
    res.status(422).json({ error: "Please keep the chat respectful." });
    return;
  }

  const result = await saveApproved(matchId, userId, text);
  if (result.status === 401) {
    res.status(401).json({ error: "Session no longer valid" });
    return;
  }
  if (result.status === 429) return limited(res, result.seconds);
  chatEvents.emit("message", result.message);
  res.status(201).json({ message: result.message });
});

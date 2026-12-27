import { ECDH } from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { getDatabase } from "../db.ts";
import { pushConfig } from "./config.ts";

// Only send to browser push services. An arbitrary URL here would let a
// subscriber choose destinations on the server's private network.
function provider(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password ||
      url.hash || url.pathname === "/" || value !== url.href) return false;
  const host = url.hostname;
  return host === "fcm.googleapis.com" ||
    host === "updates.push.services.mozilla.com" ||
    host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
}

const subscription = z.object({
  endpoint: z.string().max(2048).refine(provider),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^B[\w-]{86}$/).refine(key => {
      try {
        const point = Buffer.from(key, "base64url");
        return point.length === 65 && point[0] === 4 && !!ECDH.convertKey(point, "prime256v1");
      } catch { return false; }
    }),
  }),
});

export const push = express.Router();
push.get("/:id/push", (_req, res) => {
  res.json({ publicKey: pushConfig()?.publicKey ?? null });
});

const limit = rateLimit({ windowMs: 60_000, limit: 120, legacyHeaders: false, standardHeaders: "draft-7" });
const json = express.json({ limit: "4kb" });
push.post("/:id/push", limit, json, async (req, res) => {
  if (!pushConfig()) return res.status(503).json({ error: "Wicket alerts are unavailable." });
  const parsed = subscription.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Unsupported push subscription." });
  const db = getDatabase();
  const matchId = String(req.params.id);
  const { endpoint, keys } = parsed.data;
  const match = await db.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
  if (!match) return res.status(404).json({ error: "Match not found" });
  // A repeated enable must never rewind a cursor or replace another browser's keys.
  await db.wicketSubscription.createMany({
    data: [{ matchId, endpoint, ...keys, lastSeq: match.lastSeq }], skipDuplicates: true,
  });
  const found = await db.wicketSubscription.findFirst({
    where: { matchId, endpoint, ...keys }, select: { id: true },
  });
  if (!found) return res.status(409).json({ error: "Subscription changed. Turn alerts off and retry." });
  res.sendStatus(204);
});

push.delete("/:id/push", limit, json, async (req, res) => {
  const parsed = subscription.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid push subscription." });
  const { endpoint, keys } = parsed.data;
  await getDatabase().wicketSubscription.deleteMany({
    where: { matchId: String(req.params.id), endpoint, ...keys },
  });
  res.sendStatus(204);
});

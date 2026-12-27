import type { Express } from "express";
import { getDatabase } from "../db.ts";

export type Broker = {
  isReady(): boolean;
  workerAge(): number | null;
};

// Allow two delivery intervals or three heartbeat periods. APIs can serve saved
// scores when the shared worker is down, so never gate API startup on it.
export const staleMs = 6000;

export function installStatus(app: Express) {
  const monitor: { broker?: Broker; localWorker?: boolean } = {};

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await getDatabase().user.findFirst({ select: { id: true } });
      if (!monitor.broker || monitor.broker.isReady()) {
        res.json({ status: "ready" });
        return;
      }
    } catch {
      // Never expose database errors or connection details.
    }
    res.status(503).json({ status: "unavailable" });
  });

  app.get("/api/live-status", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const matchId = process.env.SIMULATOR_MATCH_ID ?? "demo";
    const { broker, localWorker } = monitor;
    const redis = !broker ? "disabled" : broker.isReady() ? "ready" : "unavailable";
    const workerAgeMs = broker?.workerAge() ?? null;
    const worker = localWorker ? "local" : redis !== "ready" ? "unknown"
      : workerAgeMs === null || workerAgeMs >= staleMs ? "missing" : "healthy";
    const automatic = process.env.SIMULATOR !== "off";
    try {
      const [ball, previous] = await getDatabase().ball.findMany({
        where: { matchId }, orderBy: { seq: "desc" }, take: 2, select: { seq: true, createdAt: true },
      });
      const ballAgeMs = ball ? Math.max(0, Date.now() - ball.createdAt.getTime()) : null;
      const lastGapMs = previous ? ball.createdAt.getTime() - previous.createdAt.getTime() : null;
      const stale = automatic && (ballAgeMs === null || ballAgeMs >= staleMs);
      const degraded = stale || redis === "unavailable" || worker === "missing" || worker === "unknown";
      res.status(degraded ? 503 : 200).json({
        status: degraded ? "degraded" : "ok", matchId, redis, worker, workerAgeMs,
        feed: !automatic ? "manual" : stale ? "stale" : "live",
        lastSeq: ball?.seq ?? 0, ballAgeMs, lastGapMs,
        overdue: automatic && (ballAgeMs === null || ballAgeMs > 3000),
      });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  return monitor;
}

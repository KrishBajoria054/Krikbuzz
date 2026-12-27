import { sendNotification, type PushSubscription } from "web-push";
import { overs } from "../cricket/innings.ts";
import { getDatabase } from "../db.ts";
import { pushConfig } from "./config.ts";

type Send = (device: PushSubscription, payload: string) => Promise<unknown>;
const freshness = 60_000;

// The committed ball log is also our recovery source for simulator and admin
// wickets. A worker can restart without relying on Redis to retain events.
export async function sendWickets(matchId: string, send: Send) {
  const db = getDatabase();
  const batch = await db.wicketSubscription.findMany({
    where: { matchId }, orderBy: { lastSeq: "asc" }, take: 12,
    select: { id: true, lastSeq: true },
  });
  if (!batch.length) return 0;
  const ball = await db.ball.findFirst({
    where: {
      matchId, isWicket: true, seq: { gt: batch[0].lastSeq },
      createdAt: { gt: new Date(Date.now() - freshness) },
    },
    orderBy: { seq: "asc" },
    select: {
      seq: true, striker: { select: { name: true } }, bowler: { select: { name: true } },
      period: { select: { battingId: true } }, totalRuns: true, totalWickets: true, legalBalls: true,
    },
  });
  if (!ball) return 0;

  // Claim before network I/O. Concurrent workers cannot claim the same wicket
  // for a device. A crash after the claim can cost an alert, never a delivery.
  const devices = await db.wicketSubscription.updateManyAndReturn({
    where: { id: { in: batch.map(row => row.id) }, lastSeq: { lt: ball.seq } },
    data: { lastSeq: ball.seq },
  });
  const score = ball.period.battingId + " " + ball.totalRuns + "/" + ball.totalWickets;
  const payload = JSON.stringify({
    type: "wicket", matchId, seq: ball.seq,
    title: "Wicket! " + ball.striker.name + " is out",
    body: score + " after " + overs(ball.legalBalls) + " overs · " + ball.bowler.name + " takes the wicket.",
  });
  await Promise.all(devices.map(async ({ id, endpoint, auth, p256dh }) => {
    try {
      await send({ endpoint, keys: { auth, p256dh } }, payload);
    } catch (error) {
      const code = (error as { statusCode?: number })?.statusCode;
      if (code === 404 || code === 410) {
        await db.wicketSubscription.deleteMany({ where: { id } });
      } else {
        // Provider errors can contain sensitive subscription URLs.
        console.error("Wicket push failed", code ?? "transport error");
      }
    }
  }));
  return devices.length;
}

export function startWicketPush(matchId = "demo") {
  const vapidDetails = pushConfig();
  if (!vapidDetails) return;
  const send: Send = (device, payload) => sendNotification(device, payload, {
    vapidDetails, TTL: 60, urgency: "high", timeout: 4000,
  });
  let stopped = false;
  let timer: NodeJS.Timeout;
  async function tick() {
    let count = 0;
    try {
      count = await sendWickets(matchId, send);
    } catch {
      console.error("Wicket alert scan failed");
    }
    if (!stopped) timer = setTimeout(() => { pending = tick(); }, count ? 0 : 1000);
  }
  let pending = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}

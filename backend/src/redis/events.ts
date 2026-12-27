import { staleMs } from "../live/status.ts";
import { randomUUID } from "node:crypto";
import { analysis, type Update } from "../ai/worker.ts";
import { chatEvents } from "../chat/events.ts";
import type { Message } from "../chat/store.ts";
import { deliveries, type Delivery } from "../cricket/matches.ts";
import { createRedisConnections } from "./client.ts";
import { decodeEvent, type MatchEvent } from "./protocol.ts";

// Producers emit only after commit. Incoming messages go directly to the hub
// or analysis queue, never back to the publishing EventEmitters.
export function matchEvents(url: string, role: "api" | "worker",
  receive: (message: MatchEvent) => void, refresh?: () => void) {
  const redis = createRedisConnections(url, staleMs + 2000);
  const origin = randomUUID();
  const prefix = process.env.REDIS_PREFIX || "krikbuzz";
  const workerChannel = prefix + ":worker:v1";
  const chatChannel = prefix + ":chat:v1";
  const channels = role === "api" ? [workerChannel, chatChannel] : [workerChannel];

  // A successful TCP connect alone doesn't prove subscriptions are working.
  // Use a separate channel on the same client pair so checks never enter a room.
  const pulseChannel = prefix + ":pulse:v1:" + (process.env.SIMULATOR_MATCH_ID ?? "demo");
  let verify!: () => void;
  const verified = new Promise<void>(resolve => { verify = resolve; });
  let timer: NodeJS.Timeout | undefined;
  let lastEcho: number | undefined;
  let lastWorker: number | undefined;
  let pending = "";
  let recovering = false;
  let closed = false;

  function isReady() {
    return !closed && redis.publisher.isReady && redis.subscriber.isReady &&
      lastEcho !== undefined && performance.now() - lastEcho < staleMs;
  }

  function interrupted() {
    // Fans may already be connected during a cold-start Redis outage.
    recovering = true;
    pending = "";
    lastEcho = undefined;
    lastWorker = undefined;
  }
  for (const client of [redis.publisher, redis.subscriber]) {
    client.on("reconnecting", interrupted);
  }

  function pulse() {
    if (closed || !redis.publisher.isReady || !redis.subscriber.isReady) return;
    if (lastEcho !== undefined && !isReady()) interrupted();
    pending = role + ":" + randomUUID() + (recovering ? ":resync" : "");
    void redis.publisher.publish(pulseChannel, pending).catch(interrupted);
  }

  function onPulse(message: string) {
    if (!/^(worker|api):[a-f0-9-]{36}(:resync)?$/.test(message)) return;
    if (message.startsWith("worker:")) lastWorker = performance.now();
    if (message.endsWith(":resync")) refresh?.();
    if (message !== pending) return;
    lastEcho = performance.now();
    recovering = false;
    verify();
  }

  function publish(channel: string, message: object) {
    void redis.publisher.publish(channel, JSON.stringify({ origin, event: message }))
      .catch(() => {
        interrupted();
        console.error("Redis publish failed. Committed data remains in PostgreSQL.");
      });
  }

  function incoming(raw: string, channel: string) {
    const message = decodeEvent(raw, channel === chatChannel ? "chat" : "worker", origin);
    if (message) receive(message);
  }

  const ball = (delivery: Delivery) => publish(workerChannel, delivery);
  const settled = (matchId: string) => publish(workerChannel, { type: "settled", matchId });
  const commentary = (update: Update) => publish(workerChannel, { type: "commentary", ...update });
  const chat = (message: Message) => publish(chatChannel, { type: "chat", ...message });

  deliveries.on("ball", ball);
  deliveries.on("settled", settled);
  analysis.on("commentary", commentary);
  if (role === "api") chatEvents.on("message", chat);
  const ready = redis.connect().then(async () => {
    await redis.subscriber.subscribe(channels, incoming);
    await redis.subscriber.subscribe(pulseChannel, onPulse);
    if (closed) return;
    pulse();
    timer = setInterval(pulse, 2000);
    timer.unref();
    await verified;
  });

  return {
    ready, isReady,
    workerAge: () => lastWorker === undefined ? null : Math.round(performance.now() - lastWorker),
    close() {
      closed = true;
      clearInterval(timer);
      deliveries.off("ball", ball);
      deliveries.off("settled", settled);
      analysis.off("commentary", commentary);
      chatEvents.off("message", chat);
      redis.close();
    },
  };
}

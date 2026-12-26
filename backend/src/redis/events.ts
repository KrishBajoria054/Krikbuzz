import { randomUUID } from "node:crypto";
import { analysis, type Update } from "../ai/worker.ts";
import { chatEvents } from "../chat/events.ts";
import type { Message } from "../chat/store.ts";
import { deliveries, type Delivery } from "../cricket/matches.ts";
import { createRedisConnections } from "./client.ts";
import { decodeEvent, type MatchEvent } from "./protocol.ts";

// Producers emit only after commit. Incoming messages go directly to the hub
// or analysis queue, never back to the publishing EventEmitters.
export function matchEvents(url: string, role: "api" | "worker", receive: (message: MatchEvent) => void) {
  const redis = createRedisConnections(url);
  const origin = randomUUID();
  const prefix = process.env.REDIS_PREFIX || "krikbuzz";
  const workerChannel = prefix + ":worker:v1";
  const chatChannel = prefix + ":chat:v1";
  const channels = role === "api" ? [workerChannel, chatChannel] : [workerChannel];

  function publish(channel: string, message: object) {
    void redis.publisher.publish(channel, JSON.stringify({ origin, event: message }))
      .catch(() => console.error("Redis publish failed. Committed data remains in PostgreSQL."));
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
  const ready = redis.connect().then(() => redis.subscriber.subscribe(channels, incoming));

  return {
    ready,
    close() {
      deliveries.off("ball", ball);
      deliveries.off("settled", settled);
      analysis.off("commentary", commentary);
      chatEvents.off("message", chat);
      redis.close();
    },
  };
}

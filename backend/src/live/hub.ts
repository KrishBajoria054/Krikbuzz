import type { MatchEvent } from "../redis/protocol.ts";
import { analysis, type Update } from "../ai/worker.ts";
import { chatEvents } from "../chat/events.ts";
import type { Message } from "../chat/store.ts";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { deliveries, type Delivery } from "../cricket/matches.ts";
import { leaderboard } from "../predictions/leaderboard.ts";
import { parseSince } from "../cricket/cursor.ts";
import { createPageReader, subscribe } from "./subscription.ts";

type Fan = {
  socket: WebSocket;
  receive: ReturnType<typeof subscribe>["receive"];
  receiveBoard: ReturnType<typeof subscribe>["receiveBoard"];
  receiveChat: ReturnType<typeof subscribe>["receiveChat"];
  receiveAnalysis: ReturnType<typeof subscribe>["receiveAnalysis"];
  alive: boolean;
};

export function attachHub(server: Server, heartbeatMs = 30_000) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const readPage = createPageReader();
  const rooms = new Map<string, { fans: Set<Fan>; chatIds: Set<number> }>();

  function broadcast(ball: Delivery | Extract<MatchEvent, { type: "ball" }>) {
    const room = rooms.get(ball.matchId);
    if (!room) return;
    const frame = { seq: ball.seq, text: JSON.stringify(ball) };
    for (const fan of room.fans) fan.receive(frame);
  }
  function refreshLeaderboard(id: string) {
    const room = rooms.get(id);
    if (!room) return;
    // Build one bounded snapshot per settlement, independent of the fan count.
    void leaderboard(id, 50).then(board => {
      if (!board) return;
      const frame = { seq: board.asOfSeq, text: JSON.stringify({ type: "leaderboard", ...board }) };
      for (const fan of room.fans) fan.receiveBoard(frame);
    }).catch(() => console.error("Leaderboard refresh failed"));
  }

  function broadcastChat(message: Message | Extract<MatchEvent, { type: "chat" }>) {
    const room = rooms.get(message.matchId);
    if (!room || room.chatIds.has(message.id)) return;
    // Two APIs can publish adjacent IDs out of order. Track membership, not a
    // high-water mark, and release the bounded cache with the match room.
    room.chatIds.add(message.id);
    if (room.chatIds.size > 128) room.chatIds.delete(room.chatIds.values().next().value!);
    const text = JSON.stringify({ type: "chat", ...message });
    for (const fan of room.fans) fan.receiveChat(text);
  }

  function broadcastAnalysis(update: Update) {
    const room = rooms.get(update.matchId);
    if (!room) return;
    const frame = { seq: update.ballSeq, text: JSON.stringify({ type: "commentary", ...update }) };
    for (const fan of room.fans) fan.receiveAnalysis(frame);
  }

  analysis.on("commentary", broadcastAnalysis);
  chatEvents.on("message", broadcastChat);
  deliveries.on("ball", broadcast);
  deliveries.on("settled", refreshLeaderboard);

  server.on("upgrade", (req, socket, head) => {
    const url = URL.parse(req.url ?? "", "http://localhost");
    const id = url?.searchParams.get("matchId");
    const cursors = url?.searchParams.getAll("since") ?? [];
    const since = parseSince(cursors[0]);
    if (url?.pathname !== "/ws") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    if (!id || url.searchParams.getAll("matchId").length !== 1 || id.length > 128 || id.includes("\0") || cursors.length > 1 || since === null) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }

    wss.handleUpgrade(req, socket, head, ws => {
      const { receive, receiveBoard, receiveChat, receiveAnalysis, replay } = subscribe(ws, id, since, readPage);
      const fan: Fan = { socket: ws, receive, receiveBoard, receiveChat, receiveAnalysis, alive: true };
      const room = rooms.get(id) ?? { fans: new Set<Fan>(), chatIds: new Set<number>() };
      room.fans.add(fan);
      rooms.set(id, room);
      ws.on("close", () => {
        room.fans.delete(fan);
        if (room.fans.size === 0) rooms.delete(id);
      });
      ws.on("error", () => ws.terminate());
      ws.on("pong", () => { fan.alive = true; });
      ws.on("message", () => ws.close(1008, "Score feed is read-only"));
      // Join first so a commit during the initial read cannot be missed.
      void replay();
    });
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const fan of room.fans) {
        if (!fan.alive) {
          fan.socket.terminate();
        } else if (fan.socket.readyState === WebSocket.OPEN) {
          fan.alive = false;
          fan.socket.ping();
        }
      }
    }
  }, heartbeatMs);
  heartbeat.unref();

  server.once("close", () => {
    clearInterval(heartbeat);
    analysis.off("commentary", broadcastAnalysis);
    chatEvents.off("message", broadcastChat);
    deliveries.off("ball", broadcast);
    deliveries.off("settled", refreshLeaderboard);
    wss.close();
  });

  function receive(message: MatchEvent) {
    switch (message.type) {
      case "ball": return broadcast(message);
      case "chat": return broadcastChat(message);
      case "commentary": return broadcastAnalysis(message);
      case "settled": return refreshLeaderboard(message.matchId);
    }
  }
  return { receive };
}

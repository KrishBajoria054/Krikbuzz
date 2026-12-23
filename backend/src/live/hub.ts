import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { deliveries, type Delivery } from "../cricket/matches.ts";
import { parseSince } from "../cricket/cursor.ts";
import { getDatabase } from "../db.ts";

type Fan = {
  socket: WebSocket;
  cursor: number;
  alive: boolean;
};

const maxQueuedBytes = 512 * 1024;

function send(fan: Fan, seq: number, frame: string) {
  if (fan.socket.readyState !== WebSocket.OPEN || seq <= fan.cursor) return;
  if (fan.socket.bufferedAmount + Buffer.byteLength(frame) > maxQueuedBytes) {
    fan.socket.close(1013, "Reconnect from your last processed sequence");
    return;
  }
  fan.socket.send(frame);
  fan.cursor = seq;
}

async function lookup(id: string) {
  return getDatabase().match.findUnique({ where: { id }, select: { lastSeq: true } });
}

export function attachHub(server: Server, heartbeatMs = 30_000) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const rooms = new Map<string, Set<Fan>>();

  function broadcast(ball: Delivery) {
    const room = rooms.get(ball.matchId);
    if (!room) return;
    const frame = JSON.stringify(ball);
    for (const fan of room) send(fan, ball.seq, frame);
  }
  deliveries.on("ball", broadcast);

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
      const fan: Fan = { socket: ws, cursor: since, alive: true };
      const room = rooms.get(id) ?? new Set<Fan>();
      room.add(fan);
      rooms.set(id, room);
      ws.on("close", () => {
        room.delete(fan);
        if (room.size === 0) rooms.delete(id);
      });
      ws.on("error", () => ws.terminate());
      ws.on("pong", () => { fan.alive = true; });
      ws.on("message", () => ws.close(1008, "Score feed is read-only"));
      void lookup(id)
        .then(match => {
          if (!match) ws.close(1008, "Unknown match");
        })
        .catch(() => ws.close(1011, "Match unavailable"));
    });
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const fan of room) {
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
    deliveries.off("ball", broadcast);
    wss.close();
  });
}

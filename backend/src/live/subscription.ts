import { setImmediate as nextTurn, setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";
import { ballsSince } from "../cricket/matches.ts";

const pageSize = 128;
const maxQueuedBytes = 512 * 1024;
type Frame = { seq: number; text: string };
type Page = Frame[] | null;
type ReadPage = (id: string, since: number) => Promise<Page>;

// Batch identical requests in the same turn. Stop sharing BEFORE starting the
// query. A later joiner might have missed a live commit newer than its snapshot.
export function createPageReader(): ReadPage {
  const pending = new Map<string, Promise<Page>>();
  return (id, since) => {
    const key = JSON.stringify([id, since]);
    const existing = pending.get(key);
    if (existing) return existing;
    const page = nextTurn().then(async () => {
      pending.delete(key);
      const balls = await ballsSince(id, since, pageSize);
      return balls?.map(ball => ({ seq: ball.seq, text: JSON.stringify(ball) })) ?? null;
    });
    pending.set(key, page);
    return page;
  };
}

export function subscribe(socket: WebSocket, id: string, since: number, read: ReadPage) {
  let cursor = since;
  let through = since;
  let replaying = false;

  let pendingSync: Frame | undefined;
  function receiveSync(frame: Frame) {
    if (frame.seq > cursor) pendingSync = frame;
    else write(frame.text);
  }

  let pendingBoard: Frame | undefined;
  let latestBoard = -1;

  function write(text: string) {
    if (socket.readyState !== WebSocket.OPEN) return false;
    if (socket.bufferedAmount + Buffer.byteLength(text) > maxQueuedBytes) {
      socket.close(1013, "Reconnect from your last processed sequence");
      return false;
    }
    socket.send(text);
    return true;
  }

  // Keep just the newest snapshot. It must follow the closing delivery, and
  // never change the cursor that identifies the next ball to replay.
  function receiveBoard(frame: Frame) {
    if (frame.seq <= latestBoard) return;
    latestBoard = frame.seq;
    if (frame.seq > cursor) {
      pendingBoard = frame;
    } else {
      write(frame.text);
    }
  }

  // A commentary update can race an in-progress replay. Keep the update
  // behind its delivery, and bound memory even on a stalled connection.
  const annotations = new Map<number, string>();
  function receiveAnalysis(frame: Frame) {
    if (frame.seq <= cursor) write(frame.text);
    else if (annotations.size < 128) annotations.set(frame.seq, frame.text);
    else socket.close(1013, "Replay commentary from history");
  }

  function send(frame: Frame) {
    if (!write(frame.text)) return false;
    cursor = frame.seq;
    const annotation = annotations.get(cursor);
    if (annotation) {
      annotations.delete(cursor);
      if (!write(annotation)) return false;
    }
    if (pendingSync && pendingSync.seq <= cursor) {
      if (!write(pendingSync.text)) return false;
      pendingSync = undefined;
    }
    if (!pendingBoard || pendingBoard.seq > cursor) return true;
    const board = pendingBoard;
    pendingBoard = undefined;
    return write(board.text);
  }

  async function replay() {
    replaying = true;
    let stalledSince = 0;
    try {
      while (socket.readyState === WebSocket.OPEN) {
        // Pace historical reads for a slow receiver without delaying other fans.
        if (socket.bufferedAmount > maxQueuedBytes / 2) {
          stalledSince ||= Date.now();
          if (Date.now() - stalledSince > 5000) {
            socket.close(1013, "Replay stalled");
            return;
          }
          await wait(25);
          continue;
        }
        stalledSince = 0;
        const page = await read(id, cursor);
        if (socket.readyState !== WebSocket.OPEN) return;
        if (!page) {
          socket.close(1008, "Unknown match");
          return;
        }
        for (const frame of page) {
          if (frame.seq !== cursor + 1) throw new Error("Non-contiguous history");
          if (!send(frame)) return;
        }
        // No await between this comparison and returning to live mode. If a
        // commit arrived during the read, through tells us to read again.
        if (page.length < pageSize && cursor >= through) return;
      }
    } catch {
      socket.close(1011, "Replay unavailable");
    } finally {
      replaying = false;
    }
  }

  // A database watermark can reveal a missed last ball even when no new
  // broadcast arrives. Join the existing replay instead of racing a second one.
  function catchUp(seq: number) {
    if (seq <= cursor || socket.readyState !== WebSocket.OPEN) return false;
    through = Math.max(through, seq);
    if (replaying) return false;
    void replay();
    return true;
  }

  function receive(frame: Frame) {
    if (socket.readyState !== WebSocket.OPEN || frame.seq <= cursor) return;
    if (replaying || frame.seq !== cursor + 1) return catchUp(frame.seq);
    send(frame);
  }

  return { receive, receiveBoard, receiveChat: write, receiveAnalysis, receiveSync, catchUp, replay };
}

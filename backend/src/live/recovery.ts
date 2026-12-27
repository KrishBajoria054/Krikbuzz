import { getDatabase } from "../db.ts";
import { analysisHistory } from "../ai/history.ts";
import { history } from "../chat/store.ts";
import { leaderboard } from "../predictions/leaderboard.ts";
import type { subscribe } from "./subscription.ts";

type Receiver = Pick<ReturnType<typeof subscribe>, "catchUp" | "receiveSync">;
export type Room<T extends Receiver> = {
  fans: Set<T>;
  chatIds: Set<number>;
  previousHead?: number;
  checkedHead?: number;
  refresh?: boolean;
  refreshing?: boolean;
};

// Read each secondary view once for the room. The client merges these bounded
// snapshots by ID/sequence so a slow read cannot undo a newer live update.
async function restoreViews(id: string, room: Room<Receiver>, through: number) {
  room.refreshing = true;
  room.refresh = false;
  try {
    const [analysis, chat, board] = await Promise.all([
      analysisHistory(id, through), history(id), leaderboard(id, 50),
    ]);
    if (!analysis || !chat || !board) return;
    const text = JSON.stringify({ type: "sync", matchId: id, through,
      ...analysis, messages: chat.messages, board });
    for (const fan of room.fans) fan.receiveSync({ seq: through, text });
  } catch {
    room.refresh = true;
    console.error("Match view recovery deferred");
  } finally {
    room.refreshing = false;
  }
}

export function watchRooms(rooms: Map<string, Room<Receiver>>) {
  let checking = false;
  let failed = false;

  async function check() {
    if (checking || !rooms.size) return;
    checking = true;
    try {
      // One indexed, batched read per active hub, independent of fan count.
      const heads = await getDatabase().match.findMany({
        where: { id: { in: [...rooms.keys()] } }, select: { id: true, lastSeq: true },
      });
      for (const { id, lastSeq } of heads) {
        const room = rooms.get(id);
        if (!room) continue;
        // Give Pub/Sub one sampling interval to deliver a just-committed ball.
        const confirmed = Math.min(room.previousHead ?? 0, lastSeq);
        room.previousHead = lastSeq;
        // New fans always start their own replay. Existing fans only need
        // another comparison when the confirmed database cursor advances.
        if (confirmed > (room.checkedHead ?? 0)) {
          room.checkedHead = confirmed;
          for (const fan of room.fans) {
            if (fan.catchUp(confirmed)) room.refresh = true;
          }
        }
        if (room.refresh && !room.refreshing) void restoreViews(id, room, lastSeq);
      }
      failed = false;
    } catch {
      if (!failed) console.error("Match cursor check unavailable. Retrying.");
      failed = true;
    } finally {
      checking = false;
    }
  }

  const timer = setInterval(check, 400);
  timer.unref();
  return {
    refresh() {
      for (const room of rooms.values()) room.refresh = true;
    },
    stop() { clearInterval(timer); },
  };
}

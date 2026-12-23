import assert from "node:assert/strict";
import { test } from "node:test";
import { WebSocket } from "ws";
import { subscribe } from "../dist/live/subscription.js";

function fakeSocket() {
  return {
    readyState: WebSocket.OPEN, bufferedAmount: 0, frames: [],
    send(text) { const msg = JSON.parse(text); this.frames.push(msg.seq ?? msg.type); },
    close(code) { this.code = code; this.readyState = WebSocket.CLOSED; },
  };
}
const frame = seq => ({ seq, text: JSON.stringify({ seq }) });

test("a commit during a historical read is delivered exactly once and in order", async () => {
  const socket = fakeSocket();
  const pending = Promise.withResolvers();
  const reads = [];
  const stream = subscribe(socket, "demo", 40, async (_, since) => {
    reads.push(since);
    return since === 40 ? pending.promise : [frame(43), frame(44)];
  });
  const catchup = stream.replay();
  stream.receive(frame(44));
  stream.receive(frame(43));
  assert.deepEqual(socket.frames, []);
  pending.resolve([frame(41), frame(42)]);
  await catchup;
  stream.receive(frame(44));
  stream.receive(frame(45));
  assert.deepEqual(reads, [40,42]);
  assert.deepEqual(socket.frames, [41,42,43,44,45]);
});

test("a full page, overlapping live notification and a slow socket stay bounded", async () => {
  const socket = fakeSocket();
  const stream = subscribe(socket, "demo", 0, async (_, since) => {
    if (!since) return Array.from({ length: 128 }, (_, i) => frame(i + 1));
    return [frame(129)];
  });
  const catchup = stream.replay();
  stream.receive(frame(129));
  await catchup;
  assert.deepEqual(socket.frames, Array.from({ length: 129 }, (_, i) => i + 1));
  socket.bufferedAmount = 512 * 1024;
  stream.receive(frame(130));
  assert.equal(socket.code, 1013);
  assert.equal(socket.frames.length, 129);
});

test("missing history closes the stream without skipping forward", async () => {
  const socket = fakeSocket();
  const stream = subscribe(socket, "demo", 40, async () => [frame(42)]);
  await stream.replay();
  assert.equal(socket.code, 1011);
  assert.deepEqual(socket.frames, []);
});

test("leaderboard waits for the scoring ball and never moves the replay cursor", async () => {
  const socket = fakeSocket();
  const stream = subscribe(socket, "demo", 10, async () => [frame(11), frame(12)]);
  const replay = stream.replay();
  const board = seq => ({ seq, text: JSON.stringify({ type: "leaderboard", asOfSeq: seq }) });
  stream.receiveBoard(board(12));
  stream.receiveBoard(board(11));
  assert.deepEqual(socket.frames, []);
  await replay;
  stream.receiveBoard(board(12));
  stream.receive(frame(13));
  assert.deepEqual(socket.frames, [11,12,"leaderboard",13]);
});

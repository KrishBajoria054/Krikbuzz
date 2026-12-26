import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { decodeEvent } from "../dist/redis/protocol.js";

test("Redis rejects echoes, malformed events and payloads on the wrong channel", () => {
  const local = randomUUID();
  const chat = {
    type: "chat", id: 1, matchId: "demo", user: { id: randomUUID(), name: "Fan" },
    text: "Four!", createdAt: new Date().toISOString(),
  };
  const encode = (event, origin = randomUUID()) => JSON.stringify({ origin, event });
  assert.deepEqual(decodeEvent(encode(chat), "chat", local), chat);
  assert.equal(decodeEvent(encode(chat, local), "chat", local), undefined);
  assert.equal(decodeEvent(encode(chat), "worker", local), undefined);
  assert.equal(decodeEvent(encode({ type: "settled", matchId: "demo" }), "chat", local), undefined);
  assert.equal(decodeEvent("invalid", "chat", local), undefined);
  for (const overrides of [{ id: 0 }, { text: " " }, { text: "one\ntwo" }, { user: null },
    { createdAt: "yesterday" }, { user: { ...chat.user, email: "private" } }, { token: "private" }]) {
    assert.equal(decodeEvent(encode({ ...chat, ...overrides }), "chat", local), undefined);
  }
});

test("a commentary patch cannot carry a recap for a different match or sequence", () => {
  const local = randomUUID();
  const summary = {
    matchId: "demo", gameNumber: 1, innings: 1, ballSeq: 42, summary: "End of innings",
    highlights: ["a", "b", "c"], source: "model",
  };
  function decode(overrides) {
    return decodeEvent(JSON.stringify({ origin: randomUUID(), event: {
      type: "commentary", matchId: "demo", ballSeq: 42, commentary: "Six!",
      commentarySource: "model", inningsSummary: { ...summary, ...overrides },
    } }), "worker", local);
  }
  assert.deepEqual(decode({}).inningsSummary, summary);
  for (const overrides of [{ matchId: "other" }, { ballSeq: 41 }, { highlights: [] }]) {
    assert.equal(decode(overrides), undefined);
  }
});

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { retryAfter, saveApproved } from "../../dist/chat/store.js";
import { startApi } from "../api.js";
import { testMatch } from "./match-fixture.js";
import { signup } from "./fan-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

test("parallel sends across matches share five slots and only expired slots reopen", async t => {
  const api = await startApi(t);
  const ids = [await testMatch(t), await testMatch(t)];
  const { user } = await signup(t, api);
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    saveApproved(ids[i % 2], user.id, "Shot " + i)));
  assert.equal(results.filter(r => r.status === 201).length, 5);
  assert.equal(results.filter(r => r.status === 429 && r.seconds > 0 && r.seconds <= 10).length, 5);
  const where = { userId: user.id };
  assert.equal(await db.chatMessage.count({ where }), 5);
  const oldest = await db.chatMessage.findFirstOrThrow({ where, orderBy: { id: "asc" } });
  await db.chatMessage.update({ where: { id: oldest.id }, data: { createdAt: new Date(0) } });
  assert.equal(await retryAfter(user.id), 0);
  assert.equal((await saveApproved(ids[0], user.id, "Another one")).status, 201);
  assert.equal((await saveApproved(ids[1], user.id, "Six more")).status, 429);
  const other = await signup(t, api);
  assert.equal((await saveApproved(ids[0], other.user.id, "Great match")).status, 201);
});

test("public history is chronological, paged, scoped to a match and omits credentials", async t => {
  const api = await startApi(t);
  const id = await testMatch(t);
  const other = await testMatch(t);
  const { user } = await signup(t, api);
  const path = "/matches/" + id + "/chat";
  assert.equal((await api("/matches/missing/chat")).status, 404);
  assert.equal((await api(path + "?before=-1")).status, 400);
  assert.deepEqual(await (await api(path)).json(), { messages: [], nextBefore: null });

  await db.chatMessage.createMany({
    data: Array.from({length: 52}, (_, i) => ({ matchId: id, userId: user.id, text: "Message " + i })),
  });
  const page = await (await api(path)).json();
  assert.equal(page.messages.length, 50);
  assert.deepEqual(page.messages[0].user, { id: user.id, name: user.name });
  assert.equal(page.messages[0].text, "Message 2");
  assert.equal(page.messages.at(-1).text, "Message 51");
  const older = await (await api(path + "?before=" + page.nextBefore)).json();
  assert.deepEqual(older.messages.map(m => m.text), ["Message 0", "Message 1"]);
  assert.equal(older.nextBefore, null);
  assert.deepEqual((await (await api("/matches/" + other + "/chat")).json()).messages, []);
});

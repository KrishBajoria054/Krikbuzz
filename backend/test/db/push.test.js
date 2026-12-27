import assert from "node:assert/strict";
import { configurePush, device } from "../push-fixture.js";
import { after, test } from "node:test";
import { generateRequestDetails } from "web-push";
import { startApi } from "../api.js";
import { advance, testMatch } from "./match-fixture.js";
import { getDatabase } from "../../dist/db.js";
import { sendWickets } from "../../dist/push/worker.js";
import { pushConfig } from "../../dist/push/config.js";

const db = getDatabase();
after(() => db.$disconnect());
const publicKey = configurePush();

test("either API can register a device, only matching keys can remove it, and arbitrary destinations are rejected", async t => {
  const id = await testMatch(t);
  const [a, b] = await Promise.all([startApi(t), startApi(t)]);
  const path = "/matches/" + id + "/push";
  assert.deepEqual(await (await a(path)).json(), { publicKey });
  const body = device();
  for (const endpoint of ["https://127.0.0.1/message", "https://fcm.googleapis.com.example.invalid/x",
    "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8080/x"]) {
    assert.equal((await a(path, { method: "POST", body: { ...body, endpoint } })).status, 400);
  }
  assert.equal((await a(path, { method: "POST", body: { ...body, keys: {} } })).status, 400);
  const attempts = await Promise.all([a, b].map(api => api(path, { method: "POST", body })));
  assert.deepEqual(attempts.map(r => r.status), [204, 204]);
  const total = () => db.wicketSubscription.count({ where: { matchId: id } });
  assert.equal(await total(), 1);
  const wrong = { ...body, keys: device().keys };
  assert.equal((await b(path, { method: "POST", body: wrong })).status, 409);
  await a(path, { method: "DELETE", body: wrong });
  assert.equal(await total(), 1);
  for (const api of [b, a]) assert.equal((await api(path, { method: "DELETE", body })).status, 204);
  assert.equal(await total(), 0);
});

test("only future committed wickets send, racing workers claim once and expired devices are removed", async t => {
  const id = await testMatch(t);
  const api = await startApi(t);
  const path = "/matches/" + id + "/push";
  const wicket = () => advance(id, "admin", () => 0.94);
  await wicket();
  const good = device(), expired = device();
  for (const body of [good, expired]) assert.equal((await api(path, { method: "POST", body })).status, 204);
  const sent = [];
  const send = async (sub, payload) => {
    // Generate the signed, encrypted request locally. No push provider is contacted.
    const request = generateRequestDetails(sub, payload, { vapidDetails: pushConfig() });
    sent.push({ sub, payload: JSON.parse(payload), request });
    if (sub.endpoint === expired.endpoint) throw { statusCode: 410 };
  };
  await advance(id, "admin", () => 0.8);
  assert.equal(await sendWickets(id, send), 0);
  const ball = await wicket();
  await api(path, { method: "POST", body: good });
  const workers = await Promise.all([sendWickets(id, send), sendWickets(id, send)]);
  assert.equal(workers[0] + workers[1], 2);
  assert.equal(sent.length, 2);
  assert.equal(new Set(sent.map(row => row.sub.endpoint)).size, 2);
  const { payload, request } = sent[0];
  assert.equal(payload.seq, ball.seq);
  assert.equal(payload.matchId, id);
  assert.ok(payload.title.includes(ball.batsman));
  assert.match(payload.body, /4\/2 after 0.3 overs/);
  assert.ok(request.headers.Authorization);
  assert.ok(!request.body.toString().includes(ball.batsman));
  assert.equal(await sendWickets(id, send), 0);
  await wicket();
  assert.equal(await sendWickets(id, send), 1);
  assert.equal(sent.at(-1).sub.endpoint, good.endpoint);
  await wicket();
  await db.ball.updateMany({ where: { matchId: id }, data: { createdAt: new Date(0) } });
  assert.equal(await sendWickets(id, send), 0);
});

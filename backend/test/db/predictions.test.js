import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { advance } from "../../dist/cricket/matches.js";
import { startApi } from "../api.js";
import { testMatch } from "./match-fixture.js";
import { signup } from "./fan-fixture.js";
import { predict } from "./prediction-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());
const first = { innings: 1, over: 1, bucket: "0-5" };

test("only authenticated fans with a valid next-over pick can submit", async t => {
  const api = await startApi(t);
  const id = await testMatch(t, 3);
  const { token, user } = await signup(t, api);
  const other = await signup(t, api);
  assert.equal((await predict(api, id, undefined, first)).status, 401);
  assert.equal((await predict(api, "missing", token, first)).status, 404);
  for (const change of [{ bucket: "11" }, { innings: 3 }, { over: "1" }, { over: 0 }, { over: 1.5 }]) {
    assert.equal((await predict(api, id, token, { ...first, ...change })).status, 400);
  }
  for (const change of [{ innings: 2 }, { over: 2 }, { gameNumber: 2 }]) {
    assert.equal((await predict(api, id, token, { ...first, ...change })).status, 409);
  }
  const response = await predict(api, id, token, { ...first, userId: other.user.id, points: 10 });
  assert.equal(response.status, 201);
  const { prediction } = await response.json();
  assert.equal(prediction.userId, user.id);
  assert.equal(prediction.points, null);
  const path = "/matches/" + id + "/predictions";
  assert.deepEqual(await (await api(path, { token: other.token })).json(), { predictions: [] });
  assert.deepEqual(await (await api(path, { token })).json(), { predictions: [prediction] });
});

test("concurrent submissions keep just one pick for each fan", async t => {
  const api = await startApi(t);
  const id = await testMatch(t);
  const a = await signup(t, api);
  const b = await signup(t, api);
  const replies = await Promise.all([a,a,b,b,a,a].map(({ token }, i) =>
    predict(api, id, token, { ...first, bucket: i % 2 ? "11+" : "0-5" })));
  assert.deepEqual(replies.map(r => r.status).sort(), [201,201,409,409,409,409]);
  assert.equal(await db.prediction.count({ where: { matchId: id } }), 2);
});

test("opening extras lock the over even though the legal count is zero", async t => {
  const api = await startApi(t);
  const { token } = await signup(t, api);
  for (const draw of [0.96, 0.985]) {
    const id = await testMatch(t, 2);
    const opening = await advance(id, "admin", () => draw);
    assert.equal(opening.legalBalls, 0);
    const late = await predict(api, id, token, first);
    assert.equal(late.status, 409);
    const { nextPrediction } = await late.json();
    assert.deepEqual(nextPrediction, { gameNumber: 1, innings: 1, over: 2 });
    const matches = await (await api("/matches")).json();
    assert.deepEqual(matches.find(m => m.id === id).nextPrediction, nextPrediction);
    assert.equal((await predict(api, id, token, { ...nextPrediction, bucket: "6-10" })).status, 201);
  }
});

test("a pick racing the first delivery cannot be stored after the lock", async t => {
  const api = await startApi(t);
  const { token } = await signup(t, api);
  const id = await testMatch(t, 2);
  const [response, ball] = await Promise.all([
    predict(api, id, token, first), advance(id, "admin", () => 0.96),
  ]);
  assert.equal(ball.seq, 1);
  assert.ok([201,409].includes(response.status));
  assert.equal(await db.prediction.count({ where: { matchId: id } }), Number(response.status === 201));
  assert.equal((await predict(api, id, token, first)).status, 409);
});

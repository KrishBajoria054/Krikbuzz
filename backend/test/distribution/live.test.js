import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { verifyFanout } from "../../scripts/fanout.mjs";
import { advance, testMatch } from "../db/match-fixture.js";
import { signup } from "../db/fan-fixture.js";
import { predict } from "../db/prediction-fixture.js";
import { apiAt } from "../api.js";
import { connect, processes, until } from "../processes.js";

const db = getDatabase();
after(() => db.$disconnect());

async function startPair(t, id, options) {
  const a = await processes(t, id, options);
  await a.launch("server", "API subscribed");
  const b = await processes(t, id, options);
  await b.launch("server", "API subscribed");
  assert.notEqual(a.base, b.base);
  return [a, b];
}

test("one worker delivers identical balls to 25 fans per API and replays across servers",
  { timeout: 55000 }, async t => {
    const matchId = await testMatch(t, 20);
    const [a, b] = await startPair(t, matchId);
    await verifyFanout(["http://" + a.base, "http://" + b.base], {
      matchId, onReady: () => a.launch("worker", "Worker connected"),
    });
  });

test("both hubs deliver the closing ball before its leaderboard and three-highlight recap",
  { timeout: 20000 }, async t => {
    const id = await testMatch(t);
    // Keep the worker analyzing while an admin plays the last delivery.
    const [a, b] = await startPair(t, id, { SIMULATOR: "off" });
    const left = apiAt(a.base), right = apiAt(b.base);
    const { token, user } = await signup(t, left);
    const pick = { innings: 1, over: 1, bucket: "0-5" };
    const attempts = await Promise.all([
      predict(left, id, token, pick), predict(right, id, token, { ...pick, bucket: "11+" }),
    ]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409]);

    // Prime the innings before connecting. No fixture ball is sent via Redis.
    for (let i = 0; i < 5; i++) await advance(id, "admin", () => 0);
    await db.user.update({ where: { id: user.id }, data: { role: "admin" } });
    await a.launch("worker", "Worker connected");
    const fans = await Promise.all([connect(t, a.base, id, 5), connect(t, b.base, id, 5)]);
    const path = "/matches/" + id;
    let closing;
    // A wide or no-ball keeps the final slot open.
    do {
      const send = closing ? right : left;
      const response = await send(path + "/simulate", { method: "POST", token });
      assert.equal(response.status, 200);
      closing = await response.json();
    } while (!closing.isLegal);

    const board = fan => fan.frames.find(frame => frame.type === "leaderboard");
    const recap = fan => fan.frames.find(frame => frame.type === "commentary" && frame.ballSeq === closing.seq);
    await until(() => fans.every(fan => board(fan) && recap(fan)), "both leaderboards and recaps");
    const snapshot = await (await right(path + "/leaderboard")).json();
    assert.equal(snapshot.leaderboard.length, 1);
    assert.equal(snapshot.leaderboard[0].predictions, 1);
    assert.equal(snapshot.asOfSeq, closing.seq);
    for (const fan of fans) {
      const balls = fan.frames.filter(f => f.type === "ball");
      assert.deepEqual(balls.map(f => f.seq), Array.from({ length: closing.seq - 5 }, (_, i) => i + 6));
      assert.deepEqual(balls.at(-1), closing);
      const index = fan.frames.indexOf(balls.at(-1));
      assert.ok(index < fan.frames.indexOf(board(fan)));
      assert.ok(index < fan.frames.indexOf(recap(fan)));
      assert.deepEqual(board(fan), { type: "leaderboard", ...snapshot });
      assert.equal(recap(fan).inningsSummary.highlights.length, 3);
    }
    assert.deepEqual(recap(fans[0]), recap(fans[1]));
  });

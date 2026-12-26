import assert from "node:assert/strict";
import { after, test } from "node:test";
import { once } from "node:events";
import { WebSocket } from "ws";
import { app } from "../../dist/app.js";
import { attachHub } from "../../dist/live/hub.js";
import { getDatabase } from "../../dist/db.js";
import { ballsSince } from "../../dist/cricket/matches.js";
import { annotate } from "../../dist/ai/worker.js";
import { advance, testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

test("a slow model never holds the feed, competing workers publish once and replay includes the final line",
  { timeout: 6000 }, async t => {
    const id = await testMatch(t);
    const server = app.listen(0, "127.0.0.1");
    attachHub(server);
    await once(server, "listening");
    const socket = new WebSocket("ws://127.0.0.1:" + server.address().port + "/ws?matchId=" + id);
    t.after(async () => {
      socket.terminate();
      await new Promise(resolve => server.close(resolve));
    });
    const frames = [];
    const release = Promise.withResolvers();
    const started = Promise.withResolvers();
    const nextBall = Promise.withResolvers();
    const updated = Promise.withResolvers();
    socket.on("message", data => {
      const frame = JSON.parse(data.toString());
      frames.push(frame);
      if (frame.seq === 2) nextBall.resolve();
      if (frame.type === "commentary") updated.resolve(frame);
    });
    await once(socket, "open");
    const first = await advance(id, "timer", () => 0.8);
    assert.equal(first.commentarySource, "pending");
    let calls = 0;
    const slow = async (_, prompt, choices) => {
      calls++;
      started.resolve();
      await release.promise;
      return choices[0];
    };
    const jobs = Promise.all([annotate(first, slow), annotate(first, slow)]);
    await started.promise;
    await advance(id, "admin", () => 0);
    await nextBall.promise;
    release.resolve();
    await jobs;
    const update = await updated.promise;
    await annotate(first, slow);
    assert.equal(calls, 1);
    assert.equal(update.ballSeq, 1);
    assert.equal(update.commentarySource, "model");
    assert.deepEqual(frames.map(f => f.type), ["ball", "ball", "commentary"]);
    const [replayed] = await ballsSince(id, 0);
    assert.equal(replayed.commentary, update.commentary);
    assert.equal("analysisDue" in replayed, false);
  });

test("expired leases can be recovered and invalid output saves the factual fallback", async t => {
  const matchId = await testMatch(t);
  const ball = await advance(matchId, "admin", () => 0.96);
  await db.ball.updateMany({ where: { matchId }, data: { analysisDue: new Date(0) } });
  await annotate(ball, async () => "Six!");
  const [replayed] = await ballsSince(matchId, 0);
  assert.equal(replayed.commentary, ball.commentary);
  assert.equal(replayed.commentarySource, "fallback");
});

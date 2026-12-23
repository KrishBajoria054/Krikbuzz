import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { followMatch } from "../../frontend/src/live.mjs";

test("the client reconnects from the last applied ball after a drop and a gap", {timeout: 5000}, async t => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const cursors = [];
  const applied = [];
  const states = [];
  const done = Promise.withResolvers();
  server.on("connection", (socket, req) => {
    const url = new URL(req.url, "http://localhost");
    cursors.push(url.searchParams.get("since"));
    const send = seq => socket.send(JSON.stringify({ type: "ball", matchId: "demo", seq }));
    if (cursors.length === 1) {
      send(41);
      socket.close(1012);
    } else if (cursors.length === 2) {
      send(41);
      send(43);
    } else {
      send(42);
      send(43);
    }
  });
  const stop = followMatch({
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    matchId: "demo", since: 40, onState: state => states.push(state),
    onBall: ball => {
      applied.push(ball.seq);
      if (ball.seq === 43) done.resolve();
    },
  });
  t.after(() => {
    stop();
    for (const socket of server.clients) socket.terminate();
    server.close();
  });
  await done.promise;
  assert.deepEqual(cursors, ["40", "41", "41"]);
  assert.deepEqual(applied, [41,42,43]);
  assert.equal(states.filter(state => state === "reconnecting").length, 2);
});

test("browser applies the initial leaderboard and waits for live scores before changing ranks", {timeout: 5000}, async t => {
  const { createServer } = await import("node:http");
  const http = createServer((_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ matchId: "demo", asOfSeq: 5, leaderboard: [] }));
  });
  const server = new WebSocketServer({ server: http });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const events = [];
  const done = Promise.withResolvers();
  const stop = followMatch({
    baseUrl: `http://127.0.0.1:${http.address().port}`,
    matchId: "demo", since: 5,
    onBall: ball => events.push(ball.seq),
    onLeaderboard: rows => {
      events.push(rows.length);
      if (rows.length) return done.resolve();
      const [socket] = server.clients;
      socket.send(JSON.stringify({ type: "leaderboard", matchId: "demo", asOfSeq: 6, leaderboard: [{ points: 10 }] }));
      socket.send(JSON.stringify({ type: "ball", matchId: "demo", seq: 6 }));
    },
  });
  t.after(() => {
    stop();
    for (const socket of server.clients) socket.terminate();
    server.close();
    http.close();
  });
  await done.promise;
  assert.deepEqual(events, [0,6,1]);
});

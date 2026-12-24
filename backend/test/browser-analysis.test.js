import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { followMatch } from "../../frontend/src/live.mjs";
import { subscribe } from "../dist/live/subscription.js";

test("a patch that races replay waits for the correct ball", async () => {
  const sent = [];
  const socket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: s => sent.push(s) };
  const read = Promise.withResolvers();
  const stream = subscribe(socket, "demo", 3, () => read.promise);
  const replay = stream.replay();
  stream.receiveAnalysis({ seq: 4, text: "patch 4" });
  assert.deepEqual(sent, []);
  read.resolve([{ seq: 4, text: "ball 4" }]);
  await replay;
  stream.receive({ seq: 5, text: "ball 5" });
  assert.deepEqual(sent, ["ball 4", "patch 4", "ball 5"]);
});

test("the browser recovers missed analysis, ignores duplicate recaps and retains the ball cursor",
  { timeout: 5000 }, async t => {
    const summary = { matchId: "demo", ballSeq: 6, highlights: ["A","B","C"] };
    const requests = [];
    const http = createServer((req, res) => {
      requests.push(req.url);
      res.end(JSON.stringify({ updates: [{ matchId: "demo", ballSeq: 6, commentary: "Recovered" }],
        summaries: [summary] }));
    });
    const server = new WebSocketServer({ server: http });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const cursors = [];
    const events = [];
    const done = Promise.withResolvers();
    server.on("connection", (ws, req) => {
      cursors.push(new URL(req.url, "http://localhost").searchParams.get("since"));
      if (cursors.length === 1) {
        for (let seq = 1; seq <= 6; seq++) ws.send(JSON.stringify({ type: "ball", matchId: "demo", seq }));
        ws.close(1012);
      }
    });
    const stop = followMatch({
      baseUrl: "http://127.0.0.1:" + http.address().port, matchId: "demo", since: 0,
      onBall: ball => {
        events.push(ball.seq);
        if (ball.seq === 7) done.resolve();
      },
      onCommentary: patch => events.push(patch.commentary),
      onSummary: recap => {
        events.push(recap.highlights.join(""));
        const [ws] = server.clients;
        ws.send(JSON.stringify({ type: "commentary", matchId: "demo", ballSeq: 6,
          commentary: "Live", inningsSummary: summary }));
        ws.send(JSON.stringify({ type: "ball", matchId: "demo", seq: 7 }));
      },
    });
    t.after(() => {
      stop();
      for (const socket of server.clients) socket.terminate();
      server.close();
      http.close();
    });
    await done.promise;
    assert.deepEqual(requests, ["/api/matches/demo/analysis?through=6"]);
    assert.deepEqual(cursors, ["0", "6"]);
    assert.deepEqual(events, [1,2,3,4,5,6,"Recovered","ABC","Live",7]);
  });

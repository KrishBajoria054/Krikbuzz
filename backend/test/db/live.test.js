import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { startApi } from "../api.js";
import { signup } from "./fan-fixture.js";
import { after, test } from "node:test";
import { WebSocket } from "ws";
import { app } from "../../dist/app.js";
import { getDatabase } from "../../dist/db.js";
import { attachHub } from "../../dist/live/hub.js";
import { advance, testMatch } from "./match-fixture.js";

const db = getDatabase();
after(() => db.$disconnect());

async function start(t, heartbeat) {
  const server = app.listen(0, "127.0.0.1");
  attachHub(server, heartbeat);
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, "listening");
  const base = `ws://127.0.0.1:${server.address().port}/ws`;
  return async (query, options) => {
    const ws = new WebSocket(base + query, options);
    sockets.push(ws);
    const frames = [];
    ws.on("message", raw => frames.push(JSON.parse(raw.toString())));
    await once(ws, "open", { signal: AbortSignal.timeout(3000) });
    return { ws, frames };
  };
}

test("only committed timer and admin balls reach fans of that match", async t => {
  const id = await testMatch(t);
  const other = await testMatch(t);
  const open = await start(t);
  const a = await open(`?matchId=${id}&since=0`);
  const b = await open(`?matchId=${other}&since=0`);
  await assert.rejects(advance(id, "admin", () => { throw Error("abort"); }), /abort/);
  const first = await advance(id, "timer", () => 0);
  const second = await advance(id, "admin", () => 0.8);
  const received = once(b.ws, "message", { signal: AbortSignal.timeout(3000) });
  await advance(other, "timer", () => 0.9);
  await received;
  assert.deepEqual(a.frames, JSON.parse(JSON.stringify([first, second])));
  assert.deepEqual(b.frames.map(ball => [ball.matchId, ball.seq]), [[other, 1]]);
});

test("bad cursors and missing IDs are rejected, unknown matches close with 1008", async t => {
  const open = await start(t);
  for (const query of ["", "?matchId=demo&since=-1", "?matchId=demo&since=0&since=1"]) {
    await assert.rejects(open(query), /400/);
  }
  const { ws } = await open("?matchId=unknown");
  const [code] = await once(ws, "close", { signal: AbortSignal.timeout(3000) });
  assert.equal(code, 1008);
});

test("heartbeat disconnects a silent client while a responsive fan stays connected", async t => {
  const id = await testMatch(t);
  const open = await start(t, 100);
  const active = await open(`?matchId=${id}`);
  const silent = await open(`?matchId=${id}`, { autoPong: false });
  await once(silent.ws, "close", { signal: AbortSignal.timeout(3000) });
  assert.equal(active.ws.readyState, WebSocket.OPEN);
});

test("a reconnecting fan gets missed balls across a game boundary before live ones", { timeout: 10000 }, async t => {
  const id = await testMatch(t);
  const open = await start(t);
  const first = await open(`?matchId=${id}&since=0`);
  const firstFrame = once(first.ws, "message", { signal: AbortSignal.timeout(3000) });
  await advance(id, "timer", () => 0);
  await firstFrame;
  const closed = once(first.ws, "close");
  first.ws.close();
  await closed;
  // Finish an all-dot innings and win the chase with a wide.
  for (let i = 0; i < 5; i++) await advance(id, "admin", () => 0);
  await advance(id, "admin", () => 0.96);
  const cursor = first.frames.at(-1).seq;
  const back = await open(`?matchId=${id}&since=${cursor}`);
  const received = new Promise(resolve => back.ws.on("message", () => {
    if (back.frames.at(-1).seq === 8) resolve();
  }));
  await advance(id, "admin", () => 0);
  await received;
  assert.deepEqual(back.frames.map(b => b.seq), [2,3,4,5,6,7,8]);
  assert.deepEqual(back.frames.map(b => b.gameNumber), [1,1,1,1,1,1,2]);
});

test("chat publishes only approved messages to the correct room and leaves ball sequences intact",
  { timeout: 15000 }, async t => {
    const calls = [];
    let verdict = "BLOCK";
    const provider = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      calls.push({ body: JSON.parse(body), authorization: req.headers.authorization });
      if (verdict === "offline") res.statusCode = 503;
      res.end(JSON.stringify({ choices: [{ message: { content: verdict } }] }));
    });
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const config = {
      CHAT_MODERATOR: "llm", CHAT_LLM_API_KEY: "mock-key", CHAT_LLM_MODEL: "test-model",
      CHAT_LLM_URL: "http://127.0.0.1:" + provider.address().port + "/v1/chat/completions",
    };
    t.after(() => provider.close());
    for (const [key, value] of Object.entries(config)) {
      const saved = process.env[key];
      process.env[key] = value;
      t.after(() => {
        if (saved === undefined) delete process.env[key];
        else process.env[key] = saved;
      });
    }

    const api = await startApi(t);
    const id = await testMatch(t);
    const other = await testMatch(t);
    const { token, user } = await signup(t, api);
    const open = await start(t);
    const a = await open("?matchId=" + id);
    const b = await open("?matchId=" + id);
    const outside = await open("?matchId=" + other);
    const path = "/matches/" + id + "/chat";
    const send = text => api(path, { method: "POST", token, body: { text, userId: "forged" } });
    assert.equal((await api(path, { method: "POST", body: { text: "Hi" } })).status, 401);
    assert.equal((await api("/matches/missing/chat", { method: "POST", token, body: { text: "Hi" } })).status, 404);
    for (const text of ["  ", "\u200b", "one\ntwo", "one\u2028two", "a".repeat(501), 123]) {
      assert.equal((await send(text)).status, 400);
    }
    for (const text of ["Rendi", "Kiya laura ho rha h", "रेंडी", "F.u.c.k you", "chutiya", "मादरचोद", "b.h.o.s.d.k", "chutxya", "bh**nchod", "f**k", "भोसड़ी के"]) {
      assert.equal((await send(text)).status, 422);
    }
    assert.equal(calls.length, 0);
    assert.equal((await send("You are worthless")).status, 422);
    const [{body, authorization}] = calls;
    assert.equal(authorization, "Bearer mock-key");
    assert.equal(body.model, "test-model");
    assert.deepEqual(JSON.parse(body.messages[1].content), { text: "You are worthless" });
    for (verdict of ["ALLOW or BLOCK", "offline"]) {
      assert.equal((await send("Hello")).status, 503);
    }
    assert.deepEqual((await (await api(path)).json()).messages, []);

    verdict = "ALLOW";
    const accepted = [];
    for (let i = 1; i <= 5; i++) {
      const result = await send("  Nice catch " + i + "  ");
      assert.equal(result.status, 201);
      const { message } = await result.json();
      assert.equal(message.text, "Nice catch " + i);
      assert.deepEqual(message.user, { id: user.id, name: user.name });
      accepted.push(message);
    }
    const sixth = await send("Another one");
    assert.equal(sixth.status, 429);
    const seconds = Number(sixth.headers.get("Retry-After"));
    assert.ok(seconds > 0 && seconds <= 10);
    assert.equal(calls.length, 8);
    assert.deepEqual((await (await api(path)).json()).messages, accepted);

    // A subsequent ball on each socket acts as a barrier for earlier frames.
    const fans = [a, b, outside];
    const received = fans.map(({ws}) => new Promise(resolve => ws.on("message", raw => {
      if (JSON.parse(raw.toString()).type === "ball") resolve();
    })));
    await advance(id, "admin", () => 0);
    await advance(other, "admin", () => 0);
    await Promise.all(received);
    for (const { frames } of [a,b]) {
      assert.deepEqual(frames.slice(0,-1), accepted.map(message => ({ type: "chat", ...message })));
      assert.equal(frames.at(-1).seq, 1);
    }
    assert.deepEqual(outside.frames.map(frame => frame.type), ["ball"]);
  });

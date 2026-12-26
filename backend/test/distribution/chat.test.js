import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { saveApproved } from "../../dist/chat/store.js";
import { getDatabase } from "../../dist/db.js";
import { createRedisConnections } from "../../dist/redis/client.js";
import { startApi } from "../api.js";
import { signup } from "../db/fan-fixture.js";
import { testMatch } from "../db/match-fixture.js";
import { connect, processes, until } from "../processes.js";

after(() => getDatabase().$disconnect());

test("two API processes share approved chat, room isolation and one five-message quota",
  { timeout: 20000 }, async t => {
    const id = await testMatch(t);
    const other = await testMatch(t);
    const api = await startApi(t);
    const { token } = await signup(t, api);
    const { user } = await signup(t, api, "Second fan");

    // A loopback provider exercises both real moderation routes without model downloads.
    const provider = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { text } = JSON.parse(JSON.parse(body).messages[1].content);
      const content = text === "blocked" ? "BLOCK" : "ALLOW";
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }).listen(0, "127.0.0.1");
    t.after(() => provider.close());
    await once(provider, "listening");
    const config = {
      CHAT_MODERATOR: "llm", CHAT_LLM_MODEL: "mock", CHAT_LLM_API_KEY: "mock",
      CHAT_LLM_URL: "http://127.0.0.1:" + provider.address().port,
    };
    const a = await processes(t, id, config);
    await a.launch("server", "API subscribed");
    const b = await processes(t, id, config);
    await b.launch("server", "API subscribed");
    const left = await connect(t, a.base, id);
    const right = await connect(t, b.base, id);
    const outside = await connect(t, b.base, other);
    const channel = "krikbuzz:test:" + id + ":chat:v1";
    const redis = createRedisConnections(process.env.REDIS_URL || "redis://127.0.0.1:6380");
    t.after(redis.close);
    await redis.connect();
    const published = [];
    await redis.subscriber.subscribe(channel, raw => published.push(JSON.parse(raw).event));
    const path = "/matches/" + id + "/chat";
    function post(server, text) {
      return fetch("http://" + server.base + "/api" + path, {
        method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
    }

    assert.equal((await post(b, "blocked")).status, 422);
    assert.equal((await post(a, "Great shot")).status, 201);
    assert.equal((await post(b, "Nice timing")).status, 201);
    const responses = await Promise.all([a, b, a, b].map((server, i) => post(server, "Nice " + i)));
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 201, 201, 429]);
    const { messages } = await (await api(path)).json();
    assert.equal(messages.length, 5);
    const expected = messages.map(message => ({ type: "chat", ...message }));
    await until(() => published.length >= 5 && left.frames.length >= 5 && right.frames.length >= 5,
      "both sockets to receive the approved messages");

    // Send the same committed ID twice and two more committed IDs in reverse
    // order. The final valid frame acts as a barrier for both sockets.
    const earlier = await saveApproved(id, user.id, "Earlier");
    const later = await saveApproved(id, user.id, "Later");
    const origin = randomUUID();
    const send = event => redis.publisher.publish(channel, JSON.stringify({ origin, event }));
    const repeated = expected[0];
    await send(repeated);
    await send({ ...repeated, id: 2147483647, user: { ...repeated.user, email: "private" } });
    await send({ type: "chat", ...later.message });
    await send({ type: "chat", ...earlier.message });
    await until(() => [left, right].every(fan => fan.frames.some(frame => frame.id === earlier.message.id))
      && published.length >= 9, "out-of-order messages");
    const byId = (one, two) => one.id - two.id;
    assert.equal(published.length, 9);
    assert.deepEqual(published.slice(0, 5).sort(byId), expected);
    for (const fan of [left, right]) {
      assert.deepEqual(fan.frames.slice(0, 5).sort(byId), expected);
      assert.deepEqual(fan.frames.slice(5).map(frame => frame.id), [later.message.id, earlier.message.id]);
    }
    assert.deepEqual(outside.frames, []);
    assert.equal((await getDatabase().match.findUniqueOrThrow({ where: { id } })).lastSeq, 0);
  });

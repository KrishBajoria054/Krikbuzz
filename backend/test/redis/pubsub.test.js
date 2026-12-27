import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createRedisConnections } from "../../dist/redis/client.js";

test("an idle socket timeout reconnects both clients and restores subscriptions",
  { timeout: 8000 }, async t => {
    const url = process.env.REDIS_URL || "redis://127.0.0.1:6380";
    const channel = "krikbuzz:idle:" + randomUUID();
    const pair = createRedisConnections(url, 600);
    t.after(pair.close);
    await pair.connect();
    const received = Promise.withResolvers();
    await pair.subscriber.subscribe(channel, value => received.resolve(value));
    const reconnected = [pair.publisher, pair.subscriber].map(client =>
      new Promise(resolve => client.once("ready", resolve)));
    // Let both idle connections expire without disconnecting the Redis server.
    await Promise.all(reconnected);
    assert.equal(await pair.publisher.publish(channel, "back"), 1);
    assert.equal(await received.promise, "back");
  });

test("one Redis publish reaches both subscribers, then only the remaining subscriber",
  { timeout: 10000 }, async t => {
    const url = process.env.REDIS_URL || "redis://127.0.0.1:6380";
    const channel = "krikbuzz:check:" + randomUUID();
    const a = createRedisConnections(url);
    const b = createRedisConnections(url);
    t.after(() => {
      a.close();
      b.close();
    });
    await Promise.all([a.connect(), b.connect()]);
    const received = [[], []];
    await Promise.all([a, b].map((pair, i) =>
      pair.subscriber.subscribe(channel, text => received[i].push(JSON.parse(text)))));
    assert.equal(await a.publisher.ping(), "PONG");

    const first = { seq: 101, runs: 6 };
    const next = { seq: 102, runs: 1 };
    assert.equal(await a.publisher.publish(channel, JSON.stringify(first)), 2);
    // The unsubscribe acknowledgment follows the first message on B's socket.
    await b.subscriber.unsubscribe(channel);
    assert.equal(await b.publisher.publish(channel, JSON.stringify(next)), 1);
    await a.subscriber.unsubscribe(channel);
    assert.deepEqual(received, [[first, next], [first]]);
  });

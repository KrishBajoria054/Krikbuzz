import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { startSimulator } from "../dist/cricket/simulator.js";

test("work consumes the interval and shutdown cancels the next tick", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const attempts = [];
  const stop = startSimulator("test", async () => {
    attempts.push(now);
    const deadline = now + 2800;
    now += 240;
    return deadline;
  });
  await Promise.resolve();
  now = 2799;
  t.mock.timers.tick(2559);
  assert.deepEqual(attempts, [0]);
  now = 2800;
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.deepEqual(attempts, [0, 2800]);
  await stop();
  t.mock.timers.tick(10000);
  assert.equal(attempts.length, 2);
});

test("a transient failure retries after 50 ms and a successful tick resets backoff", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => 0);
  t.mock.method(console, "error", () => {});
  let calls = 0;
  const stop = startSimulator("test", async () => {
    if (++calls !== 2) throw new Error("temporary");
    return 2800;
  });
  await Promise.resolve();
  t.mock.timers.tick(49);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls, 2);
  t.mock.timers.tick(2800);
  await Promise.resolve();
  t.mock.timers.tick(50);
  assert.equal(calls, 4);
  await stop();
});

test("shutdown waits for a pending claim and never starts an overlapping one", async () => {
  const gate = Promise.withResolvers();
  let calls = 0;
  const stop = startSimulator("test", async () => {
    calls++;
    await gate.promise;
    return performance.now() - 10000;
  });
  let done = false;
  const stopping = stop().then(() => { done = true; });
  await wait(10);
  assert.equal(done, false);
  gate.resolve();
  await stopping;
  await wait(10);
  assert.equal(calls, 1);
});

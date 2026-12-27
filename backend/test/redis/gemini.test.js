import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { compose } from "../../dist/ai/commentary.js";
import { generate } from "../../dist/ai/model.js";

test("Gemini caches safe template IDs and shares the request budget", async t => {
  process.env.MATCH_AI = "gemini";
  process.env.GEMINI_API_KEY = "fixture";
  process.env.REDIS_PREFIX = randomUUID();
  process.env.REDIS_URL ||= "redis://127.0.0.1:6380";
  let id = "1";
  const mock = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers["x-goog-api-key"], "fixture");
    return Response.json({ candidates: [{ finishReason: "STOP", content: {
      parts: [{ text: JSON.stringify(id) }] } }] });
  });
  const ball = { batsman: "Gill", bowler: "Zampa", isWicket: false, batRuns: 4, totalRuns: 10, totalWickets: 1 };
  assert.equal((await compose(ball)).commentarySource, "model");
  const next = await compose({...ball, batsman: "Sharma", totalRuns: 22});
  assert.match(next.commentary, /Sharma.*22\/1/);
  assert.equal(mock.mock.callCount(), 1);
  id = "999";
  assert.equal(await generate("select", "", ["verified"], "ask"), null);
  id = "1";
  for (let i = 0; i < 10; i++) assert.equal(await generate("select", "", ["safe"], "summary"), "safe");
  assert.equal(await generate("select", "", ["safe"], "ask"), null);
  assert.equal(mock.mock.callCount(), 12);
});

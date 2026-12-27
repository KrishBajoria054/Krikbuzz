import assert from "node:assert/strict";
import { test } from "node:test";
import { compose } from "../dist/ai/commentary.js";
import { ask } from "../dist/ai/ask.js";
import { generate } from "../dist/ai/model.js";
import { modelUsage, validateProviders } from "../dist/ai/provider.js";
import { moderate } from "../dist/chat/moderation.js";

const ball = { batsman: "Gill", bowler: "Starc", batRuns: 4, extra: "none",
  isWicket: false, totalRuns: 38, totalWickets: 2 };
const match = { teams: [{ id: "IND", name: "India" }],
  scorecards: [{ battingId: "IND", batting: [{ name: "Gill", runs: 38, balls: 31 }] }] };

function setup(t, values = {}) {
  const previous = process.env;
  process.env = { ...previous, MATCH_AI: "groq", CHAT_MODERATOR: "groq",
    GROQ_API_KEY: "fixture-key", ...values };
  t.after(() => { process.env = previous; });
}

function reply(choice, options = {}) {
  return Response.json({
    usage: { prompt_tokens: 100, completion_tokens: 15 },
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ choice }) }, ...options }],
  });
}

test("configuration fails before serving a missing key or insecure remote address", t => {
  setup(t, { GROQ_API_KEY: "" });
  assert.throws(validateProviders, /GROQ_API_KEY/);
  process.env.MATCH_AI = "hosted";
  process.env.MATCH_LLM_MODEL = "example";
  process.env.MATCH_LLM_URL = "http://example.invalid/chat";
  process.env.CHAT_MODERATOR = "local";
  assert.throws(validateProviders);
  process.env.MATCH_LLM_URL = "http://127.0.0.1:6001";
  validateProviders();
});

test("strict Groq choices restrict responses to verified options and record only aggregate usage", async t => {
  setup(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: url.href, ...options, body: JSON.parse(options.body) });
    return reply("2");
  });
  const line = await compose({ ...ball, privateField: "never send" });
  assert.equal(line.commentarySource, "model");
  assert.match(line.commentary, /Gill.*four.*38\/2/);
  const [call] = calls;
  assert.equal(call.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(call.headers.Authorization, "Bearer fixture-key");
  assert.equal(call.redirect, "error");
  assert.doesNotMatch(JSON.stringify(call.body), /never send|Gill|Starc/);
  const format = call.body.response_format.json_schema;
  assert.equal(format.strict, true);
  assert.deepEqual(format.schema.properties.choice.enum, ["1","2","3","4","5","6"]);
  const wording = JSON.parse(call.body.messages[1].content).options["2"];
  assert.equal(wording.replace("Batter", "Gill").replace("Bowler", "Starc"), line.commentary);
  const answer = await ask(match, "Who is the top scorer?");
  assert.equal(answer.source, "model");
  assert.match(answer.answer, /Gill.*38/);
  assert.equal((await ask(match, "Who wins tomorrow?")).source, "refusal");
  assert.equal(calls.length, 2);
  const stats = modelUsage();
  assert.equal(stats["groq.commentary"].inputTokens, 100);
  assert.equal(stats["groq.ask"].outputTokens, 15);
  assert.doesNotMatch(JSON.stringify(stats), /fixture-key|Gill|top scorer/);
});

test("background work retries one transient error, refuses invalid choices and stops after two attempts", async t => {
  setup(t);
  const responses = [new Response("", { status: 503 }), reply("1"),
    reply("999"), reply("1", { finish_reason: "length" }), reply("1")];
  const fetch = t.mock.method(globalThis, "fetch", async () => responses.shift());
  assert.equal((await compose(ball)).commentarySource, "model");
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal((await compose(ball)).commentarySource, "fallback");
  assert.equal(fetch.mock.callCount(), 4);
  assert.equal(await generate("recap", "{}", ["recap text"], "summary"), "recap text");
  assert.equal(modelUsage()["groq.commentary"].retries, 2);
});

test("interactive calls have one attempt and moderation fails closed on malformed responses", async t => {
  setup(t);
  const responses = [reply("999"), reply("ALLOW"), reply("BLOCK"), reply("ALLOW and BLOCK"),
    new Response("", { status: 401 })];
  const fetch = t.mock.method(globalThis, "fetch", async () => responses.shift());
  const result = await ask(match, "Who is the top scorer?");
  assert.equal(result.source, "fallback");
  assert.match(result.answer, /Gill.*38/);
  assert.equal(await moderate("Kya shot hai!"), true);
  assert.equal(await moderate("Insult"), false);
  await assert.rejects(moderate("Hello"), /unavailable/);
  assert.equal((await compose(ball)).commentarySource, "fallback");
  for (const message of ["Tumhe jaan se maar dunga", "तुझे जान से मार दूंगा", "Tu madar chod"]) {
    assert.equal(await moderate(message), false);
  }
  assert.equal(fetch.mock.callCount(), 5);
});

test("a generic hosted service never inherits the Groq key and respects Retry-After", async t => {
  setup(t, { MATCH_AI: "hosted", MATCH_LLM_MODEL: "limited-test",
    MATCH_LLM_URL: "https://example.invalid/v1/chat/completions", MATCH_LLM_API_KEY: "" });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response("", { status: 429, headers: { "Retry-After": "30" } }));
  for (let i = 0; i < 2; i++) assert.equal((await compose(ball)).commentarySource, "fallback");
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Authorization, undefined);
});

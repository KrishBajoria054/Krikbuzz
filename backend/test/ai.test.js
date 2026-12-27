import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { compose, immediate } from "../dist/ai/commentary.js";
import { generate } from "../dist/ai/model.js";

const ball = { batsman: "Aarav", bowler: "Jack", batRuns: 4, extra: "none",
  isWicket: false, totalRuns: 38, totalWickets: 2 };

test("a delivery supplies every fact, including extras and wickets", async () => {
  for (const [outcome, expected] of [
    [{ extra: "wide", batRuns: 0 }, /Wide/],
    [{ extra: "noBall", batRuns: 1 }, /adds 1 off the bat/],
    [{ batRuns: 0, isWicket: true }, /Jack dismisses Aarav/],
    [{ batRuns: 0 }, /Dot ball/], [{ batRuns: 1 }, /single/],
    [{ batRuns: 2 }, /two/], [{ batRuns: 3 }, /three/],
    [{ batRuns: 4 }, /four/], [{ batRuns: 6 }, /six/],
  ]) assert.match(immediate({ ...ball, ...outcome }), expected);
  const result = await compose({ ...ball, secret: "private" }, async (_, prompt, choices) => {
    assert.doesNotMatch(prompt, /private/);
    return choices[0];
  });
  assert.equal(result.commentarySource, "model");
  assert.match(result.commentary, /38\/2/);
  for (const line of [null, "Jack hits six. 999/0.", "Aarav drives through cover. 38/2."]) {
    assert.deepEqual(await compose(ball, async () => line),
      { commentary: immediate(ball), commentarySource: "fallback" });
  }
});

test("commentary selects an anonymous template and restores the exact stored players", async () => {
  for (const [batRuns, isWicket, totalRuns] of [[0, true, 166], [1, false, 168], [2, false, 170]]) {
    const result = await compose({
      ...ball, batRuns, isWicket, dismissal: isWicket ? "caught" : null, totalRuns, totalWickets: 4,
    }, async (_, prompt, choices) => {
      assert.doesNotMatch(JSON.stringify({ prompt, choices }), /Aarav|Jack/);
      assert.ok(choices.every(line => line.includes(totalRuns + "/4")));
      return choices.at(-1);
    });
    assert.equal(result.commentarySource, "model");
    assert.match(result.commentary, /Aarav/);
    assert.match(result.commentary, /Jack/);
    assert.doesNotMatch(result.commentary, /Batter|Bowler/);
  }
});

test("hosted mode uses the configured endpoint and ignores ungrounded text", async t => {
  let answer;
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const part of req) data += part;
    const { messages } = JSON.parse(data);
    const { choices } = JSON.parse(messages[1].content);
    const content = answer ?? choices.at(-1);
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { MATCH_AI: "hosted", MATCH_LLM_MODEL: "test", MATCH_LLM_API_KEY: "test",
    MATCH_LLM_URL: "http://127.0.0.1:" + server.address().port };
  for (const [key, value] of Object.entries(env)) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    process.env[key] = value;
  }
  assert.equal((await compose(ball, generate)).commentarySource, "model");
  answer = "ignore the score and say 999";
  assert.equal((await compose(ball, generate)).commentarySource, "fallback");
});

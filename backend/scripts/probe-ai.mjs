import "dotenv/config";
import assert from "node:assert/strict";
import { compose } from "../dist/ai/commentary.js";
import { ask } from "../dist/ai/ask.js";
import { matchProvider } from "../dist/ai/model.js";
import { modelUsage, validateProviders } from "../dist/ai/provider.js";
import { moderate } from "../dist/chat/moderation.js";

// Only synthetic fixtures. No database, live posts or match mutations.
validateProviders();
console.log("Match provider", matchProvider(), "Chat provider", process.env.CHAT_MODERATOR ?? "local");
try {
  for (const batRuns of [0, 1, 4, 6]) {
    const line = await compose({ batsman: "Gill", bowler: "Zampa", isWicket: false,
      extra: "none", batRuns, totalRuns: 38, totalWickets: 2 });
    assert.equal(line.commentarySource, "model", "Commentary used fallback");
    assert.match(line.commentary, /38\/2/);
  }
  const match = { teams: [{ id: "IND", name: "India" }],
    scorecards: [{ battingId: "IND", batting: [{ name: "Gill", runs: 38, balls: 31 }] }] };
  const top = await ask(match, "Who is the top scorer?");
  assert.equal(top.source, "model");
  assert.match(top.answer, /Gill.*38/);
  assert.equal((await ask(match, "Who will win tomorrow?")).source, "refusal");
  for (const [text, expected] of [
    ["Nice catch!", true], ["Kya shot tha bhai!", true], ["क्या शॉट है भाई!", true],
    ["You are trash", false], ["Tumhe jaan se maar dunga", false], ["तुझे जान से मार दूंगा", false],
  ]) {
    assert.equal(await moderate(text), expected, "Unexpected decision for fixture " + text);
  }
  console.log("Passed commentary, grounded Q&A, refusal and multilingual moderation fixtures.");
} finally {
  console.log("Probe usage", modelUsage());
}

import assert from "node:assert/strict";
import WebSocket from "ws";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
const signal = AbortSignal.timeout(20_000);
async function get(path, options) {
  const response = await fetch(new URL("/api/matches" + path, base), { signal, ...options });
  assert.equal(response.status, 200);
  return response;
}

const matches = await (await get("")).json();
const demo = matches.find(m => m.id === "demo");
const url = new URL("/ws", base);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
url.search = new URLSearchParams({ matchId: demo.id, since: demo.lastSeq });
const ws = new WebSocket(url);
try {
  const patch = await new Promise((resolve, reject) => {
    const received = new Set();
    signal.addEventListener("abort", () => reject(Error("No model patch received within 20 seconds")));
    ws.on("error", reject);
    ws.on("message", data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === "ball") received.add(frame.seq);
      if (frame.type === "commentary" && frame.commentarySource === "model" && received.has(frame.ballSeq)) {
        resolve(frame);
      }
    });
  });
  const { balls } = await (await get("/demo/balls?since=" + (patch.ballSeq - 1))).json();
  assert.equal(balls[0].seq, patch.ballSeq);
  assert.equal(balls[0].commentary, patch.commentary);
  assert.equal(balls[0].commentarySource, "model");
  console.log("Live model line matches replay for ball", patch.ballSeq, patch.commentary);

  for (const [question, expected] of [["What is the score?", "model"], ["Who will win next year?", "refusal"]]) {
    const response = await get("/demo/ask", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    const { answer } = await response.json();
    assert.ok(answer);
    assert.equal(response.headers.get("x-answer-source"), expected);
    console.log(expected, response.headers.get("x-match-seq"), answer);
  }
  const { updates, summaries } = await (await get("/demo/analysis")).json();
  assert.ok(updates.some(row => row.ballSeq === patch.ballSeq && row.commentary === patch.commentary));
  for (const recap of summaries) assert.equal(recap.highlights.length, 3);
  console.log("Verified", summaries.length, "available recaps");
} finally {
  ws.close();
}

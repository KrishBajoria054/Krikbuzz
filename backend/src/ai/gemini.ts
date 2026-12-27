import { createClient } from "@redis/client";
import { randomUUID } from "node:crypto";

type Task = "commentary" | "summary" | "ask";
const caps = { commentary: 40, summary: 290, ask: 140 };

// One rolling minute across API and worker. Count failed attempts too.
const reserve = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
for i,window in ipairs({60000,86400000}) do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now-window)
  if redis.call('ZCARD', KEYS[i]) >= tonumber(ARGV[i]) then return 0 end
end
for i,window in ipairs({60000,86400000}) do
  redis.call('ZADD', KEYS[i], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[i], window)
end
return 1`;

async function choose(task: Task, instructions: string, options: string[], key: string) {
  const labels = options.map((_, i) => String(i + 1));
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent", {
    method: "POST", signal: AbortSignal.timeout(4500), redirect: "error",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: instructions + " Choose one verified option ID. " +
        JSON.stringify(Object.fromEntries(options.map((option, i) => [labels[i], option]))) }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: { type: "STRING", enum: labels } },
    }),
  });
  if (!res.ok) {
    console.warn("Gemini unavailable", task, res.status);
    await res.body?.cancel();
    return null;
  }
  const first = (await res.json()).candidates?.[0];
  const id = JSON.parse(first?.content?.parts?.[0]?.text ?? "null");
  return first?.finishReason === "STOP" && labels.includes(id) ? id : null;
}

export async function gemini(task: Task, instructions: string, choices: string[]) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !process.env.REDIS_URL) return null;
  const client = createClient({ url: process.env.REDIS_URL,
    socket: { reconnectStrategy: false, connectTimeout: 1000, socketTimeout: 8000 } });
  client.on("error", () => {});
  try {
    await client.connect();
    const prefix = (process.env.REDIS_PREFIX || "krikbuzz") + ":gemini:v1:";
    // Cache only a template ID. The current delivery supplies names and score.
    const options = task === "commentary" ? choices.map(c => c.replace(/\d+\/\d+/g, "{score}")) : choices;
    const cache = task === "commentary" ? prefix + JSON.stringify(options) : null;
    if (cache) {
      const id = await client.get(cache);
      if (id && /^[1-9]$/.test(id) && choices[Number(id)-1]) return choices[Number(id)-1];
    }
    const allowed = await client.eval(reserve, {
      keys: [prefix + "minute", prefix + task], arguments: ["12", String(caps[task]), randomUUID()],
    });
    if (!allowed) return null;
    const id = await choose(task, instructions, options, key);
    if (!id) return null;
    if (cache) await client.set(cache, id, { EX: 86400 });
    return choices[Number(id)-1];
  } catch {
    return null;
  } finally {
    if (client.isOpen) client.destroy();
  }
}

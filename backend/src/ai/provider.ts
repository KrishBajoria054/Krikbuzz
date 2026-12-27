import { execFile } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export type Task = "commentary" | "summary" | "ask" | "moderation";
type Provider = "groq" | "hosted" | "apple";
type Request = {
  task: Task;
  instructions: string;
  prompt: string;
  choices: string[];
};
type Failure = "config" | "invalid" | "timeout" | "transport" | "limited" | "unavailable";

class ModelError extends Error {
  constructor(reason: Failure, retry = false) {
    super(reason);
    this.retry = retry;
  }
  readonly retry: boolean;
}

// Never carry provider payloads, credentials or fan input into logs.
const usage = new Map<string, {
  requests: number; completed: number; retries: number; failed: number; inputTokens: number; outputTokens: number;
  metered: number; elapsedMs: number; errors: Partial<Record<Failure, number>>;
}>();

export function modelUsage() {
  return Object.fromEntries(usage);
}

function counters(provider: Provider, task: Task) {
  const key = provider + "." + task;
  if (!usage.has(key)) usage.set(key, {
    requests: 0, completed: 0, retries: 0, failed: 0, inputTokens: 0, outputTokens: 0,
    metered: 0, elapsedMs: 0, errors: {},
  });
  return usage.get(key)!;
}

// The raw key and URL are deliberately paired. Generic endpoints cannot
// inherit the Groq key, even if both providers are configured.
function endpoint(provider: "groq" | "hosted", task: Task) {
  if (provider === "groq") {
    const key = process.env.GROQ_API_KEY?.trim();
    if (!key) throw new ModelError("config");
    return { url: new URL("https://api.groq.com/openai/v1/chat/completions"),
      model: "openai/gpt-oss-20b", key };
  }
  const prefix = task === "moderation" ? "CHAT_LLM_" : "MATCH_LLM_";
  const url = URL.parse(process.env[prefix + "URL"] ?? "");
  const model = process.env[prefix + "MODEL"]?.trim();
  if (!url || !model || url.username || url.password || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new ModelError("config");
  }
  return { url, model, key: process.env[prefix + "API_KEY"]?.trim() };
}

// A typo in an explicitly selected provider should fail at startup rather
// than silently spend an entire match on fallback or reject all chat.
export function validateProviders() {
  const match = process.env.MATCH_AI;
  const chat = process.env.CHAT_MODERATOR;
  if (match !== undefined && !["off", "apple", "hosted", "groq", "gemini"].includes(match)) {
    throw new Error("Unknown MATCH_AI");
  }
  if (chat !== undefined && !["local", "hybrid", "llm", "groq"].includes(chat)) {
    throw new Error("Unknown CHAT_MODERATOR");
  }
  if (match === "groq" || chat === "groq") {
    if (!process.env.GROQ_API_KEY?.trim()) throw new Error("Groq mode requires GROQ_API_KEY");
  }
  if (match === "gemini" && !(process.env.GEMINI_API_KEY?.trim() && process.env.REDIS_URL)) {
    throw new Error("Gemini requires GEMINI_API_KEY and REDIS_URL");
  }
  if (match === "hosted") endpoint("hosted", "commentary");
  if (chat === "llm") endpoint("hosted", "moderation");
}

function apple(request: Request, timeout: number) {
  const path = fileURLToPath(new URL("../../.models/match-model", import.meta.url));
  return new Promise<string>((resolve, reject) => {
    const child = execFile(path, [], { timeout, maxBuffer: 8192, env: { HOME: process.env.HOME } },
      (error, stdout) => {
        if (!error) return resolve(stdout.trim());
        if (error.code === "ENOENT" || error.code === 2) return reject(new ModelError("unavailable"));
        reject(new ModelError(error.killed ? "timeout" : "transport", true));
      });
    child.stdin?.on("error", () => {});
    child.stdin?.end(JSON.stringify(request));
  });
}

const blockedUntil = new Map<string, number>();

async function remote(provider: "groq" | "hosted", request: Request, timeout: number) {
  const { task, instructions, prompt, choices } = request;
  const { url, model, key } = endpoint(provider, task);
  const identity = url.origin + "/" + model;
  if ((blockedUntil.get(identity) ?? 0) > Date.now()) throw new ModelError("limited");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  const options = provider === "groq" ? {
    max_completion_tokens: 256, reasoning_effort: "low",
    response_format: { type: "json_schema", json_schema: {
      name: "selection", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["choice"],
        properties: { choice: { type: "string", enum: choices } },
      },
    } },
  } : { max_tokens: task === "moderation" ? 8 : 160 };

  const response = await fetch(url, {
    method: "POST", headers, signal: AbortSignal.timeout(timeout), redirect: "error",
    body: JSON.stringify({
      model, ...options, temperature: task === "moderation" ? 0 : 0.3,
      messages: [{ role: "system", content: instructions }, { role: "user", content: prompt }],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const retryAfter = response.headers.get("retry-after");
    if (response.status === 429 || (response.status === 503 && retryAfter)) {
      const seconds = Number(retryAfter);
      const until = retryAfter && Number.isFinite(seconds) ? Date.now() + seconds * 1000 :
        Date.parse(retryAfter ?? "");
      blockedUntil.set(identity, until > Date.now() ? until : Date.now() + 5000);
      throw new ModelError("limited");
    }
    if (response.status === 408 || response.status >= 500) throw new ModelError("unavailable", true);
    throw new ModelError("config");
  }

  const data = await response.json();
  const input = data?.usage?.prompt_tokens;
  const output = data?.usage?.completion_tokens;
  if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) {
    const stats = counters(provider, task);
    stats.inputTokens += input;
    stats.outputTokens += output;
    stats.metered++;
  }
  const first = data?.choices?.[0];
  const content = first?.message?.content;
  if (typeof content !== "string" || (first.finish_reason && first.finish_reason !== "stop") ||
      first.message.refusal) throw new ModelError("invalid");
  if (provider !== "groq") return content.trim();
  const parsed = JSON.parse(content);
  if (!parsed || Object.keys(parsed).length !== 1 || typeof parsed.choice !== "string") {
    throw new ModelError("invalid");
  }
  return parsed.choice;
}

// Reuse the existing lease for the entire retry budget. No database connection
// is held by this code. Interactive requests get a single bounded attempt.
export async function select(provider: Provider, request: Request): Promise<string | null> {
  const { task, choices } = request;
  const background = task === "commentary" || task === "summary";
  const stats = counters(provider, task);
  stats.requests++;
  const started = performance.now();
  try {
    for (let attempt = 0; ; attempt++) {
      const timeout = task === "moderation" ? 5000 : 4500;
      try {
        const choice = provider === "apple"
          ? await apple(request, timeout) : await remote(provider, request, timeout);
        if (choices.includes(choice)) return choice;
        throw new ModelError("invalid");
      } catch (error) {
        const failure = error instanceof ModelError ? error :
          error instanceof SyntaxError ? new ModelError("invalid") :
          new ModelError(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "transport", true);
        const reason = failure.message as Failure;
        stats.errors[reason] = (stats.errors[reason] ?? 0) + 1;
        if (!background || attempt === 1 || (!failure.retry && reason !== "invalid")) {
          stats.failed++;
          return null;
        }
        stats.retries++;
        await wait(150 + Math.floor(Math.random() * 150));
      }
    }
  } finally {
    stats.elapsedMs += Math.round(performance.now() - started);
    stats.completed++;
    if (process.env.AI_USAGE_LOG === "1" && stats.completed % 25 === 0) {
      console.log("AI usage", JSON.stringify({ provider, task, ...stats }));
    }
  }
}

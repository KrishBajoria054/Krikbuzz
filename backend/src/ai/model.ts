import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export type Generate = (instructions: string, prompt: string, choices: string[]) => Promise<string | null>;

function apple(instructions: string, prompt: string, choices: string[]) {
  const path = fileURLToPath(new URL("../../.models/match-model", import.meta.url));
  return new Promise<string | null>(resolve => {
    const child = execFile(path, [], { timeout: 4500, maxBuffer: 8192, env: { HOME: process.env.HOME } },
      (error, stdout) => resolve(error ? null : stdout.trim()));
    child.stdin?.on("error", () => resolve(null));
    child.stdin?.end(JSON.stringify({ instructions, prompt, choices }));
  });
}

async function hosted(instructions: string, prompt: string) {
  const { MATCH_LLM_URL, MATCH_LLM_MODEL, MATCH_LLM_API_KEY } = process.env;
  if (!MATCH_LLM_URL || !MATCH_LLM_MODEL) return null;
  const url = new URL(MATCH_LLM_URL);
  if (url.protocol !== "https:" && !(url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return null;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (MATCH_LLM_API_KEY) headers.set("Authorization", "Bearer " + MATCH_LLM_API_KEY);
  const response = await fetch(url, {
    method: "POST", headers, signal: AbortSignal.timeout(4500), redirect: "error",
    body: JSON.stringify({
      model: MATCH_LLM_MODEL, max_tokens: 160, temperature: 0.3,
      messages: [{ role: "system", content: instructions }, { role: "user", content: prompt }],
    }),
  });
  if (!response.ok) return null;
  const content = (await response.json()).choices?.[0]?.message?.content;
  return typeof content === "string" ? content.trim() : null;
}

// Only an explicit opt-in may send match data to a remote service.
let busy = 0;
export const generate: Generate = async (instructions, prompt, choices) => {
  if (busy >= 6) return null;
  busy++;
  try {
    const provider = process.env.MATCH_AI ?? (process.platform === "darwin" ? "apple" : "off");
    if (provider === "apple") return await apple(instructions, prompt, choices);
    if (provider === "hosted") return await hosted(
      instructions + " Reply with a single verbatim choice without quotes or extra text.",
      JSON.stringify({ prompt, choices }),
    );
    return null;
  } catch {
    return null;
  } finally {
    busy--;
  }
};

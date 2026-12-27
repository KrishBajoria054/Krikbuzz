import { gemini } from "./gemini.ts";
import { select, type Task } from "./provider.ts";

export type Generate = (instructions: string, prompt: string, choices: string[],
  task?: Exclude<Task, "moderation">) => Promise<string | null>;

export function matchProvider() {
  return process.env.MATCH_AI ?? (process.platform === "darwin" ? "apple" : "off");
}

// The scorer owns all text, names and numbers. Apple and Groq only have to
// produce a short label, even for a four-sentence recap.
let busy = 0;
export const generate: Generate = async (instructions, prompt, choices, task = "commentary") => {
  const provider = matchProvider();
  if (busy >= 6 || !choices.length || provider === "off") return null;
  busy++;
  try {
    if (provider === "gemini") return await gemini(task, instructions, choices);
    if (provider === "hosted") {
      return await select("hosted", {
        task, instructions: instructions + " Reply with a single verbatim choice without quotes or extra text.",
        prompt: JSON.stringify({ prompt, choices }), choices,
      });
    }
    if (provider !== "apple" && provider !== "groq") return null;
    const labels = choices.map((_, index) => String(index + 1));
    const options = Object.fromEntries(choices.map((line, index) => [labels[index], line]));
    const selected = await select(provider, {
      task, instructions: instructions + " Choose a single option ID. Never write the line yourself.",
      prompt: JSON.stringify({ facts: prompt, options }), choices: labels,
    });
    return selected === null ? null : choices[labels.indexOf(selected)];
  } finally {
    busy--;
  }
};

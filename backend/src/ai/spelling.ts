import { withinOneEdit } from "../spelling.ts";

// Only propose words from supported question forms. Keep short, easily
// confused words (e.g. win/won) exact except for explicit common typos.
const words = new Set(`
  what whats show give please tell right currently many current live score scoreboard
  runs rate required target chase more needed left balls remaining overs completed
  bowled played wickets fallen down lost strike striker batting crease bowling bowler
  happened last ball delivery highest leading scorer getter runscorer scored made
  most scoring wicket taker taken fours sixes boundaries total have been match game
  innings this
`.trim().split(/\s+/));

const exact = new Set("who whos how the has hit got did are run crr rrr win won off now can you far for".split(" "));

const aliases = new Map(Object.entries({
  woh: "who", hwo: "who", whi: "who", whp: "who", wjo: "who", whoo: "who",
  whois: "who is", whatis: "what is",
  hw: "how", howmany: "how many", whts: "whats", wats: "whats",
  teh: "the", th: "the", hte: "the", tge: "the", thw: "the",
  si: "is", iz: "is", otp: "top", tpo: "top", topp: "top",
  urn: "run", rnu: "run", runrate: "run rate",
  topscorer: "top scorer", wickettaker: "wicket taker", lastball: "last ball",
}));

// The full grammar decides whether e.g. "scroe" is valid in its position.
// Bound work even for a long malformed input. Never drop extra words.
export function corrections(question: string, batters: string[]): string[] {
  const tokens = question.split(" ");
  if (tokens.length > 24) return [];
  // Keep possessives tied to their base name so "Gilll" matching both
  // "Gill" and "Gill’s" is one player, while Gill vs Hill stays ambiguous.
  const names = new Map<string, string>();
  for (const name of batters) {
    const parts = name.toLowerCase().split(" ");
    const last = parts.at(-1)!;
    for (const part of parts) names.set(part, part);
    names.set(last + "s", last);
  }
  let candidates = [""];
  let edits = 0;
  for (const [i, token] of tokens.entries()) {
    const alias = token === "hwo" && tokens[i + 1] === "many" ? "how" : aliases.get(token);
    let options = [token];
    if (alias) options = [alias];
    else if (!exact.has(token) && !words.has(token) && !names.has(token) && /^[a-z]{3,12}$/.test(token)) {
      const players = [...names.keys()].filter(word => word.length >= 4 && withinOneEdit(word, token));
      if (new Set(players.map(word => names.get(word))).size > 1) return [];
      const nearby = [...words].filter(word => withinOneEdit(word, token)).concat(players);
      if (nearby.length) options = nearby;
    }
    if (options[0] !== token) edits++;
    if (edits > 3) return [];
    if (options.length * candidates.length > 16) return [];
    candidates = candidates.flatMap(prefix => options.map(word => prefix ? prefix + " " + word : word));
  }
  return edits ? candidates : [];
}

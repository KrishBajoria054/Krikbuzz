import { advanceScheduled } from "./matches.ts";

// Exactly one in-flight tick. The database owns the deadline even after a
// restart. A late wake-up plays one ball, never a burst of fictional history.
export function startSimulator(matchId = "demo", play = advanceScheduled) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let retryMs = 50;

  async function tick() {
    let deadline: number;
    try {
      deadline = await play(matchId);
      retryMs = 50;
    } catch (error) {
      // Retry one transient failure within the 200 ms budget. Back off during
      // longer outages and let PostgreSQL arbitrate any ambiguous commit.
      console.error("Demo delivery failed", error instanceof Error ? error.name : "unknown");
      deadline = performance.now() + retryMs;
      retryMs = Math.min(retryMs * 2, 2000);
    }
    if (stopped) return;
    const delay = Math.max(1, Math.ceil(deadline - performance.now()));
    timer = setTimeout(() => { pending = tick(); }, delay);
  }

  let pending = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}

import { advance, deliveryIntervalMs } from "./matches.ts";

export function startSimulator(matchId = "demo") {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let pending: Promise<void>;

  async function tick() {
    let delay = 300;
    try {
      const ball = await advance(matchId, "timer");
      if (ball) delay = deliveryIntervalMs;
    } catch (error) {
      // A temporary outage should not permanently stop the demo.
      console.error("Demo delivery failed", error instanceof Error ? error.name : "unknown");
      delay = 1000;
    }
    if (!stopped) timer = setTimeout(() => { pending = tick(); }, delay);
  }

  pending = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}

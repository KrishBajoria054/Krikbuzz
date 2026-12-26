import { advance, deliveryIntervalMs } from "./matches.ts";

export function startSimulator() {
  async function tick() {
    let delay = 300;
    try {
      const ball = await advance("demo", "timer");
      if (ball) delay = deliveryIntervalMs;
    } catch (error) {
      // A temporary outage should not permanently stop the demo.
      console.error("Demo delivery failed", error instanceof Error ? error.name : "unknown");
      delay = 1000;
    }
    setTimeout(tick, delay).unref();
  }
  void tick();
}

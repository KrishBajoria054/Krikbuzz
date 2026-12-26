import { startAnalysis } from "./ai/worker.ts";
import { startSimulator } from "./cricket/simulator.ts";
import { getDatabase } from "./db.ts";

// Only the worker (or the explicit local fallback) owns these timers.
export function startJobs() {
  const matchId = process.env.SIMULATOR_MATCH_ID;
  const analysis = startAnalysis(matchId);
  const stopTimer = process.env.SIMULATOR === "off" ? undefined : startSimulator(matchId);
  return {
    analyze: analysis.run,
    async stop() {
      await stopTimer?.();
      await analysis.stop();
      await getDatabase().$disconnect();
    },
  };
}

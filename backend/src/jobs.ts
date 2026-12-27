import { startAnalysis } from "./ai/worker.ts";
import { startSimulator } from "./cricket/simulator.ts";
import { startWicketPush } from "./push/worker.ts";
import { getDatabase } from "./db.ts";

// Only the worker (or the explicit local fallback) owns these timers.
export function startJobs() {
  const matchId = process.env.SIMULATOR_MATCH_ID;
  const analysis = startAnalysis(matchId);
  const stopPush = startWicketPush(matchId);
  const stopTimer = process.env.SIMULATOR === "off" ? undefined : startSimulator(matchId);
  return {
    analyze: analysis.run,
    async stop() {
      await stopTimer?.();
      await Promise.all([analysis.stop(), stopPush?.()]);
      await getDatabase().$disconnect();
    },
  };
}

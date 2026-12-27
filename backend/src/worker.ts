import "dotenv/config";
import { startJobs } from "./jobs.ts";
import { matchEvents } from "./redis/events.ts";

if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error("The standalone worker needs DATABASE_URL and REDIS_URL");
}

let jobs: ReturnType<typeof startJobs> | undefined;
let stopping = false;
const events = matchEvents(process.env.REDIS_URL, "worker", message => {
  // Admin simulation originates in the API process.
  if (message.type === "ball") jobs?.analyze(message);
});

async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await jobs?.stop();
  } finally {
    events.close();
    if (process.connected) process.disconnect();
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
// A worker launched by the local shortcut must not outlive its parent.
process.once("disconnect", stop);

try {
  // Attach both Redis connections before the first timer tick.
  await events.ready;
  if (!stopping) {
    jobs = startJobs();
    console.log("Worker connected to Redis", process.pid);
    process.send?.("ready");
  }
} catch {
  if (!stopping) {
    console.error("Worker failed to start");
    process.exitCode = 1;
    await stop();
  }
}

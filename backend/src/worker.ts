import "dotenv/config";
import { validateProviders } from "./ai/provider.ts";
import { startJobs } from "./jobs.ts";
import { matchEvents } from "./redis/events.ts";

validateProviders();
if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  throw new Error("The standalone worker needs DATABASE_URL and REDIS_URL");
}

if (process.argv.includes("--supervised")) {
  if (!process.send) throw new Error("Supervised mode needs a parent process");
  const disconnected = () => process.exit(0);
  process.once("disconnect", disconnected);
  await new Promise<void>(resolve => {
    process.once("message", message => {
      if (message !== "activate") throw new Error("Expected worker activation");
      resolve();
    });
    process.send!("loaded");
  });
  process.off("disconnect", disconnected);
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
    // stop() disarms the timer synchronously. Let the supervisor promote
    // the spare while this process drains outstanding analysis and push I/O.
    const draining = jobs?.stop();
    if (jobs && process.connected) process.send?.("draining");
    await draining;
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

import { monitor } from "./app.ts";
import { server } from "./server.ts";
import { startJobs } from "./jobs.ts";
import { superviseWorker } from "./supervisor.ts";

// One-command local startup. Independently deployed APIs use server.ts directly.
server.once("listening", () => {
  if (!process.env.DATABASE_URL) return;
  if (!process.env.REDIS_URL) {
    console.log("Redis disabled. Running local simulator and analysis in this process.");
    const jobs = startJobs();
    monitor.localWorker = true;
    server.once("close", jobs.stop);
    return;
  }

  const workers = superviseWorker(process.env);
  server.once("close", workers.stop);
  void workers.ready.catch(error => {
    workers.stop();
    console.error(error.message);
    process.exitCode = 1;
    server.close();
  });
});

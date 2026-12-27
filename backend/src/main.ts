import { fork } from "node:child_process";
import { monitor } from "./app.ts";
import { server } from "./server.ts";
import { startJobs } from "./jobs.ts";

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

  const entry = new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url);
  function launch() {
    const worker = fork(entry, { execArgv: [] });
    const stop = () => worker.kill("SIGTERM");
    server.once("close", stop);
    worker.once("exit", () => {
      server.off("close", stop);
      if (server.listening) {
        console.error("Worker exited. Restarting in one second.");
        setTimeout(() => { if (server.listening) launch(); }, 1000).unref();
      }
    });
  }
  launch();
});

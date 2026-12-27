import { fork, type ChildProcess } from "node:child_process";

// Only the active child connects to Redis, opens the database or runs jobs.
// A spare loads the same modules and waits for an explicit IPC promotion.
export function superviseWorker(env: NodeJS.ProcessEnv) {
  const entry = new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url);
  const children = new Set<ChildProcess>();
  let active: ChildProcess | undefined;
  let spare: ChildProcess | undefined;
  let stopping = false;
  let started = false;
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const startup = setTimeout(() => rejectReady(new Error("Worker startup timed out")), 15000);

  function replace(child: ChildProcess) {
    if (stopping || child !== active) return;
    active = spare;
    spare = undefined;
    if (active) {
      // The spare may still be loading. In that case its loaded message
      // will activate it. No second timer is started by the launcher.
      if (loaded.has(active)) active.send("activate");
    } else {
      active = launch();
    }
  }

  const loaded = new WeakSet<ChildProcess>();
  function launch() {
    const child = fork(entry, ["--supervised"], { env, execArgv: [] });
    children.add(child);
    let healthy = false;
    child.on("message", message => {
      if (stopping) return;
      if (message === "loaded") {
        loaded.add(child);
        if (child === active) child.send("activate");
        else console.log("Standby ready", child.pid);
      } else if (message === "ready" && child === active) {
        healthy = started = true;
        clearTimeout(startup);
        resolveReady();
        console.log("Worker ready", child.pid);
        spare ??= launch();
      } else if (message === "draining") {
        replace(child);
      }
    });
    child.once("error", error => console.error("Worker process error", error.name));
    child.once("close", () => {
      children.delete(child);
      if (stopping) return;
      if (child === active && healthy) {
        replace(child);
      } else if (child === active && !started) {
        rejectReady(new Error("Worker exited before startup"));
      } else {
        // Limit retries if a replacement or spare repeatedly fails to load.
        if (child === spare) spare = undefined;
        else if (child !== active) return;
        setTimeout(() => {
          if (stopping) return;
          if (child === active) replace(child);
          else if (!spare && active && started) spare = launch();
        }, 1000).unref();
      }
    });
    return child;
  }

  active = launch();
  function stop() {
    stopping = true;
    clearTimeout(startup);
    resolveReady();
    for (const child of children) child.kill("SIGTERM");
    setTimeout(() => {
      for (const child of children) child.kill("SIGKILL");
    }, 10000).unref();
  }
  return { ready, stop };
}

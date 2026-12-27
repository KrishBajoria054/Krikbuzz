import { fork } from "node:child_process";
import { localUrl, multiConfig } from "./multi-config.mjs";

const dev = process.argv.includes("--dev");
const { env, apiPorts, webPort, proxyPort } = multiConfig(dev);
if (!env.DATABASE_URL || !env.REDIS_URL) {
  throw new Error("Multi-server mode requires PostgreSQL and Redis. Check backend/.env.");
}

const backend = new URL("../", import.meta.url);
const frontend = new URL("../../frontend/", import.meta.url);
const entry = role => new URL(dev ? "src/" + role + ".ts" : "dist/" + role + ".js", backend);
const children = new Set();
let stopping = false;
let running = false;
let workers;

function stop(error) {
  if (stopping) return;
  stopping = true;
  if (error) {
    console.error("Multi-server startup failed:", error.message);
    process.exitCode = 1;
  }
  workers?.stop();
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 10000).unref();
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());

function launch(spec) {
  const { name, file, cwd = backend, settings, port } = spec;
  const child = fork(file, spec.args ?? [], { cwd, env: settings, execArgv: [] });
  children.add(child);
  const ready = Promise.withResolvers();
  let healthy = false;
  const timer = setTimeout(() => ready.reject(new Error(name + " timed out. Check Redis and PostgreSQL.")), 15000);

  child.once("error", ready.reject);
  child.once("message", message => {
    if (message === "ready") ready.resolve();
  });
  child.once("exit", (code, signal) => {
    children.delete(child);
    const error = new Error(name + " exited (" + (signal || code) + ")");
    ready.reject(error);
    if (stopping) return;
    if (!running || !healthy) return stop(error);
    console.error(error.message + ". Restarting in one second.");
    setTimeout(() => {
      if (!stopping) launch(spec).catch(stop);
    }, 1000).unref();
  });

  return ready.promise.finally(() => clearTimeout(timer)).then(async () => {
    if (port && cwd === backend) {
      const response = await fetch(localUrl(port) + "/api/ready", { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(name + " failed /api/ready. Check PostgreSQL and migrations.");
    }
    healthy = true;
    console.log(name, "ready", child.pid, port ? localUrl(port) : "");
  });
}

try {
  const apis = apiPorts.map((port, i) => launch({
    name: i ? "API B" : "API A", file: entry("server"), port,
    settings: { ...env, PORT: String(port), KRIKBUZZ_LOCAL: "1" },
  }));
  await Promise.all(apis);
  if (dev && !stopping) {
    await launch({
      name: "Web", file: new URL("scripts/multi.mjs", frontend), cwd: frontend, port: webPort,
      settings: { ...process.env, WEB_PORT: String(webPort), KRIKBUZZ_API_PORT: String(proxyPort) },
    });
  }
  if (!stopping) {
    await launch({
      name: "Nginx", file: new URL("scripts/nginx.mjs", backend), port: proxyPort,
      args: dev ? ["--dev"] : [], settings: process.env,
    });
  }
  if (!stopping) {
    const { superviseWorker } = await import(entry("supervisor"));
    if (!stopping) {
      workers = superviseWorker(env);
      await workers.ready;
    }
  }
  if (!stopping) {
    running = true;
    console.log("Krikbuzz multi-server ready. Press Ctrl+C to stop.");
  }
} catch (error) {
  stop(error);
}

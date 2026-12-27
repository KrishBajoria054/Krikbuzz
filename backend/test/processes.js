import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";

export async function until(condition, label, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > end) assert.fail("Timed out waiting for " + label);
    await wait(20);
  }
}

export async function processes(t, id, overrides = {}) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const env = {
    ...process.env, PORT: String(port), MATCH_AI: "off", SIMULATOR: "on",
    SIMULATOR_MATCH_ID: id, REDIS_PREFIX: "krikbuzz:test:" + id,
    REDIS_URL: process.env.REDIS_URL || "redis://127.0.0.1:6380",
    ...overrides,
  };

  async function launch(role, ready) {
    const child = spawn(process.execPath, ["dist/" + role + ".js"], {
      env, stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = once(child, "exit");
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      return exited;
    };
    t.after(stop);
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    await until(() => output.includes(ready), role + " startup");
    return stop;
  }

  return { launch, base: "127.0.0.1:" + port };
}

export async function connect(t, base, id, since = 0) {
  const socket = new WebSocket("ws://" + base + "/ws?matchId=" + id + "&since=" + since);
  t.after(() => socket.terminate());
  let api;
  socket.once("upgrade", response => { api = response.headers["x-krikbuzz-api"]; });
  const frames = [];
  socket.on("message", data => frames.push(JSON.parse(data.toString())));
  await once(socket, "open");
  return { socket, frames, api };
}

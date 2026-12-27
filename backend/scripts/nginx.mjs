import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { multiConfig } from "./multi-config.mjs";

const { apiPorts, proxyPort, webPort } = multiConfig(process.argv.includes("--dev"));
const config = readFileSync(new URL("../nginx/krikbuzz.conf.template", import.meta.url), "utf8")
  .replaceAll("{{API_A_PORT}}", String(apiPorts[0]))
  .replaceAll("{{API_B_PORT}}", String(apiPorts[1]))
  .replaceAll("{{PROXY_PORT}}", String(proxyPort))
  .replaceAll("{{WEB_UPSTREAM}}", webPort ? "127.0.0.1:" + webPort : "krikbuzz");

// Use an isolated prefix, including the PID and temporary files. Never signal a system service.
const dir = mkdtempSync(join(tmpdir(), "krikbuzz-nginx-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "nginx.conf"), config);
const child = spawn("nginx", ["-p", dir + "/", "-e", "stderr", "-c", "nginx.conf"], {
  stdio: "inherit",
});
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.once("disconnect", stop);
child.once("error", error => {
  console.error("Cannot launch nginx. Install nginx on PATH for multi-server mode.", error.message);
});
child.once("close", () => {
  process.exitCode = stopping ? 0 : 1;
  stopping = true;
  if (process.connected) process.disconnect();
});

// The master writes its PID after binding the listener. A busy port must fail
// startup even if the other process also responds to /api/ready.
while (!stopping) {
  try {
    if (readFileSync(join(dir, "nginx.pid"), "utf8").trim() === String(child.pid)) {
      process.send?.("ready");
      break;
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      stop();
      throw error;
    }
  }
  await wait(40);
}

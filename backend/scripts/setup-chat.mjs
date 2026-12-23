import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

const revision = "65cbc2607cb7fad64f98d1e8a5a3d1f8577895fd";
const base = "https://huggingface.co/Xenova/toxic-bert/resolve/" + revision + "/";
const files = {
  "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "onnx/model_quantized.onnx": "620012c9bed13e3c58b9c959d160d955ff033a1a27528212b9da5b0aa4ac3f73",
};

async function checksum(path) {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

for (const [file, expected] of Object.entries(files)) {
  const path = ".models/toxic-bert/" + file;
  if (await checksum(path) === expected) continue;
  await mkdir(dirname(path), { recursive: true });
  const temp = path + ".part-" + process.pid;
  try {
    console.log("Downloading", file);
    execFileSync("curl", ["-fsSL", "--proto", "=https", "--retry", "2",
      "--connect-timeout", "15", "--max-time", "300", base + file, "-o", temp], { stdio: "inherit" });
    if (await checksum(temp) !== expected) throw new Error("Checksum mismatch for " + file);
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
console.log("Local chat model verified.");

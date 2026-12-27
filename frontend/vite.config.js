import { defineConfig } from "vite";
import { offlineScorecard } from "./scripts/pwa.mjs";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const shared = ["cricket/innings.ts", "cricket/delivery.ts", "predictions/window.ts"]
  .map(file => fileURLToPath(new URL("../backend/src/" + file, import.meta.url)));
const port = process.env.KRIKBUZZ_API_PORT || 3000;
const proxy = {
  "/api": "http://127.0.0.1:" + port,
  "/ws": { target: "ws://127.0.0.1:" + port, ws: true },
};

export default defineConfig({
  plugins: [react(), offlineScorecard()],
  server: { proxy, fs: { allow: [".", ...shared] } },
  preview: { proxy },
});

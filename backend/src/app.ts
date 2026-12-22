import express from "express";
import { getDatabase } from "./db.ts";

export const app = express();

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
});

app.get("/api/ready", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try {
    // An empty table is fine. A missing table means migrations haven't run.
    await getDatabase().user.findFirst({ select: { id: true } });
    response.json({ status: "ready" });
  } catch {
    response.status(503).json({ status: "unavailable" });
  }
});

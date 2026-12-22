import express, { type ErrorRequestHandler } from "express";
import { auth } from "./auth/routes.ts";
import { authenticate, requireAdmin } from "./auth/sessions.ts";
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

app.use("/api/auth", auth);

// The simulator belongs to Part 4. Enforce its access policy from day one.
app.post("/api/matches/:id/simulate", authenticate, requireAdmin, (_req, res) => {
  res.status(501).json({ error: "Simulator not implemented yet" });
});

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === "entity.too.large") {
    res.status(413).json({ error: "Request body too large" });
    return;
  }
  if (error.type === "entity.parse.failed") {
    res.status(400).json({ error: "Malformed JSON" });
    return;
  }
  // Avoid logging request bodies, credentials or Prisma query values.
  console.error("Request failed", error.name, error.code);
  res.status(500).json({ error: "Internal server error" });
};
app.use(handleError);

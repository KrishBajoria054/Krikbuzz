import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import { auth } from "./auth/routes.ts";
import { matches } from "./cricket/routes.ts";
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

app.use("/api/matches", matches);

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
// Both the TS watcher and compiled server can serve the production web build.
app.use(express.static(fileURLToPath(new URL("../../frontend/dist/", import.meta.url))));
app.use(handleError);

import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import { auth } from "./auth/routes.ts";
import { matches } from "./cricket/routes.ts";
import { installStatus } from "./live/status.ts";

export const app = express();
export const monitor = installStatus(app);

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

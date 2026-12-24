import { startAnalysis } from "./ai/worker.ts";
import { attachHub } from "./live/hub.ts";
import { startSimulator } from "./cricket/simulator.ts";
import { app } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}

const server = app.listen(port, () => {
  if (process.env.SIMULATOR !== "off" && process.env.DATABASE_URL) startSimulator();
  console.log(`Krikbuzz API listening on port ${port}`);
});
attachHub(server);
if (process.env.DATABASE_URL) {
  const stopAnalysis = startAnalysis();
  server.once("close", stopAnalysis);
}

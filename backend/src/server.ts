import "dotenv/config";
import { attachHub } from "./live/hub.ts";
import { workerEvents } from "./redis/worker-events.ts";
import { app } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}

export const server = app.listen(port, () => console.log("Krikbuzz API listening on port", port));
const hub = attachHub(server);

if (process.env.REDIS_URL) {
  const events = workerEvents(process.env.REDIS_URL, hub.receive);
  server.once("close", events.close);
  void events.ready.then(() => console.log("API subscribed to worker events"))
    .catch(() => console.error("API Redis connection stopped"));
}

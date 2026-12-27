import "dotenv/config";
import { validateProviders } from "./ai/provider.ts";
import { attachHub } from "./live/hub.ts";
import { matchEvents } from "./redis/events.ts";
import { app, monitor } from "./app.ts";

validateProviders();
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 to 65535");
}

const host = process.env.KRIKBUZZ_LOCAL === "1" ? "127.0.0.1" : undefined;
export const server = app.listen({ port, host });
server.once("listening", () => console.log("Krikbuzz API listening on port", port));
if (process.send) process.once("disconnect", () => process.exit(0));
const hub = attachHub(server);

if (process.env.REDIS_URL) {
  const events = matchEvents(process.env.REDIS_URL, "api", hub.receive, hub.refresh);
  monitor.broker = events;
  server.once("close", events.close);
  void events.ready.then(() => {
    console.log("API subscribed to match events");
    const notify = () => process.send?.("ready");
    if (server.listening) notify();
    else server.once("listening", notify);
  }).catch(() => console.error("API Redis connection stopped"));
}

import { createServer } from "vite";

const web = await createServer({
  server: { host: "127.0.0.1", port: Number(process.env.WEB_PORT), strictPort: true },
});
process.once("disconnect", () => void web.close());
await web.listen();
process.send?.("ready");

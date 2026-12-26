import { verifyFanout } from "./fanout.mjs";

const urls = process.argv.slice(2);
await verifyFanout(urls.length ? urls : ["http://localhost:3000"]);

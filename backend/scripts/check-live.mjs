import { verifyFanout } from "./fanout.mjs";
import { localUrl, multiConfig } from "./multi-config.mjs";

const urls = process.argv[2] === "--multi" ? multiConfig().apiPorts.map(localUrl) : process.argv.slice(2);
await verifyFanout(urls.length ? urls : ["http://localhost:3000"]);

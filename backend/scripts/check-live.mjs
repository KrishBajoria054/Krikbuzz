import { verifyFanout } from "./fanout.mjs";
import { localUrl, multiConfig } from "./multi-config.mjs";

const [option] = process.argv.slice(2);
if (option === "--proxy") {
  await verifyFanout([localUrl(multiConfig().proxyPort)], { checkProxy: true });
} else {
  const urls = option === "--multi" ? multiConfig().apiPorts.map(localUrl) : process.argv.slice(2);
  await verifyFanout(urls.length ? urls : ["http://localhost:3000"]);
}

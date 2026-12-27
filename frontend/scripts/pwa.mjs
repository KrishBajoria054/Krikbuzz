import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "vite";

const publicFiles = ["mark.svg", "stadium.jpg", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
const types = {
  js: "text/javascript", css: "text/css", html: "text/html", woff2: "font/woff2", svg: "image/svg+xml",
};

export function offlineScorecard() {
  return {
    name: "krikbuzz-offline",
    enforce: "post",
    generateBundle(_, bundle) {
      const files = [...publicFiles, ...Object.keys(bundle).filter(name => name.startsWith("assets/"))];
      const html = bundle["index.html"].source;
      const source = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");
      const hash = createHash("sha256").update(html).update(source);
      for (const name of publicFiles) hash.update(readFileSync("public/" + name));
      const version = hash.digest("hex").slice(0, 16);
      const urls = [...files, "offline.html"].map(file => "/" + file);
      this.emitFile({ type: "asset", fileName: "offline.html", source: html });
      this.emitFile({ type: "asset", fileName: "sw.js",
        source: "const VERSION = " + JSON.stringify(version) + ", FILES = " + JSON.stringify(urls) + ";\n" + source });
    },

    // Vite's development modules require a running server. Supply the same
    // self-contained build for offline reloads without intercepting hot reload.
    configureServer(server) {
      let compiled;
      server.watcher.on("change", () => { compiled = undefined; });
      server.middlewares.use(async (req, res, next) => {
        const path = req.url.split("?")[0].slice(1);
        if (path !== "sw.js" && path !== "offline.html" && !path.startsWith("assets/")) return next();
        try {
          compiled ??= build({ build: { write: false }, logLevel: "error" });
          const asset = (await compiled).output.find(file => file.fileName === path);
          if (!asset) return next();
          res.setHeader("Content-Type", types[path.split(".").at(-1)] || "application/octet-stream");
          res.setHeader("Cache-Control", "no-store");
          res.end(asset.type === "chunk" ? asset.code : asset.source);
        } catch (error) {
          compiled = undefined;
          next(error);
        }
      });
    },
  };
}

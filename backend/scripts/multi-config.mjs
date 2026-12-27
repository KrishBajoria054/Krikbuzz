import { config } from "dotenv";

// Load backend settings into a separate object. Vite needs only its ports.
export function multiConfig(dev = false) {
  const env = { ...process.env };
  config({ processEnv: env, quiet: true });

  function port(key, fallback) {
    const value = Number(env[key] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error(key + " must be an integer between 1 and 65535");
    }
    return value;
  }

  const apiPorts = [port("API_A_PORT", 3001), port("API_B_PORT", 3002)];
  const webPort = dev ? port("WEB_PORT", 5173) : undefined;
  const proxyPort = port("PROXY_PORT", 3000);
  const ports = [...apiPorts, proxyPort, webPort];
  if (new Set(ports).size !== ports.length) {
    throw new Error("Each API, Nginx and the web client need a distinct port");
  }
  env.REDIS_URL ??= "redis://127.0.0.1:6380";
  return { env, apiPorts, webPort, proxyPort };
}

export function localUrl(port) {
  return "http://127.0.0.1:" + port;
}

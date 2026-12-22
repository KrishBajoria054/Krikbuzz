import { once } from "node:events";
import { app } from "../dist/app.js";

export async function startApi(t) {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;

  return async (path, { method = "GET", token, body } = {}) => {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    return fetch(base + path, {
      method, headers, body: typeof body === "string" ? body : JSON.stringify(body),
    });
  };
}

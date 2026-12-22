import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { app } from "../dist/app.js";

test("GET /api/health returns the exact public health response", async (t) => {
  // Port 0 lets the OS pick a free port for this test.
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");

  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/api/health`);

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json\b/);
  assert.deepEqual(await response.json(), { status: "ok" });
});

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

test("without database configuration, health stays up and readiness returns 503", async (t) => {
  const previous = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  t.after(() => {
    if (previous !== undefined) process.env.DATABASE_URL = previous;
  });

  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;

  const ready = await fetch(`${url}/api/ready`);
  assert.equal(ready.status, 503);
  assert.deepEqual(await ready.json(), { status: "unavailable" });
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
});

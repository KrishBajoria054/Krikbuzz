import assert from "node:assert/strict";
import { test } from "node:test";
import { startApi } from "./api.js";

test("signup and login share an IP limit before expensive work", async (t) => {
  const api = await startApi(t);
  // Invalid bodies exercise the limiter without creating accounts or hashing.
  for (let i = 0; i < 60; i++) {
    const path = i % 2 ? "/auth/signup" : "/auth/login";
    const response = await api(path, { method: "POST", body: {} });
    assert.equal(response.status, 400);
    await response.json();
  }
  const limited = await api("/auth/login", { method: "POST", body: {} });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.has("retry-after"));
  assert.equal((await api("/health")).status, 200);
});

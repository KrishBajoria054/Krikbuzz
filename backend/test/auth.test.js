import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, passwordMatches } from "../dist/auth/credentials.js";
import { startApi } from "./api.js";

test("Argon2id salts identical passwords independently and verifies the original", async () => {
  const password = "long example password";
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.match(first, /^\$argon2id\$/);
  assert.notEqual(first, second);
  assert.equal(await passwordMatches(first, password), true);
  assert.equal(await passwordMatches(first, password + "x"), false);
});

test("signup rejects invalid input before touching the database", async (t) => {
  const api = await startApi(t);
  const valid = { name: "Fan", email: "fan@example.invalid", password: "eight-or-more" };
  for (const body of ["{", null, { ...valid, name: " " }, { ...valid, email: "invalid" },
    { ...valid, password: "short" }, { ...valid, password: "x".repeat(129) }]) {
    const result = await api("/auth/signup", { method: "POST", body });
    assert.equal(result.status, 400);
  }
  const tooBig = await api("/auth/signup", { method: "POST", body: { name: "x".repeat(9000) } });
  assert.equal(tooBig.status, 413);
});

test("missing and malformed tokens fail before role checks", async (t) => {
  const api = await startApi(t);
  for (const token of [undefined, "invalid"]) {
    const response = await api("/matches/demo/simulate", { method: "POST", token });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), "Bearer");
  }
});

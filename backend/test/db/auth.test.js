import { testMatch } from "./match-fixture.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { getDatabase } from "../../dist/db.js";
import { startApi } from "../api.js";

const db = getDatabase();
after(() => db.$disconnect());

function fixture(t) {
  const email = `auth-${randomUUID()}@example.invalid`;
  t.after(() => db.user.deleteMany({ where: { email } }));
  return { name: "Test Fan", email, password: "a test passphrase" };
}

test("signup, login, profile and logout use independent sessions", async (t) => {
  const api = await startApi(t);
  const body = fixture(t);
  const signup = await api("/auth/signup", { method: "POST", body: { ...body, role: "admin" } });
  assert.equal(signup.status, 201);
  assert.equal(signup.headers.get("cache-control"), "no-store");
  const { user, token } = await signup.json();
  assert.ok(user.id);
  assert.deepEqual(user, { id: user.id, name: body.name, email: body.email, role: "fan" });
  assert.match(token, /^[\w-]{43}$/);
  const stored = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { sessions: true } });
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  assert.equal(stored.sessions.length, 1);
  assert.equal(stored.sessions[0].tokenHash, createHash("sha256").update(token).digest("hex"));

  const login = await api("/auth/login", {
    method: "POST", body: { email: body.email.toUpperCase(), password: body.password },
  });
  assert.equal(login.status, 200);
  const second = await login.json();
  assert.deepEqual(second.user, user);
  assert.notEqual(second.token, token);
  assert.deepEqual(await (await api("/auth/me", { token })).json(), { user });
  assert.equal((await api("/auth/logout", { method: "POST", token })).status, 204);
  assert.equal((await api("/auth/me", { token })).status, 401);
  assert.equal((await api("/auth/me", { token: second.token })).status, 200);

  await db.user.delete({ where: { id: user.id } });
  assert.equal(await db.session.count({ where: { userId: user.id } }), 0);
  assert.equal((await api("/auth/me", { token: second.token })).status, 401);
});

test("duplicate signups race safely and wrong credentials give the same error", async (t) => {
  const api = await startApi(t);
  const body = fixture(t);
  const responses = await Promise.all([body.email, body.email.toUpperCase()].map(email =>
    api("/auth/signup", { method: "POST", body: { ...body, email } })
  ));
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const user = await db.user.findUniqueOrThrow({ where: { email: body.email }, include: { sessions: true } });
  assert.equal(user.sessions.length, 1);
  for (const email of [body.email, `unknown-${body.email}`]) {
    const response = await api("/auth/login", { method: "POST", body: { email, password: "wrong password" } });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid email or password" });
  }
});

test("protected routes enforce the current database role and session expiry", async (t) => {
  const api = await startApi(t);
  const body = fixture(t);
  const signup = await api("/auth/signup", { method: "POST", body });
  assert.equal(signup.status, 201);
  const { token, user } = await signup.json();
  const matchId = await testMatch(t);
  const simulate = () => api(`/matches/${matchId}/simulate`, { method: "POST", token });
  assert.equal((await simulate()).status, 403);
  await db.user.update({ where: { id: user.id }, data: { role: "admin" } });
  const response = await simulate();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).seq, 1);
  await db.user.update({ where: { id: user.id }, data: { role: "fan" } });
  assert.equal((await simulate()).status, 403);

  await db.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(0) } });
  assert.equal((await api("/auth/me", { token })).status, 401);
  assert.equal((await simulate()).status, 401);
});

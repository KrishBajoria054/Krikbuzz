import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, test } from "node:test";
import { app } from "../../dist/app.js";
import { getDatabase } from "../../dist/db.js";

const db = getDatabase();
after(() => db.$disconnect());

test("readiness succeeds with the migrated database", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready" });
});

test("new users default to fan and duplicate emails fail regardless of case", async () => {
  const email = `test-${randomUUID()}@example.invalid`;
  const data = { name: "Test fan", email, passwordHash: "test-only" };

  // Throw on every path so even a broken unique constraint cannot leave fixtures.
  await assert.rejects(db.$transaction(async (tx) => {
    const user = await tx.user.create({ data });
    assert.equal(user.role, "fan");
    const found = await tx.user.findUnique({ where: { email: email.toUpperCase() } });
    assert.equal(found?.id, user.id);
    await tx.user.create({ data: { ...data, email: email.toUpperCase() } });
    assert.fail("Expected a unique constraint violation");
  }), { code: "P2002" });

  assert.equal(await db.user.findUnique({ where: { email } }), null);
});

import { randomUUID } from "node:crypto";
import { getDatabase } from "../../dist/db.js";

export async function signup(t, api, name = "Test fan") {
  const email = `fan-${randomUUID()}@example.invalid`;
  t.after(() => getDatabase().user.deleteMany({ where: { email } }));
  const response = await api("/auth/signup", {
    method: "POST", body: { name, email, password: randomUUID() },
  });
  if (response.status !== 201) throw new Error("Test signup failed");
  return response.json();
}

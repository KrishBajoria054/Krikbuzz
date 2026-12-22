import { createHash, randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { getDatabase } from "../db.ts";
import type { User } from "../generated/prisma/client.ts";

export const publicFields = { id: true, name: true, email: true, role: true } as const;
type Authenticated = {
  user: Pick<User, keyof typeof publicFields>;
  tokenHash: string;
};

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newSession() {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + lifetimeMs);
  return { token, record: { tokenHash: digest(token), expiresAt } };
}

export const authenticate: RequestHandler = async (req, res, next) => {
  const match = /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(req.get("Authorization") ?? "");
  const tokenHash = match && digest(match[1]);
  const session = tokenHash && await getDatabase().session.findUnique({
    where: { tokenHash },
    select: { expiresAt: true, user: { select: publicFields } },
  });

  if (!tokenHash || !session || session.expiresAt.getTime() <= Date.now()) {
    res.set("WWW-Authenticate", "Bearer");
    res.status(401).json({ error: "A valid session is required" });
    return;
  }

  res.locals.auth = { user: session.user, tokenHash } satisfies Authenticated;
  next();
};

export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.auth?.user.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
};

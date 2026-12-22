import express from "express";
import { rateLimit } from "express-rate-limit";
import { getDatabase } from "../db.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { credentials, hashPassword, passwordMatches, registration } from "./credentials.ts";
import { authenticate, newSession, publicFields } from "./sessions.ts";

export const auth = express.Router();

auth.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Shared across signup and login in this process. Limit work before hashing.
const limit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a minute." },
});
const json = express.json({ limit: "8kb" });

auth.post("/signup", limit, json, async (req, res) => {
  const input = registration.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Provide a name (1–80 characters), valid email and password (8–128 characters)" });
    return;
  }

  const { email, name, password } = input.data;
  const passwordHash = await hashPassword(password);
  const { token, record } = newSession();
  try {
    // Only server-selected fields enter the nested transaction. Role defaults to fan.
    const user = await getDatabase().user.create({
      data: { email, name, passwordHash, sessions: { create: record } },
      select: publicFields,
    });
    res.status(201).json({ token, user });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ error: "Email already registered" });
      return;
    }
    throw error;
  }
});

auth.post("/login", limit, json, async (req, res) => {
  const input = credentials.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Provide a valid email and password (8–128 characters)" });
    return;
  }

  const db = getDatabase();
  const { email, password } = input.data;
  const account = await db.user.findUnique({
    where: { email },
    select: { ...publicFields, passwordHash: true },
  });
  const verified = await passwordMatches(account?.passwordHash, password);
  if (!account || !verified) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const { token, record } = newSession();
  const { id, name, role } = account;
  await db.session.create({ data: { ...record, userId: id } });
  res.json({ token, user: { id, name, email: account.email, role } });
});

auth.get("/me", authenticate, (_req, res) => {
  res.json({ user: res.locals.auth.user });
});

auth.post("/logout", authenticate, async (_req, res) => {
  await getDatabase().session.deleteMany({ where: { tokenHash: res.locals.auth.tokenHash } });
  res.sendStatus(204);
});

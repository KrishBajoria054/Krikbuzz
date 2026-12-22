import * as argon2 from "argon2";
import { z } from "zod";

export const credentials = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(128),
});

export const registration = credentials.extend({
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u),
});

// The library generates a fresh salt and encodes it and the costs in the hash.
export function hashPassword(password: string) {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19 * 1024, // KiB
    timeCost: 2,
    parallelism: 1,
  });
}

export async function passwordMatches(hash: string | undefined, password: string) {
  if (!hash) {
    // Keep the expensive step on both paths, including an unknown email.
    await hashPassword(password);
    return false;
  }
  return argon2.verify(hash, password);
}

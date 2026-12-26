import { z } from "zod";

// The HTTP endpoint and the Redis subscriber accept the same single line.
export const chatText = z.string().trim().min(1).max(500)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+$/u)
  .refine(text => /[^\s\p{Cf}]/u.test(text));

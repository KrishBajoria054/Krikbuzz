import { getDatabase } from "../db.ts";
import type { Prisma } from "../generated/prisma/client.ts";

const fields = {
  id: true, matchId: true, text: true, createdAt: true,
  user: { select: { id: true, name: true } },
} as const;

export type Message = Prisma.ChatMessageGetPayload<{ select: typeof fields }>;

export async function history(matchId: string, before?: number) {
  const match = await getDatabase().match.findUnique({
    where: { id: matchId },
    select: {
      messages: {
        where: before === undefined ? {} : { id: { lt: before } },
        orderBy: { id: "desc" }, take: 51, select: fields,
      },
    },
  });
  if (!match) return null;
  const messages = match.messages.slice(0, 50).reverse();
  return { messages, nextBefore: match.messages.length > 50 ? messages[0].id : null };
}

// The fifth most recent accepted message determines the next available slot.
// PostgreSQL supplies both timestamps so the API clock cannot skew the window.
export async function retryAfter(userId: string, db: Prisma.TransactionClient = getDatabase()) {
  const [row] = await db.$queryRaw<{ seconds: number }[]>`
    SELECT ceil(extract(epoch FROM created_at + interval '10 seconds' - statement_timestamp()))::int AS seconds
    FROM chat_messages
    WHERE user_id = ${userId}::uuid
      AND created_at > statement_timestamp() - interval '10 seconds'
    ORDER BY created_at DESC OFFSET 4 LIMIT 1
  `;
  return row?.seconds ?? 0;
}

export async function saveApproved(matchId: string, userId: string, text: string) {
  return getDatabase().$transaction(async tx => {
    // Only one session of this fan can check and consume a slot at a time.
    const users = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
    if (!users.length) return { status: 401 } as const;
    const seconds = await retryAfter(userId, tx);
    if (seconds) return { status: 429, seconds } as const;

    // Order inserts for this room without taking the simulator's match-row lock.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7, hashtext(${matchId}))`;
    const message = await tx.chatMessage.create({
      data: { userId, matchId, text }, select: fields,
    });
    return { status: 201, message } as const;
  });
}

import { randomBytes, randomUUID } from "node:crypto";
import { generateVAPIDKeys } from "web-push";

export function configurePush() {
  const keys = generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:test@example.invalid";
  return keys.publicKey;
}

export function device() {
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
    keys: { auth: randomBytes(16).toString("base64url"), p256dh: generateVAPIDKeys().publicKey },
  };
}

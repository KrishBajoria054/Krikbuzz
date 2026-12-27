import "dotenv/config";
import { appendFileSync, existsSync } from "node:fs";
import { generateVAPIDKeys } from "web-push";

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT) {
  console.log("Keeping the existing Web Push configuration.");
} else {
  if (!existsSync(".env") || VAPID_PUBLIC_KEY || VAPID_PRIVATE_KEY || VAPID_SUBJECT) {
    throw new Error("Check backend/.env first. Refusing to replace a partial Web Push configuration.");
  }
  const subject = process.argv[2];
  if (!subject || !/^(https:\/\/|mailto:)\S+$/.test(subject) || !URL.canParse(subject) || subject.includes("#")) {
    throw new Error("Supply a public HTTPS contact page or mailto: address for VAPID.");
  }
  const keys = generateVAPIDKeys();
  appendFileSync(".env", [
    "", "# Shared by Krikbuzz API instances and the wicket worker",
    "VAPID_SUBJECT=" + subject,
    "VAPID_PUBLIC_KEY=" + keys.publicKey,
    "VAPID_PRIVATE_KEY=" + keys.privateKey, "",
  ].join("\n"));
  console.log("Saved Web Push settings in backend/.env. Keep these keys across restarts.");
}

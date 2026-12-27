CREATE TABLE "wicket_subscriptions" (
  "id" SERIAL PRIMARY KEY,
  "match_id" TEXT NOT NULL REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "last_seq" INTEGER NOT NULL CHECK ("last_seq" >= 0)
);
CREATE UNIQUE INDEX "wicket_subscriptions_match_id_endpoint_key"
  ON "wicket_subscriptions" ("match_id", "endpoint");
CREATE INDEX "wicket_subscriptions_match_id_last_seq_idx"
  ON "wicket_subscriptions" ("match_id", "last_seq");

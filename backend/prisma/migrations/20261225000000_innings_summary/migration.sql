ALTER TABLE "balls" ADD COLUMN "innings_summary" JSONB;
CREATE INDEX "balls_innings_summary_idx" ON "balls"("match_id", "seq")
  WHERE "innings_summary" IS NOT NULL;

-- Existing deliveries can be rendered from their facts without billing for a backfill.
ALTER TABLE "balls"
  ADD COLUMN "commentary" TEXT,
  ADD COLUMN "commentary_source" TEXT,
  ADD COLUMN "analysis_due" TIMESTAMPTZ(3);

CREATE INDEX "balls_analysis_due_idx" ON "balls"("analysis_due") WHERE "analysis_due" IS NOT NULL;

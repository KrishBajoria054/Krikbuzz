-- CreateTable
CREATE TABLE "predictions" (
    "match_id" TEXT NOT NULL,
    "game_number" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "bucket" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_seq" INTEGER,
    "actual_runs" INTEGER,
    "points" INTEGER,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("match_id","game_number","innings","over","user_id")
);

-- CreateIndex
CREATE INDEX "predictions_user_id_match_id_idx" ON "predictions"("user_id", "match_id");

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "predictions"
  ADD CONSTRAINT "prediction_target" CHECK (
    "game_number" > 0 AND "innings" IN (1, 2) AND "over" BETWEEN 1 AND 20
  ),
  ADD CONSTRAINT "prediction_bucket" CHECK ("bucket" IN ('0-5', '6-10', '11+')),
  -- Unplayed overs are voided with a settlement sequence but no score.
  ADD CONSTRAINT "prediction_result" CHECK (
    ("settled_seq" IS NULL OR "settled_seq" > 0) AND
    (("points" IS NULL AND "actual_runs" IS NULL) OR
     ("settled_seq" IS NOT NULL AND "actual_runs" IS NOT NULL AND "actual_runs" >= 0
      AND "points" IS NOT NULL AND "points" IN (0, 3, 10)))
  );

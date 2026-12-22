-- CreateEnum
CREATE TYPE "Extra" AS ENUM ('none', 'wide', 'noBall');

-- CreateTable
CREATE TABLE "teams" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "players" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "home_id" TEXT NOT NULL,
    "away_id" TEXT NOT NULL,
    "overs" INTEGER NOT NULL DEFAULT 20,
    "last_seq" INTEGER NOT NULL DEFAULT 0,
    "next_ball_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "games" (
    "match_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "winner_id" TEXT,

    CONSTRAINT "games_pkey" PRIMARY KEY ("match_id","number")
);

-- CreateTable
CREATE TABLE "innings" (
    "match_id" TEXT NOT NULL,
    "game_number" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "batting_id" TEXT NOT NULL,
    "target" INTEGER,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "innings_pkey" PRIMARY KEY ("match_id","game_number","number")
);

-- CreateTable
CREATE TABLE "balls" (
    "match_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "game_number" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "ball" INTEGER NOT NULL,
    "striker_id" TEXT NOT NULL,
    "non_striker_id" TEXT NOT NULL,
    "bowler_id" TEXT NOT NULL,
    "bat_runs" INTEGER NOT NULL,
    "extra" "Extra" NOT NULL DEFAULT 'none',
    "is_wicket" BOOLEAN NOT NULL DEFAULT false,
    "total_runs" INTEGER NOT NULL,
    "total_wickets" INTEGER NOT NULL,
    "legal_balls" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balls_pkey" PRIMARY KEY ("match_id","seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "players_team_id_position_key" ON "players"("team_id", "position");

-- CreateIndex
CREATE INDEX "balls_match_id_game_number_innings_seq_idx" ON "balls"("match_id", "game_number", "innings", "seq");

-- AddForeignKey
ALTER TABLE "players" ADD CONSTRAINT "players_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_home_id_fkey" FOREIGN KEY ("home_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_away_id_fkey" FOREIGN KEY ("away_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "games" ADD CONSTRAINT "games_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "games" ADD CONSTRAINT "games_winner_id_fkey" FOREIGN KEY ("winner_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_match_id_game_number_fkey" FOREIGN KEY ("match_id", "game_number") REFERENCES "games"("match_id", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "innings" ADD CONSTRAINT "innings_batting_id_fkey" FOREIGN KEY ("batting_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_game_number_innings_fkey" FOREIGN KEY ("match_id", "game_number", "innings") REFERENCES "innings"("match_id", "game_number", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_striker_id_fkey" FOREIGN KEY ("striker_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_non_striker_id_fkey" FOREIGN KEY ("non_striker_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_bowler_id_fkey" FOREIGN KEY ("bowler_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The demo represents wides as one extra, no-balls as one extra plus bat runs,
-- and all dismissals as bowled. Illegal balls can repeat an over/ball position.
ALTER TABLE "matches" ADD CHECK ("home_id" <> "away_id" AND "overs" BETWEEN 1 AND 20 AND "last_seq" >= 0);
ALTER TABLE "players" ADD CHECK ("position" BETWEEN 1 AND 11);
ALTER TABLE "games" ADD CHECK ("number" > 0 AND ("winner_id" IS NULL OR "ended_at" IS NOT NULL));
ALTER TABLE "innings" ADD CHECK (
  ("number" = 1 AND "target" IS NULL) OR
  ("number" = 2 AND "target" IS NOT NULL AND "target" > 0)
);
ALTER TABLE "balls" ADD CHECK (
  "seq" > 0 AND "over" BETWEEN 1 AND 20 AND "ball" BETWEEN 1 AND 6 AND
  "striker_id" <> "non_striker_id" AND "bowler_id" NOT IN ("striker_id", "non_striker_id") AND
  "bat_runs" IN (0,1,2,3,4,6) AND ("extra" <> 'wide' OR "bat_runs" = 0) AND
  (NOT "is_wicket" OR ("bat_runs" = 0 AND "extra" = 'none')) AND
  "total_runs" >= 0 AND "total_wickets" BETWEEN 0 AND 10 AND
  "legal_balls" = ("over" - 1) * 6 + "ball" - CASE WHEN "extra" = 'none' THEN 0 ELSE 1 END
);

-- Fictional lineups in batting order. Positions 7 through 11 rotate as bowlers.
INSERT INTO teams (id, name) VALUES ('IND', 'India'), ('AUS', 'Australia');
INSERT INTO players (id, team_id, position, name) VALUES
  ('IND01','IND',1,'Aarav Malhotra'), ('IND02','IND',2,'Ishaan Kulkarni'),
  ('IND03','IND',3,'Kabir Mehta'), ('IND04','IND',4,'Vihaan Shah'),
  ('IND05','IND',5,'Aditya Nair'), ('IND06','IND',6,'Rohan Sethi'),
  ('IND07','IND',7,'Arjun Das'), ('IND08','IND',8,'Nikhil Rao'),
  ('IND09','IND',9,'Dhruv Joshi'), ('IND10','IND',10,'Atharv Gill'),
  ('IND11','IND',11,'Yash Menon'),
  ('AUS01','AUS',1,'Finn Wallace'), ('AUS02','AUS',2,'Eli Fraser'),
  ('AUS03','AUS',3,'Lachlan Reed'), ('AUS04','AUS',4,'Oliver Marsh'),
  ('AUS05','AUS',5,'Hugo Fletcher'), ('AUS06','AUS',6,'Angus Doyle'),
  ('AUS07','AUS',7,'Jack Nolan'), ('AUS08','AUS',8,'Ethan Bennett'),
  ('AUS09','AUS',9,'Max Curtis'), ('AUS10','AUS',10,'Leo Spencer'),
  ('AUS11','AUS',11,'Archie Wells');
INSERT INTO matches (id, home_id, away_id) VALUES ('demo','IND','AUS');

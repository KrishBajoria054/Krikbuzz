-- Preserve every prior player FK, including pending commentary and games in progress.
BEGIN;
ALTER TABLE "players" ADD COLUMN "lineup" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "games" ADD COLUMN "lineup" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "balls" ADD COLUMN "dismissal" TEXT;
ALTER TABLE "balls" ADD CONSTRAINT "dismissal_kind" CHECK
  ("dismissal" IS NULL OR ("is_wicket" AND "dismissal" IN ('caught', 'bowled', 'lbw', 'stumped')));
DROP INDEX "players_team_id_position_key";
CREATE UNIQUE INDEX "players_team_id_lineup_position_key" ON "players" ("team_id", "lineup", "position");

-- Cricsheet registry IDs, batting order of 1478910, Gold Coast, 6 November 2025.
INSERT INTO players (id, team_id, lineup, position, name) VALUES
 ('f29185a1','IND',2,1,'Abhishek Sharma'), ('b4b99816','IND',2,2,'Shubman Gill'),
 ('a4e37e47','IND',2,3,'Shivam Dube'), ('271f83cd','IND',2,4,'Suryakumar Yadav'),
 ('b0482a1d','IND',2,5,'Tilak Varma'), ('800d2d97','IND',2,6,'Jitesh Sharma'),
 ('f19ccfad','IND',2,7,'Washington Sundar'), ('2e171977','IND',2,8,'Axar Patel'),
 ('244048f6','IND',2,9,'Arshdeep Singh'), ('5b7ab5a9','IND',2,10,'Varun Chakravarthy'),
 ('462411b3','IND',2,11,'Jasprit Bumrah'),
 ('3d8feaf8','AUS',2,1,'Mitchell Marsh'), ('a90e53ec','AUS',2,2,'Matthew Short'),
 ('989889ff','AUS',2,3,'Josh Inglis'), ('f1f99156','AUS',2,4,'Tim David'),
 ('39086549','AUS',2,5,'Josh Philippe'), ('d9273ee7','AUS',2,6,'Marcus Stoinis'),
 ('b681e71e','AUS',2,7,'Glenn Maxwell'), ('e1b9f3a9','AUS',2,8,'Ben Dwarshuis'),
 ('3b53243a','AUS',2,9,'Xavier Bartlett'), ('9eb1455b','AUS',2,10,'Nathan Ellis'),
 ('14f96089','AUS',2,11,'Adam Zampa');
COMMIT;

-- Run with psql against a development database or replica. No writes.
-- Optionally pass -v through=64284 to reproduce the audit cutoff.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
\if :{?through}
\else
SELECT last_seq AS through FROM matches WHERE id = 'demo' \gset
\endif

-- The primary key guarantees uniqueness. Check continuity and recompute
-- cumulative totals, the slot before each ball and the free-hit restriction.
WITH deliveries AS (
  SELECT *, row_number() OVER (ORDER BY seq) AS expected_seq,
         sum(bat_runs + (extra <> 'none')::int) OVER period AS runs,
         count(*) FILTER (WHERE is_wicket) OVER period AS wickets,
         count(*) FILTER (WHERE extra = 'none') OVER period AS legal,
         count(*) FILTER (WHERE extra = 'none') OVER prior AS before_ball,
         max(seq) FILTER (WHERE extra = 'noBall') OVER prior AS last_no_ball,
         max(seq) FILTER (WHERE extra = 'none') OVER prior AS last_legal
  FROM balls WHERE match_id = 'demo' AND seq <= :through
  WINDOW period AS (PARTITION BY game_number, innings ORDER BY seq),
         prior AS (period ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
)
SELECT :through AS expected_count, count(*) AS stored,
       count(*) FILTER (WHERE seq <> expected_seq) AS sequence_errors,
       count(*) FILTER (WHERE (total_runs, total_wickets, legal_balls)
                           <> (runs, wickets, legal)) AS score_errors,
       count(*) FILTER (WHERE "over" <> 1 + before_ball / 6
                           OR ball <> 1 + before_ball % 6) AS slot_errors,
       count(*) FILTER (WHERE is_wicket AND
         (extra <> 'none' OR bat_runs <> 0 OR last_no_ball > coalesce(last_legal, 0)))
         AS invalid_wickets
FROM deliveries;

-- Take lag before filtering so the first ball has its preceding interval.
WITH times AS (
  SELECT seq, created_at, commentary, commentary_source,
         extract(epoch FROM created_at - lag(created_at) OVER (ORDER BY seq)) AS gap,
         max(created_at) OVER () AS cutoff
  FROM balls WHERE match_id = 'demo' AND seq <= :through
)
SELECT min(seq), max(seq), count(gap) AS intervals,
       round(percentile_cont(0.95) WITHIN GROUP (ORDER BY gap)::numeric, 3) AS p95_s,
       max(gap) AS max_s, count(*) FILTER (WHERE gap > 3) AS over_3s,
       count(*) FILTER (WHERE commentary_source = 'model') AS model,
       count(*) FILTER (WHERE commentary_source = 'fallback') AS fallback,
       count(*) FILTER (WHERE coalesce(trim(commentary), '') = '') AS blank
FROM times WHERE created_at > cutoff - interval '1 hour';

-- Require exactly one recap per completed innings, attached to its last ball.
WITH finishes AS (
  SELECT i.game_number, i.number, max(b.seq) AS closing_seq,
         max(b.seq) FILTER (WHERE b.innings_summary IS NOT NULL) AS summary_seq,
         count(b.innings_summary) AS recaps
  FROM innings i JOIN balls b ON (b.match_id, b.game_number, b.innings)
                              = (i.match_id, i.game_number, i.number)
  JOIN balls cutoff ON cutoff.match_id = i.match_id AND cutoff.seq = :through
  WHERE i.match_id = 'demo' AND i.ended_at <= cutoff.created_at
    AND i.ended_at > cutoff.created_at - interval '24 hours' AND b.seq <= :through
  GROUP BY i.game_number, i.number
)
SELECT count(*) AS ended,
       count(*) FILTER (WHERE recaps = 1 AND summary_seq = closing_seq
          AND jsonb_array_length(b.innings_summary->'highlights') = 3) AS valid_shape,
       count(*) FILTER (WHERE b.innings_summary->>'source' = 'model') AS model
FROM finishes LEFT JOIN balls b ON b.match_id = 'demo' AND b.seq = summary_seq;

-- Independently recompute settled picks from ball outcomes. A void pick
-- for an over that never began should have null runs and points.
WITH picks AS (
  SELECT p.bucket, p.actual_runs, p.points, (
    SELECT sum(b.bat_runs + (b.extra <> 'none')::int) FROM balls b
    WHERE (b.match_id, b.game_number, b.innings, b."over")
        = (p.match_id, p.game_number, p.innings, p."over") AND b.seq <= :through
  ) AS runs
  FROM predictions p WHERE p.match_id = 'demo' AND p.settled_seq <= :through
)
SELECT count(*) AS settled, count(*) FILTER (WHERE actual_runs IS DISTINCT FROM runs
  OR points IS DISTINCT FROM CASE
    WHEN runs IS NULL THEN NULL
    WHEN (runs <= 5 AND bucket = '0-5') OR (runs BETWEEN 6 AND 10 AND bucket = '6-10')
      OR (runs >= 11 AND bucket = '11+') THEN 10
    WHEN bucket = '6-10' OR runs BETWEEN 6 AND 10 THEN 3
    ELSE 0 END) AS inconsistent
FROM picks;
ROLLBACK;

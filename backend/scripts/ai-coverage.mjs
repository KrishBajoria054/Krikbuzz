import { getDatabase } from "../dist/db.js";

const db = getDatabase();
const matchId = process.env.SIMULATOR_MATCH_ID || "demo";
const size = Number(process.argv[2] ?? 100);
const through = process.argv[3] === undefined ? null : Number(process.argv[3]);
try {
  if (!Number.isInteger(size) || size < 1 || size > 10000) throw new Error("Choose 1 to 10000 deliveries");
  if (through !== null && (!Number.isSafeInteger(through) || through < size || through > 2147483647)) {
    throw new Error("Choose a final sequence at least as large as the window");
  }
  const [report] = await db.$queryRaw`
    WITH recent AS (
      SELECT seq, created_at, commentary_source, analysis_due, innings_summary
      FROM balls WHERE match_id = ${matchId} AND seq <= ${through ?? 2147483647}
      ORDER BY seq DESC LIMIT ${size}
    )
    SELECT min(seq) AS first, max(seq) AS last,
      count(*)::int AS sampled,
      count(*) FILTER (WHERE commentary_source = 'model')::int AS model,
      count(*) FILTER (WHERE commentary_source = 'fallback')::int AS fallback,
      count(*) FILTER (WHERE analysis_due IS NOT NULL)::int AS pending,
      count(*) FILTER (WHERE commentary_source IS NULL AND analysis_due IS NULL)::int AS unlabelled,
      count(*) FILTER (WHERE innings_summary->>'source' = 'model')::int AS "modelRecaps",
      count(*) FILTER (WHERE innings_summary->>'source' = 'fallback')::int AS "fallbackRecaps",
      (SELECT round(extract(epoch FROM now() - min(created_at)))::int FROM balls
        WHERE match_id = ${matchId} AND analysis_due IS NOT NULL) AS "oldestPendingSeconds"
    FROM recent
  `;
  console.log({ matchId, ...report });
  const incomplete = through !== null && (report.last !== through || report.first !== through - size + 1 ||
    report.sampled !== size || report.pending > 0);
  if (incomplete || !report.sampled || report.fallback || report.unlabelled || report.fallbackRecaps ||
      (through === null && report.oldestPendingSeconds > 30)) process.exitCode = 1;
} finally {
  await db.$disconnect();
}

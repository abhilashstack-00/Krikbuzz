// Converting balls between the engine's shape (camelCase) and database rows (snake_case).

const INSERT_BALL = `
  INSERT INTO balls (match_id, seq, loop, innings, over_no, ball_no, batting_team, striker, non_striker,
                     bowler, bat_runs, extras, extra_type, is_legal, wicket_kind, dismissed, how)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`;

const insertParams = (matchId, seq, b) => [
  matchId, seq, b.loop, b.innings, b.over, b.ball, b.battingTeam, b.striker, b.nonStriker,
  b.bowler, b.batRuns, b.extras, b.extraType, b.isLegal, b.wicketKind, b.dismissed, b.how,
];

const fromRow = (r) => ({
  matchId: r.match_id,
  seq: Number(r.seq), // BIGINT arrives as a string from pg
  loop: r.loop,
  innings: r.innings,
  over: r.over_no,
  ball: r.ball_no,
  battingTeam: r.batting_team,
  striker: r.striker,
  nonStriker: r.non_striker,
  bowler: r.bowler,
  batRuns: r.bat_runs,
  extras: r.extras,
  extraType: r.extra_type,
  isLegal: r.is_legal,
  wicketKind: r.wicket_kind,
  dismissed: r.dismissed,
  how: r.how,
  ai: r.commentary, // null until the AI has written about it
});

// Every saved ball after `since` in order, up to and including `upTo`.
async function ballsAfter(pool, matchId, since, upTo) {
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq',
    [matchId, since, upTo]
  );
  return rows.map(fromRow);
}

// Adds the AI's sentences to balls that were saved without them.
const saveCommentary = (pool, matchId, balls) => pool.query(
  `UPDATE balls SET commentary = written.ai
     FROM unnest($2::bigint[], $3::text[]) AS written (seq, ai)
    WHERE balls.match_id = $1 AND balls.seq = written.seq`,
  [matchId, balls.map((b) => b.seq), balls.map((b) => b.ai)]
);

module.exports = { INSERT_BALL, insertParams, fromRow, ballsAfter, saveCommentary };

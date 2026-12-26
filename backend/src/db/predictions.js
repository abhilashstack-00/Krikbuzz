// Predictions in the database: giving out the points, and the leaderboard.

const { BUCKETS, pointsFor } = require('../cricket/predictions.mjs');

// Gives everyone who predicted this over their points. The runner calls it inside the
// transaction that saves the over's last ball, so a finished over always has its points, even
// if the server crashes a moment later.
async function scoreOver(client, matchId, { loop, innings, over, runs }) {
  await client.query(
    `UPDATE predictions p SET points = b.points
       FROM unnest($5::text[], $6::smallint[]) AS b (id, points)
      WHERE p.match_id = $1 AND p.loop = $2 AND p.innings = $3 AND p.over_no = $4
        AND p.bucket = b.id AND p.points IS NULL`,
    [matchId, loop, innings, over, BUCKETS.map((b) => b.id), BUCKETS.map((b) => pointsFor(b.id, runs))]
  );
}

// Everyone who has had an over scored in this match, all its loops together. People level on points
// share a rank, and the totals are added up from the predictions each time, like the scorecard.
const STANDINGS = `
  SELECT user_id, sum(points)::int AS points, rank() OVER (ORDER BY sum(points) DESC)::int AS rank
    FROM predictions WHERE match_id = $1 AND points IS NOT NULL GROUP BY user_id`;

async function topFans(pool, matchId, howMany) {
  const { rows } = await pool.query(
    `SELECT s.rank, s.points, u.id, u.name FROM (${STANDINGS}) s JOIN users u ON u.id = s.user_id
      ORDER BY s.rank, u.id LIMIT $2`,
    [matchId, howMany]
  );
  return rows.map((r) => ({ rank: r.rank, userId: Number(r.id), name: r.name, points: r.points }));
}

// One fan's rank and points, or null until they've had an over scored.
async function standingOf(pool, matchId, userId) {
  const { rows: [standing] } = await pool.query(`SELECT rank, points FROM (${STANDINGS}) s WHERE user_id = $2`, [matchId, userId]);
  return standing ?? null;
}

module.exports = { scoreOver, topFans, standingOf };

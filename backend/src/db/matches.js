// Reads a match from the database, for the API and the live feed.

const { currentScore, nextOver } = require('../cricket/live.mjs');
const { fromRow } = require('./balls');

// The match with its current loop, both teams, and that loop's balls in order.
async function loadMatch(pool, id) {
  const { rows: [m] } = await pool.query(
    `SELECT m.id, m.home_team, m.away_team, m.venue, m.overs_per_innings, m.status, m.current_loop, m.last_seq,
            l.toss_winner, l.toss_decision, l.batting_first, l.finished_at, l.result_text
       FROM matches m
       LEFT JOIN match_loops l ON l.match_id = m.id AND l.loop = m.current_loop
      WHERE m.id = $1`,
    [id]
  );
  if (!m) return null;
  const { rows: teams } = await pool.query('SELECT id, name, short, color FROM teams WHERE id = ANY($1)', [[m.home_team, m.away_team]]);
  // A ball can land between these queries. Stopping at last_seq leaves it out, so the score
  // always matches the lastSeq sent with it, and a client can ask for everything after that.
  const { rows: balls } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND loop = $2 AND seq <= $3 ORDER BY seq',
    [id, m.current_loop, m.last_seq]
  );
  return { m, teams: new Map(teams.map((t) => [t.id, t])), balls: balls.map(fromRow) };
}

// Everyone in the two teams. m is the match's row from loadMatch().
async function loadPlayers(pool, m) {
  const { rows } = await pool.query('SELECT id, name, team_id AS team FROM players WHERE team_id = ANY($1)', [[m.home_team, m.away_team]]);
  return rows;
}

// The facts about a match that the balls can't tell you. battingFirst and toss are null until
// the demo starts for the first time.
function matchFacts({ m, teams }) {
  return {
    id: m.id,
    venue: m.venue,
    oversPerInnings: m.overs_per_innings,
    loop: m.current_loop,
    home: teams.get(m.home_team),
    away: teams.get(m.away_team),
    toss: m.batting_first ? { winner: m.toss_winner, decision: m.toss_decision } : null,
    battingFirst: m.batting_first,
    result: m.finished_at ? m.result_text : null,
  };
}

// The facts plus the live score, for the API. innings is buildScorecard(balls).
function summary({ m, teams, balls }, innings) {
  const score = m.batting_first
    ? currentScore(innings, {
      oversPerInnings: m.overs_per_innings,
      battingFirst: m.batting_first,
      bowlingFirst: m.batting_first === m.home_team ? m.away_team : m.home_team,
    })
    : null;
  return {
    ...matchFacts({ m, teams }),
    status: m.status,
    lastSeq: Number(m.last_seq),
    score,
    nextOver: nextOver({ score, lastBall: balls.at(-1), oversPerInnings: m.overs_per_innings, finished: m.finished_at !== null }),
  };
}

module.exports = { loadMatch, loadPlayers, matchFacts, summary };

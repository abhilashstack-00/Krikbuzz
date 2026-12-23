// GET /api/matches                 every match: teams, loop, live score, next over to predict
// GET /api/matches/:id/scorecard   the full scorecard of the current loop
//
// Everything here is worked out from the saved balls, so the answer is the same whichever
// server happens to be running the simulator.

const express = require('express');
const { buildScorecard } = require('../cricket/scorecard.mjs');
const { currentScore, nextOver } = require('../cricket/live.mjs');
const { fromRow } = require('../db/balls');
const { HttpError } = require('../http/errors');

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

function summary({ m, teams, balls }, innings) {
  const started = m.batting_first !== null; // no loop row yet means the demo has never started
  const finished = m.finished_at !== null;
  const score = started
    ? currentScore(innings, {
      oversPerInnings: m.overs_per_innings,
      battingFirst: m.batting_first,
      bowlingFirst: m.batting_first === m.home_team ? m.away_team : m.home_team,
    })
    : null;
  return {
    id: m.id,
    venue: m.venue,
    status: m.status,
    loop: m.current_loop,
    lastSeq: Number(m.last_seq),
    home: teams.get(m.home_team),
    away: teams.get(m.away_team),
    toss: started ? { winner: m.toss_winner, decision: m.toss_decision } : null,
    score,
    nextOver: nextOver({ score, lastBall: balls.at(-1), oversPerInnings: m.overs_per_innings, finished }),
    result: finished ? m.result_text : null,
  };
}

function matchRoutes({ pool }) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const { rows } = await pool.query('SELECT id FROM matches ORDER BY id');
    const matches = [];
    for (const { id } of rows) {
      const data = await loadMatch(pool, id);
      matches.push(summary(data, buildScorecard(data.balls)));
    }
    res.json({ matches });
  });

  router.get('/:id/scorecard', async (req, res) => {
    const data = await loadMatch(pool, req.params.id);
    if (!data) throw new HttpError(404, 'No match with that id');
    const { rows: players } = await pool.query('SELECT id, name FROM players WHERE team_id = ANY($1)', [[data.m.home_team, data.m.away_team]]);
    const names = new Map(players.map((p) => [p.id, p.name]));
    const innings = buildScorecard(data.balls);
    res.json({
      ...summary(data, innings),
      innings: innings.map((inn) => ({
        ...inn,
        batters: inn.batters.map((c) => ({ ...c, name: names.get(c.id) })),
        bowlers: inn.bowlers.map((c) => ({ ...c, name: names.get(c.id) })),
        fallOfWickets: inn.fallOfWickets.map((f) => ({ ...f, name: names.get(f.player) })),
      })),
    });
  });

  return router;
}

module.exports = { matchRoutes };

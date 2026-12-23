// GET /api/matches                 every match: teams, loop, live score, next over to predict
// GET /api/matches/:id/scorecard   the full scorecard of the current loop
//
// Everything here is worked out from the saved balls, so the answer is the same whichever
// server happens to be running the simulator.

const express = require('express');
const { buildScorecard } = require('../cricket/scorecard.mjs');
const { loadMatch, summary } = require('../db/matches');
const { HttpError } = require('../http/errors');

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

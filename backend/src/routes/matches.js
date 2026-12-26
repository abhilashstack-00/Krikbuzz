// GET /api/matches                       every match: teams, loop, live score, next over to predict
// GET /api/matches/:id/scorecard         the full scorecard of the current loop
// GET /api/matches/:id/balls?since=123   every ball after number 123, for an app without a WebSocket
//
// Everything here is worked out from the saved balls, so the answer is the same whichever
// server happens to be running the simulator.

const express = require('express');
const { describeBall } = require('../cricket/format');
const { buildScorecard } = require('../cricket/scorecard.mjs');
const { ballsAfter } = require('../db/balls');
const { loadMatch, loadPlayers, summary } = require('../db/matches');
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
    const names = new Map((await loadPlayers(pool, data.m)).map((p) => [p.id, p.name]));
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

  router.get('/:id/balls', async (req, res) => {
    const { id } = req.params;
    const since = Number(req.query.since ?? 0);
    if (!Number.isSafeInteger(since) || since < 0) throw new HttpError(400, 'since must be the number of a ball, or 0');
    const { rows: [m] } = await pool.query('SELECT home_team, away_team, last_seq FROM matches WHERE id = $1', [id]);
    if (!m) throw new HttpError(404, 'No match with that id');
    const players = Object.fromEntries((await loadPlayers(pool, m)).map((p) => [p.id, p]));
    const balls = await ballsAfter(pool, id, since, m.last_seq);
    res.json({ balls: balls.map((b) => ({ ...b, commentary: describeBall({ players }, b) })) });
  });

  return router;
}

module.exports = { matchRoutes };

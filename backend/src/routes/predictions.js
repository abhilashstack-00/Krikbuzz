// POST /api/predictions               { matchId, innings, over, bucket } -> 201 { prediction }
// GET  /api/predictions?matchId=demo  your predictions in the current match, newest first
//
// Both need a login. One over is open at a time: the one after the over being bowled, which
// /api/matches calls nextOver. It locks at its own first ball. Overs count from 0, and bucket is
// an id from cricket/predictions.mjs.

const express = require('express');
const { BUCKETS } = require('../cricket/predictions.mjs');
const { buildScorecard } = require('../cricket/scorecard.mjs');
const { loadMatch, summary } = require('../db/matches');
const { HttpError } = require('../http/errors');

// A prediction as the client sees it. 'void' means the innings ended before the over did, or
// before it was bowled at all, so it doesn't count for or against anyone.
function toPrediction(row, match) {
  const inningsEnded = match.result !== null || row.innings < match.score.innings;
  let status = 'waiting';
  if (row.points !== null) status = 'scored';
  else if (inningsEnded) status = 'void';
  return { innings: row.innings, over: row.over_no, bucket: row.bucket, points: row.points, status };
}

function predictionRoutes({ pool, auth }) {
  const router = express.Router();
  router.use(auth.requireUser);

  async function currentMatch(id) {
    if (typeof id !== 'string') throw new HttpError(400, 'Say which match with matchId');
    const data = await loadMatch(pool, id);
    if (!data) throw new HttpError(404, 'No match with that id');
    return summary(data, buildScorecard(data.balls));
  }

  router.post('/', async (req, res) => {
    const { matchId, innings, over, bucket } = req.body ?? {};
    if (!Number.isInteger(innings) || !Number.isInteger(over)) throw new HttpError(400, 'innings and over must be whole numbers');
    if (!BUCKETS.some((b) => b.id === bucket)) throw new HttpError(400, `bucket must be one of: ${BUCKETS.map((b) => b.id).join(', ')}`);

    // The over's first ball can land between this check and the insert. That's fair, because the
    // ball hadn't been announced when the fan sent this.
    const match = await currentMatch(matchId);
    const open = match.nextOver;
    const isTooLate = !open || innings < open.innings || (innings === open.innings && over < open.over);
    if (isTooLate) throw new HttpError(409, 'Too late for that over');
    if (innings !== open.innings || over !== open.over) throw new HttpError(409, 'That over is not open yet');

    // The loop comes from the server, because the client doesn't know there is one. The table
    // allows one row per fan and over, so of two requests at once only the first gets a row.
    const { rows: [row] } = await pool.query(
      `INSERT INTO predictions (user_id, match_id, loop, innings, over_no, bucket) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING innings, over_no, bucket, points`,
      [req.user.id, matchId, match.loop, innings, over, bucket]
    );
    if (!row) throw new HttpError(409, 'You have already predicted that over');
    res.status(201).json({ prediction: toPrediction(row, match) });
  });

  router.get('/', async (req, res) => {
    // The match has to be read first. The other way round, an innings that ended in between would
    // make its last over look void, although it does have points by then.
    const match = await currentMatch(req.query.matchId);
    const { rows } = await pool.query(
      `SELECT innings, over_no, bucket, points FROM predictions
        WHERE user_id = $1 AND match_id = $2 AND loop = $3 ORDER BY innings DESC, over_no DESC`,
      [req.user.id, match.id, match.loop]
    );
    res.json({ predictions: rows.map((row) => toPrediction(row, match)) });
  });

  return router;
}

module.exports = { predictionRoutes };

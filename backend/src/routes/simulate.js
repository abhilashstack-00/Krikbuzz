// POST /api/matches/:id/simulate   (admins only)
// Starts the simulated match afresh: abandons the current loop, and on its next tick the simulator
// begins a new one with a new toss.

const express = require('express');
const { HttpError } = require('../http/errors');

function simulateRoutes({ runner, auth }) {
  const router = express.Router({ mergeParams: true });

  router.post('/', auth.requireUser, auth.requireAdmin, (req, res) => {
    if (!runner || runner.matchId !== req.params.id) throw new HttpError(404, 'No match with that id runs on this server');
    // snapshot() is empty while this server waits for another one to let go of the match.
    if (!runner.snapshot()) throw new HttpError(503, 'The simulator is not running on this server right now');
    runner.requestRestart('Abandoned: restarted by an admin');
    res.status(202).json({ message: 'Done. The next ball will be the first of a new match.' });
  });

  return router;
}

module.exports = { simulateRoutes };

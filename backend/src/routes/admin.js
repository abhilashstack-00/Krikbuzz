// POST /api/admin/matches/:id/restart   (admins only)
// Abandons the current loop of the demo. The simulator starts a new one, with a new toss,
// on its next tick.

const express = require('express');
const { HttpError } = require('../http/errors');

function adminRoutes({ runner, auth }) {
  const router = express.Router();
  router.use(auth.requireUser, auth.requireAdmin);

  router.post('/matches/:id/restart', (req, res) => {
    if (!runner || runner.matchId !== req.params.id) throw new HttpError(404, 'No match with that id runs on this server');
    // snapshot() is empty while this server waits for another one to let go of the match.
    if (!runner.snapshot()) throw new HttpError(503, 'The simulator is not running on this server right now');
    runner.requestRestart('Abandoned: restarted by an admin');
    res.status(202).json({ message: 'Restarting. A new loop starts on the next tick, within 30 seconds.' });
  });

  return router;
}

module.exports = { adminRoutes };

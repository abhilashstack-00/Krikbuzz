// GET /api/matches/:id/leaderboard   { leaderboard, me }
// leaderboard is the 100 fans with the most points. me is your own rank and points if you're logged in
// and have had an over scored, and null otherwise.

const express = require('express');
const { topFans, standingOf } = require('../db/predictions');
const { requireMatch } = require('../http/requireMatch');

function leaderboardRoutes({ pool, auth }) {
  const router = express.Router({ mergeParams: true });

  router.get('/', requireMatch(pool), auth.optionalUser, async (req, res) => {
    const { id } = req.params;
    res.json({
      leaderboard: await topFans(pool, id, 100),
      me: req.user && await standingOf(pool, id, req.user.id),
    });
  });

  return router;
}

module.exports = { leaderboardRoutes };

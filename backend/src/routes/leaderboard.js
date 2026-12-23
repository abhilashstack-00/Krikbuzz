// GET /api/leaderboard   { top, me }
// top is the 20 fans with the most points. me is your own rank and points if you're logged in and
// have had an over scored, and null otherwise.

const express = require('express');
const { topFans, standingOf } = require('../db/predictions');

function leaderboardRoutes({ pool, auth }) {
  const router = express.Router();

  router.get('/', auth.optionalUser, async (req, res) => {
    res.json({
      top: await topFans(pool),
      me: req.user && await standingOf(pool, req.user.id),
    });
  });

  return router;
}

module.exports = { leaderboardRoutes };

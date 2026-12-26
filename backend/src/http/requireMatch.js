// 404 for a match that doesn't exist, for routes under /api/matches/:id that don't read the match.

const { HttpError } = require('./errors');

const requireMatch = (pool) => async (req, res, next) => {
  const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
  if (rowCount === 0) throw new HttpError(404, 'No match with that id');
  next();
};

module.exports = { requireMatch };

// Login tokens and the middleware that checks them.
//
// A token is a JWT that only says which user it belongs to (sub = the user id) and when it
// expires. The role is read from the database on every request, so promoting or deleting a
// user takes effect at once, and nobody can edit a token to make themselves an admin.

const jwt = require('jsonwebtoken');
const { HttpError } = require('./errors');

const TOKEN_LIFETIME = '7d';

// The user fields that are safe to send to the client. Never the password hash.
const publicUser = (u) => ({ id: Number(u.id), email: u.email, name: u.name, role: u.role });

function createAuth({ pool, jwtSecret }) {
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET is missing or shorter than 32 characters. See backend/.env.example.');
  }

  const signToken = (user) => jwt.sign({ sub: String(user.id) }, jwtSecret, { algorithm: 'HS256', expiresIn: TOKEN_LIFETIME });

  // The user whose token came with the request ("Authorization: Bearer <token>"), or null if none
  // did. 401 if the token isn't valid or the user no longer exists.
  async function userFrom(req) {
    const header = req.get('authorization');
    if (!header) return null;
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Log in first');
    let userId;
    try {
      // Naming the algorithm stops a forged token from picking a weaker one.
      userId = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }).sub;
    } catch {
      throw new HttpError(401, 'Your login has expired or is not valid. Log in again.');
    }
    const { rows: [user] } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [userId]);
    if (!user) throw new HttpError(401, 'This account no longer exists');
    return publicUser(user);
  }

  // 401 for anyone who isn't logged in. Puts the user on req.user.
  async function requireUser(req, res, next) {
    req.user = await userFrom(req);
    if (!req.user) throw new HttpError(401, 'Log in first');
    next();
  }

  // For pages anyone can see that show a bit more to someone who is logged in. An expired token is
  // still a 401 here, so the site finds out that it has to ask for a new login.
  async function optionalUser(req, res, next) {
    req.user = await userFrom(req);
    next();
  }

  // Goes after requireUser. 403 for anyone who isn't an admin.
  function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can do that');
    next();
  }

  return { signToken, requireUser, optionalUser, requireAdmin };
}

module.exports = { createAuth, publicUser };

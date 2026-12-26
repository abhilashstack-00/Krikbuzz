// POST /api/auth/signup   { email, password, name } -> 201 { token, user }
// POST /api/auth/login    { email, password }       -> 200 { token, user }
// GET  /api/auth/me       the logged-in user

const express = require('express');
// Not bcryptjs: that one runs on the same thread as everything else, and 20 people logging in at
// once held a ball up for over a second. This one checks passwords on other threads.
const bcrypt = require('bcrypt');
const { publicUser } = require('../http/auth');
const { HttpError } = require('../http/errors');
const { rateLimit } = require('../http/rateLimit');
const { hasAbuse } = require('../moderation/wordFilter');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Login checks the password against this when the email is unknown. That way a wrong email
// takes as long as a wrong password, and the timing doesn't reveal who has an account.
const NO_USER_HASH = bcrypt.hashSync('no such user', 10);

const text = (v) => (typeof v === 'string' ? v.trim() : '');

function authRoutes({ pool, auth, rateLimits }) {
  const router = express.Router();
  // Per IP address: 10 wrong passwords in 15 minutes and 200 sign-ups in an hour. A mobile network
  // puts many phones behind one address, so the second limit is only low enough to stop a script.
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 10, counts: [401], ...rateLimits.login });
  const signupLimit = rateLimit({ windowMs: 60 * 60_000, max: 200, counts: [201, 409], ...rateLimits.signup });

  router.post('/signup', signupLimit, async (req, res) => {
    const email = text(req.body?.email).toLowerCase();
    const name = text(req.body?.name);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (email.length > 254 || !EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address');
    // bcrypt only looks at the first 72 bytes, so longer passwords are refused.
    if (password.length < 8 || Buffer.byteLength(password) > 72) throw new HttpError(400, 'Passwords must be 8 to 72 characters long');
    if (!name || name.length > 60) throw new HttpError(400, 'Enter a name of up to 60 characters');
    if (hasAbuse(name)) throw new HttpError(422, 'Choose another name. Other fans will see it.');

    const hash = await bcrypt.hash(password, 10);
    // The role never comes from the request: every new account is a fan.
    const { rows: [user] } = await pool.query(
      `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [email, hash, name]
    );
    if (!user) throw new HttpError(409, 'An account with that email already exists');
    res.status(201).json({ token: auth.signToken(user), user: publicUser(user) });
  });

  router.post('/login', loginLimit, async (req, res) => {
    const email = text(req.body?.email).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) throw new HttpError(400, 'Enter your email and password');

    const { rows: [user] } = await pool.query('SELECT id, email, name, role, password_hash FROM users WHERE email = $1', [email]);
    const ok = await bcrypt.compare(password, user ? user.password_hash : NO_USER_HASH);
    if (!user || !ok) throw new HttpError(401, 'Wrong email or password');
    res.json({ token: auth.signToken(user), user: publicUser(user) });
  });

  router.get('/me', auth.requireUser, (req, res) => res.json({ user: req.user }));

  return router;
}

module.exports = { authRoutes };

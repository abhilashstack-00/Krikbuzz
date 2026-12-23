// A small in-memory rate limiter: at most `max` requests per `windowMs` from each visitor. `by`
// says how to tell visitors apart: by IP address, or by user on routes that need a login.
// The window starts with the first request and the count resets when it ends. The counts
// live in this server's memory, which is enough while there is one server.
//
// Only replies with a status in `counts` use up the allowance. Login counts wrong passwords
// (401), so people logging in fine from one shared network don't lock each other out.
// Sign-up counts new accounts and taken emails, but not mistakes in the form (400).

const { HttpError } = require('./errors');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rateLimit({ windowMs, max, counts, by = (req) => req.ip, problem = 'Too many attempts.' }) {
  const visitors = new Map(); // who -> { used, pending, resetAt }

  // Forget windows that have ended, so the map doesn't grow forever. unref() lets the
  // process exit even though this timer is still set.
  setInterval(() => {
    const now = Date.now();
    for (const [who, v] of visitors) if (v.resetAt <= now) visitors.delete(who);
  }, windowMs).unref();

  return async (req, res, next) => {
    const who = by(req);
    let v = visitors.get(who);
    if (!v || v.resetAt <= Date.now()) {
      v = { used: 0, pending: 0, resetAt: Date.now() + windowMs };
      visitors.set(who, v);
    }
    // Requests still being answered might turn out to count. If they could use up what's
    // left, wait for them. Otherwise 50 wrong passwords sent together would all get through,
    // because none of them has failed yet.
    while (v.pending > 0 && v.used + v.pending >= max) await sleep(20);
    if (v.used >= max) {
      const seconds = Math.max(1, Math.ceil((v.resetAt - Date.now()) / 1000));
      const wait = seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
      throw new HttpError(429, `${problem} Try again in ${wait}.`, { 'Retry-After': String(seconds) });
    }
    v.pending += 1;
    res.on('close', () => {
      v.pending -= 1;
      if (counts.includes(res.statusCode)) v.used += 1;
    });
    next();
  };
}

module.exports = { rateLimit };

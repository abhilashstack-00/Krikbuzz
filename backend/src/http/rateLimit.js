// A small in-memory rate limiter: at most `max` requests per `windowMs` from each IP address.
// The window starts with the first request and the count resets when it ends. The counts
// live in this server's memory, which is enough while there is one server.
//
// Only replies with a status in `counts` use up the allowance. Login counts wrong passwords
// (401), so people logging in fine from one shared network don't lock each other out.
// Sign-up counts new accounts and taken emails, but not mistakes in the form (400).

const { HttpError } = require('./errors');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rateLimit({ windowMs, max, counts }) {
  const addresses = new Map(); // ip -> { used, pending, resetAt }

  // Forget windows that have ended, so the map doesn't grow forever. unref() lets the
  // process exit even though this timer is still set.
  setInterval(() => {
    const now = Date.now();
    for (const [ip, a] of addresses) if (a.resetAt <= now) addresses.delete(ip);
  }, windowMs).unref();

  return async (req, res, next) => {
    let a = addresses.get(req.ip);
    if (!a || a.resetAt <= Date.now()) {
      a = { used: 0, pending: 0, resetAt: Date.now() + windowMs };
      addresses.set(req.ip, a);
    }
    // Requests still being answered might turn out to count. If they could use up what's
    // left, wait for them. Otherwise 50 wrong passwords sent together would all get through,
    // because none of them has failed yet.
    while (a.pending > 0 && a.used + a.pending >= max) await sleep(20);
    if (a.used >= max) {
      const seconds = Math.max(1, Math.ceil((a.resetAt - Date.now()) / 1000));
      throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(seconds / 60)} min.`, { 'Retry-After': String(seconds) });
    }
    a.pending += 1;
    res.on('close', () => {
      a.pending -= 1;
      if (counts.includes(res.statusCode)) a.used += 1;
    });
    next();
  };
}

module.exports = { rateLimit };

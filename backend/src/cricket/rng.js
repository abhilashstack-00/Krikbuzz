// Random numbers the simulator can repeat. With the same seed you get the same match,
// which is what lets the tests check a whole game ball by ball.

// mulberry32: a tiny, well-known 32-bit generator. Returns a function giving 0 <= x < 1.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Picks a key from { key: weight }. Weights don't need to add up to 100.
function pickWeighted(weights, rng) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  for (const [key, w] of entries) {
    r -= w;
    if (r < 0) return key;
  }
  return entries[entries.length - 1][0]; // only reached through floating-point rounding
}

// Picks one from a list, all of them equally likely.
const pick = (list, rng) => list[Math.floor(rng() * list.length)];

module.exports = { mulberry32, pickWeighted, pick };

// The rules of the prediction game: guess how many runs the next over will bring. The website
// imports this file too, like scorecard.mjs, so the buttons always match the scoring.

// Lowest first. Two that are next to each other here are "one off" from each other.
export const BUCKETS = [
  { id: 'low', label: '0-5', max: 5 },
  { id: 'mid', label: '6-10', max: 10 },
  { id: 'high', label: '11+', max: Infinity },
];

export const POINTS = { right: 10, oneOff: 3 };

export const bucketFor = (runs) => BUCKETS.find((b) => runs <= b.max);

// What a pick earns when the over goes for this many runs. One off counts on both sides, so
// 6-10 always earns something.
export function pointsFor(bucketId, runs) {
  const picked = BUCKETS.findIndex((b) => b.id === bucketId);
  const distance = Math.abs(picked - BUCKETS.indexOf(bucketFor(runs)));
  if (distance === 0) return POINTS.right;
  return distance === 1 ? POINTS.oneOff : 0;
}

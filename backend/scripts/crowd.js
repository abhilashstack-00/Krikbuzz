// Watches the live match the way a crowd would. It measures how long each person waits for the match
// after connecting, and how long each ball takes from being bowled to reaching them.
//
//   npm run load-test                              50 people on http://localhost:4000 for a minute
//   npm run load-test -- https://the-live-site     the same on the live site
//   npm run load-test -- --people 200 --seconds 30
//
// Partway through, half of them lose their connection for a quarter of the time and then come
// back, to check that each one gets exactly the balls they missed.

const { WebSocket } = require('ws');

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : fallback);
const people = option('--people', 50);
const seconds = option('--seconds', 60);
const site = new URL(args.find((a) => a.startsWith('http')) ?? 'http://localhost:4000');
const feed = new URL('/ws?matchId=demo', site);
feed.protocol = site.protocol === 'https:' ? 'wss:' : 'ws:';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// How far this computer's clock is from the server's. A delay between two computers means
// nothing without it. The server read its clock somewhere between asking and hearing back, so
// the middle is the best guess, and the quickest of a few tries is the most exact.
async function compareClocks() {
  let best = { roundTrip: Infinity };
  for (let i = 0; i < 8; i += 1) {
    const asked = Date.now();
    const { time } = await (await fetch(new URL('/api/health', site))).json();
    const heard = Date.now();
    if (heard - asked < best.roundTrip) best = { roundTrip: heard - asked, ahead: Date.parse(time) - (asked + heard) / 2 };
  }
  return best;
}

async function main() {
  const clock = await compareClocks();
  const waits = []; // from connecting to having the match, in ms
  const delays = []; // from bowling a ball to having it
  // missing: how many of the balls they missed are still to come
  const fans = Array.from({ length: people }, () => ({ seqs: [], missing: 0, replayed: 0, snapshots: 0, socket: null }));

  function join(fan) {
    const last = fan.seqs.at(-1);
    const joinedAt = Date.now();
    fan.socket = new WebSocket(last ? `${feed}&since=${last}` : feed);
    fan.socket.on('error', (err) => { fan.error = err.message; });
    fan.socket.on('message', (data) => {
      const message = JSON.parse(data);
      if (message.type === 'snapshot' || message.type === 'replay') waits.push(Date.now() - joinedAt);
      if (message.type === 'ball') {
        fan.seqs.push(message.seq);
        if (fan.missing > 0) fan.missing -= 1;
        else delays.push(Date.now() + clock.ahead - message.bowledAt);
      } else if (message.type === 'replay') {
        fan.missing = message.missed;
        fan.replayed += message.missed;
      } else if (message.type === 'snapshot') {
        fan.seqs = [message.seq];
        fan.snapshots += 1;
      }
    });
  }

  console.log(`${people} people are watching ${site.origin} for ${seconds} s...`);
  fans.forEach(join);
  await sleep(seconds * 250);
  const unlucky = fans.slice(0, Math.floor(people / 2));
  for (const fan of unlucky) fan.socket.terminate();
  await sleep(seconds * 250);
  unlucky.forEach(join);
  await sleep(seconds * 500);
  for (const fan of fans) fan.socket.terminate();

  const newest = Math.max(...fans.map((f) => f.seqs.at(-1) ?? 0));
  const problems = [];
  fans.forEach((fan, i) => {
    const wrong = fan.seqs.findIndex((seq, j) => j > 0 && seq !== fan.seqs[j - 1] + 1);
    if (wrong > 0) problems.push(`person ${i + 1} got ball ${fan.seqs[wrong]} straight after ${fan.seqs[wrong - 1]}`);
    if (fan.snapshots !== 1) problems.push(`person ${i + 1} got ${fan.snapshots} snapshots instead of 1`);
    // One ball behind is fine: the newest can still be on its way when everyone leaves.
    if (!(fan.seqs.at(-1) >= newest - 1)) problems.push(`person ${i + 1} stopped at ball ${fan.seqs.at(-1)}, the newest is ${newest}`);
    if (fan.error) problems.push(`person ${i + 1} had an error: ${fan.error}`);
  });

  for (const times of [waits, delays]) times.sort((a, b) => a - b);
  const at = (times, share) => `${Math.round(times[Math.min(times.length - 1, Math.floor(times.length * share))])} ms`;
  if (waits.length > 0) console.log(`Wait for the match after connecting: half within ${at(waits, 0.5)}, slowest ${at(waits, 1)}`);
  if (delays.length === 0) problems.push('no balls arrived (was the match between two loops?)');
  else {
    console.log(`Balls delivered live: ${delays.length}`);
    console.log(`Delay: half within ${at(delays, 0.5)}, 95% within ${at(delays, 0.95)}, slowest ${at(delays, 1)}`);
    console.log(`(the clocks were compared to within ${Math.ceil(clock.roundTrip / 2)} ms)`);
    if (delays.at(-1) >= 1000) problems.push(`${delays.filter((d) => d >= 1000).length} balls took a second or more`);
  }
  console.log(`People who dropped out and came back: ${unlucky.length}, with ${unlucky.reduce((n, f) => n + f.replayed, 0)} missed balls replayed`);
  console.log(problems.length ? `\nProblems:\n  ${problems.slice(0, 10).join('\n  ')}` : 'Every person got every ball once, in order.');
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((err) => {
  console.error(`The test could not run: ${err.message}`);
  process.exitCode = 1;
});

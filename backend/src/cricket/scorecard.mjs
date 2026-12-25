// Works out the scorecard from a list of balls. The scorecard is never saved. It's rebuilt
// from the balls every time, so the two can't drift apart.
//
// A wide doesn't count as a ball faced by the batter, but a no-ball does. Both go against
// the bowler and neither is a legal ball. A run-out doesn't count as the bowler's wicket.
//
// The website imports this file too, and runs it on the balls it has received. Both sides
// use the same rules, so a phone and the API can't show different scores. That's why it is
// an ES module (.mjs): browsers can't load the require() style the rest of the server uses.

export const MAX_WICKETS = 10;

export const oversText = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

// The simulator doesn't say who took a catch, so this only names the bowler.
const HOW_OUT = { caught: 'caught off', bowled: 'bowled by', lbw: 'lbw to', stumped: 'stumped off' };
export const howOut = (kind, bowlerName) => (kind === 'runout' ? 'run out' : `${HOW_OUT[kind]} ${bowlerName}`);

function newInnings(number, battingTeam) {
  return {
    innings: number,
    battingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noballs: 0, total: 0 },
    batters: new Map(), // player id -> card, in the order they came in
    bowlers: new Map(), // player id -> card, in the order they first bowled
    fallOfWickets: [],
  };
}

const batterCard = (id) => ({ id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
const bowlerCard = (id) => ({ id, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noballs: 0, dots: 0 });

function getOrAdd(map, id, make) {
  if (!map.has(id)) map.set(id, make(id));
  return map.get(id);
}

// balls: one loop's balls (any order; they are sorted by seq). Returns an array of innings.
export function buildScorecard(balls) {
  const innings = new Map();
  for (const b of [...balls].sort((x, y) => x.seq - y.seq)) {
    const inn = getOrAdd(innings, b.innings, (number) => newInnings(number, b.battingTeam));
    const striker = getOrAdd(inn.batters, b.striker, batterCard);
    getOrAdd(inn.batters, b.nonStriker, batterCard); // so an opener shows even before facing
    const bowler = getOrAdd(inn.bowlers, b.bowler, bowlerCard);

    inn.runs += b.batRuns + b.extras;
    bowler.runs += b.batRuns + b.extras;
    striker.runs += b.batRuns;
    if (b.batRuns === 4) striker.fours += 1;
    if (b.batRuns === 6) striker.sixes += 1;
    if (b.extraType !== 'wide') striker.balls += 1;

    if (b.extraType === 'wide') { inn.extras.wides += b.extras; bowler.wides += 1; }
    if (b.extraType === 'noball') { inn.extras.noballs += b.extras; bowler.noballs += 1; }
    inn.extras.total += b.extras;

    if (b.isLegal) {
      inn.legalBalls += 1;
      bowler.legalBalls += 1;
      if (b.batRuns === 0 && !b.extras) bowler.dots += 1;
    }

    if (b.dismissed) {
      inn.wickets += 1;
      if (b.wicketKind !== 'runout') bowler.wickets += 1;
      getOrAdd(inn.batters, b.dismissed, batterCard).out = { kind: b.wicketKind, bowler: b.bowler };
      inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, over: `${b.over}.${b.ball}`, player: b.dismissed });
    }
  }

  return [...innings.values()]
    .sort((a, b) => a.innings - b.innings)
    .map((inn) => ({
      ...inn,
      overs: oversText(inn.legalBalls),
      batters: [...inn.batters.values()].map((c) => ({ ...c, strikeRate: c.balls ? Math.round((c.runs / c.balls) * 1000) / 10 : 0 })),
      bowlers: [...inn.bowlers.values()].map((c) => ({
        ...c,
        overs: oversText(c.legalBalls),
        economy: c.legalBalls ? Math.round((c.runs / c.legalBalls) * 6 * 100) / 100 : 0,
      })),
    }));
}

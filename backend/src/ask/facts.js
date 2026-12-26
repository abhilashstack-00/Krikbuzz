// What our own data says about a match, in plain sentences: for each kind of question fans ask, and for
// the summary of an innings.
//
// Every number in an answer comes from here, and never from an AI. They're worked out from the
// saved balls with the same rules as the scorecard on the page, so the two can't disagree. When
// something hasn't happened yet, that's a fact too: "No wicket has fallen yet."

const { describeBall } = require('../cricket/format');
const { endsOver, onStrike } = require('../cricket/live.mjs');
const { MAX_WICKETS, buildScorecard, howOut, oversText } = require('../cricket/scorecard.mjs');
const { loadMatch, loadPlayers, summary } = require('../db/matches');

// Everything the facts are made from, or null if there's no such match.
async function readMatch(pool, id) {
  const data = await loadMatch(pool, id);
  if (!data) return null;
  const players = await loadPlayers(pool, data.m);
  // A restart cuts a match short, and nobody wins those.
  const { rows: [previous] } = await pool.query(
    `SELECT result_text FROM match_loops
      WHERE match_id = $1 AND loop < $2 AND result_text NOT LIKE 'Abandoned%'
      ORDER BY loop DESC LIMIT 1`,
    [id, data.m.current_loop]
  );
  const innings = buildScorecard(data.balls);
  return {
    ...summary(data, innings),
    teams: Object.fromEntries(data.teams),
    players: Object.fromEntries(players.map((p) => [p.id, p])),
    balls: data.balls,
    innings,
    previousResult: previous?.result_text,
  };
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);
const runsOff = (balls) => sum(balls, (b) => b.batRuns + b.extras);
const wicketsIn = (balls) => balls.filter((b) => b.dismissed).length;
// The balls in groups, one for each over that has begun.
const oversOf = (balls) => Object.values(Object.groupBy(balls, (b) => `${b.innings}.${b.over}`));
const perOver = (runs, balls) => (balls ? `${((runs / balls) * 6).toFixed(2)} an over` : 'no rate yet');

// Everyone who shares first place, or nobody when the best is 0.
function leaders(cards, value) {
  const best = Math.max(0, ...cards.map(value));
  return best === 0 ? [] : cards.filter((card) => value(card) === best);
}

// What happened on a ball and how, such as "caught off Akash Rai, slower ball, hit high to long-off".
// A ball that was saved before the simulator decided the second part doesn't have it.
const withHow = (what, { how }) => (how ? `${what}, ${how}` : what);

function howTheyGotOut({ balls, players }, player) {
  const ball = balls.find((b) => b.dismissed === player);
  return `How ${players[player].name} got out: ${withHow(howOut(ball.wicketKind, players[ball.bowler].name), ball)}.`;
}

const batting = ({ players }, card) => `${players[card.id].name} with ${count(card.runs, 'run')} off ${count(card.balls, 'ball')}`;
const bowling = ({ players }, card) => (
  `${players[card.id].name} with ${count(card.wickets, 'wicket')} for ${count(card.runs, 'run')} in ${card.overs} overs`
);

// Commentators mention this a lot, so fans ask for it.
function lastFiveOvers({ balls, teams, score }) {
  const full = oversOf(balls.filter((b) => b.innings === score.innings)).filter((over) => endsOver(over.at(-1)));
  if (full.length < 5) return [];
  const five = full.slice(-5).flat();
  return [`In the last 5 full overs, which are overs ${full.length - 4} to ${full.length}, ${teams[score.battingTeam].name} made ${count(runsOff(five), 'run')} and lost ${count(wicketsIn(five), 'wicket')}.`];
}

function aboutScore(match) {
  const { innings, score, teams, oversPerInnings, result } = match;
  if (!score) return []; // a new database, before the first toss
  const totals = innings.map((inn) => {
    const isOver = result || inn.innings < score.innings;
    const total = `${inn.runs} for ${inn.wickets} ${isOver ? 'in' : 'after'} ${inn.overs} overs`;
    return `${teams[inn.battingTeam].name} ${isOver ? 'made' : 'are'} ${total}, a run rate of ${perOver(inn.runs, inn.legalBalls)}.`;
  });
  totals.push(...lastFiveOvers(match));
  const { name } = teams[score.battingTeam];
  const bowled = innings.find((inn) => inn.innings === score.innings)?.legalBalls ?? 0; // no innings before its first ball
  const ballsLeft = oversPerInnings * 6 - bowled;
  if (result) return [...totals, `${result}.`, `${name} had ${count(ballsLeft, 'ball')} left at the end.`];
  const left = `${name} have ${count(ballsLeft, 'ball')} left, which is ${oversText(ballsLeft)} overs.`;
  if (score.target === null) return [...totals, left, `${name} are batting first, so there is no target yet and nobody is ahead.`];
  const needed = score.target - score.runs;
  const chase = [
    `The target is ${score.target}.`,
    `${name} need ${count(needed, 'more run')} to win. ${left}`,
    `The required rate is ${perOver(needed, ballsLeft)}.`,
  ];
  if (bowled === 0) return [...totals, ...chase];
  const ahead = score.runs * ballsLeft >= needed * bowled ? score.battingTeam : innings[0].battingTeam;
  return [...totals, ...chase, `Going by the run rates, ${teams[ahead].name} are ahead right now.`];
}

function aboutBatters(match) {
  const { innings, teams } = match;
  const all = innings.flatMap((inn) => inn.batters);
  const settled = all.filter((card) => card.balls >= 10);
  const reached = (runs) => all.filter((card) => card.runs >= runs).map((card) => batting(match, card)).join(', ') || 'nobody yet';
  return [
    `Most runs in the match: ${leaders(all, (card) => card.runs).map((card) => batting(match, card)).join(', ') || 'nobody has scored yet'}.`,
    ...innings.map((inn) => {
      const best = inn.batters.toSorted((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
      return `The top scorers for ${teams[inn.battingTeam].name}: ${best.map((card) => batting(match, card)).join(', ')}.`;
    }),
    ...leaders(settled, (card) => card.strikeRate).map((card) => (
      `The best strike rate, among batters who have faced 10 balls or more: ${card.strikeRate}, ${batting(match, card)}.`
    )),
    `Batters with a fifty (50 runs or more): ${reached(50)}.`,
    `Batters with a century (100 runs or more): ${reached(100)}.`,
  ];
}

function aboutBowlers(match) {
  const { innings, players, teams } = match;
  const all = innings.flatMap((inn) => inn.bowlers);
  // Lowest first, so this can't use leaders().
  const [cheapest] = all.filter((card) => card.legalBalls >= 12).sort((a, b) => a.economy - b.economy);
  return [
    `Most wickets in the match: ${leaders(all, (card) => card.wickets).map((card) => bowling(match, card)).join(', ') || 'nobody has taken one yet'}.`,
    ...innings.map((inn) => {
      const best = inn.bowlers.toSorted((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3);
      return `The best bowlers for ${teams[players[best[0].id].team].name}: ${best.map((card) => bowling(match, card)).join(', ')}.`;
    }),
    ...(cheapest ? [`The best economy, among bowlers with 2 overs or more: ${cheapest.economy.toFixed(2)} an over, ${bowling(match, cheapest)}.`] : []),
    ...leaders(all, (card) => card.runs).map((card) => `The most runs given away: ${bowling(match, card)}.`),
  ];
}

function aboutPlayers(match, { players: asked }) {
  if (asked.length === 0) return ["The player in the question isn't in either team, or it isn't clear who is meant."];
  const { innings, players, teams } = match;
  return asked.flatMap((id) => {
    const { name, team } = players[id];
    const bat = innings.flatMap((inn) => inn.batters).find((card) => card.id === id);
    const bowl = innings.flatMap((inn) => inn.bowlers).find((card) => card.id === id);
    return [
      `${name} plays for ${teams[team].name}.`,
      bat
        ? `${name} has scored ${count(bat.runs, 'run')} off ${count(bat.balls, 'ball')}, with ${count(bat.fours, 'four')} and ${count(bat.sixes, 'six', 'sixes')}, a strike rate of ${bat.strikeRate}, and is ${bat.out ? 'out' : 'not out'}.`
        : `${name} hasn't batted in this match.`,
      ...(bat?.out ? [howTheyGotOut(match, id)] : []),
      bowl
        ? `${name} has bowled ${bowl.overs} overs and taken ${count(bowl.wickets, 'wicket')} for ${count(bowl.runs, 'run')}, ${perOver(bowl.runs, bowl.legalBalls)}, with ${count(bowl.dots, 'dot ball')}, ${count(bowl.wides, 'wide')} and ${count(bowl.noballs, 'no-ball')}.`
        : `${name} hasn't bowled in this match.`,
    ];
  });
}

function aboutBoundaries({ innings, players, teams }) {
  const all = innings.flatMap((inn) => inn.batters);
  const total = (cards) => {
    const fours = sum(cards, (card) => card.fours);
    const sixes = sum(cards, (card) => card.sixes);
    return `${count(fours + sixes, 'boundary', 'boundaries')}: ${count(fours, 'four')} and ${count(sixes, 'six', 'sixes')}`;
  };
  const most = (value) => leaders(all, value).map((card) => `${players[card.id].name} (${value(card)})`).join(', ') || 'nobody has hit one yet';
  return [
    `The whole match has had ${total(all)}.`,
    ...innings.map((inn) => `${teams[inn.battingTeam].name} have hit ${total(inn.batters)}.`),
    `Most sixes: ${most((card) => card.sixes)}.`,
    `Most fours: ${most((card) => card.fours)}.`,
  ];
}

function aboutExtras({ innings, players, teams }) {
  const all = innings.flatMap((inn) => inn.bowlers);
  const total = (cards) => {
    const wides = sum(cards, (card) => card.wides);
    const noballs = sum(cards, (card) => card.noballs);
    return `${count(wides + noballs, 'extra')}: ${count(wides, 'wide')} and ${count(noballs, 'no-ball')}`;
  };
  const most = leaders(all, (card) => card.wides).map((card) => `${players[card.id].name} (${card.wides})`);
  return [
    `The whole match has had ${total(all)}.`,
    ...innings.map((inn) => `${teams[players[inn.bowlers[0].id].team].name} have bowled ${total(inn.bowlers)}.`),
    `Most wides: ${most.join(', ') || 'nobody has bowled one yet'}.`,
  ];
}

const overName = ({ players, teams }, [ball]) => {
  const { name, team } = players[ball.bowler];
  return `over ${ball.over + 1}, bowled by ${name} of ${teams[team].name}`;
};

function aboutOvers(match, { over: asked }) {
  const { balls, teams, innings, score, result } = match;
  const overs = oversOf(balls);
  const isOn = (over) => over === overs.at(-1) && !endsOver(over.at(-1)) && !result && over[0].innings === score.innings;
  const wanted = {
    this: () => overs.slice(-1),
    last: () => overs.filter((over) => !isOn(over)).slice(-1),
  }[asked] ?? (() => overs.filter(([ball]) => ball.over + 1 === Number(asked)));

  // The fan's own words are in the fact too. Otherwise the AI can take "the last over" for the last
  // one of the first innings.
  const calledIt = { this: 'this over, ', last: 'the last over, ' }[asked] ?? '';
  const facts = wanted().map((over) => {
    const { innings: number, over: index, battingTeam } = over[0];
    const [after] = buildScorecard(balls.filter((b) => b.innings === number && b.over <= index));
    const fours = over.filter((b) => b.batRuns === 4).length;
    const sixes = over.filter((b) => b.batRuns === 6).length;
    return [
      `${isOn(over) ? 'So far in' : 'In'} ${calledIt}${overName(match, over)},`,
      `${teams[battingTeam].name} made ${count(runsOff(over), 'run')} and lost ${count(wicketsIn(over), 'wicket')},`,
      `with ${count(fours, 'four')} and ${count(sixes, 'six', 'sixes')}.`,
      `That took them to ${after.runs} for ${after.wickets}.`,
      `Ball by ball: ${over.map((b) => describeBall(match, b)).join('; ')}.`,
    ].join(' ');
  });
  if (facts.length > 0 || innings.length === 0) return facts;
  return [asked === 'last' ? 'The first over is still going on.' : `Over ${asked} hasn't been bowled yet.`];
}

function aboutBigOvers(match) {
  const biggestFirst = oversOf(match.balls).toSorted((a, b) => runsOff(b) - runsOff(a));
  return biggestFirst.slice(0, 3).map((over, i) => (
    `${['Most', 'Second most', 'Third most'][i]} runs in an over: ${runsOff(over)}, made by ${match.teams[over[0].battingTeam].name} in ${overName(match, over)}.`
  ));
}

function aboutWickets(match) {
  const { innings, players, teams } = match;
  if (innings.length > 0 && sum(innings, (inn) => inn.wickets) === 0) return ['No wicket has fallen yet.'];
  const newestFirst = innings.toReversed().flatMap((inn) => inn.fallOfWickets.toReversed().map((fall) => ({ ...fall, inn })));
  return newestFirst.map(({ wicket, runs, over, player, inn }, i) => {
    const card = inn.batters.find((b) => b.id === player);
    return `${i === 0 ? 'The last wicket to fall was' : 'Before that came'} wicket ${wicket} of ${teams[inn.battingTeam].name}: ${players[player].name}, out for ${card.runs} off ${count(card.balls, 'ball')}. It fell in over ${parseInt(over, 10) + 1} (ball ${over}), with the score on ${runs}. ${howTheyGotOut(match, player)}`;
  });
}

function aboutNow(match) {
  const { balls, innings, players, score, teams, result } = match;
  const last = balls.at(-1);
  if (!last) return [];
  const lastBall = `The last ball: ${withHow(describeBall(match, last), last)}.`;
  if (result) return [`Nobody is batting, because the match is over. ${result}.`, lastBall];
  if (last.innings < score.innings) return [`The first innings has just ended, and ${teams[score.battingTeam].name} bat next.`, lastBall];

  const { batters, bowlers } = innings.at(-1);
  const inTheMiddle = batters.filter((card) => !card.out && [last.striker, last.nonStriker].includes(card.id));
  // The partnership began after the last wicket, or with the innings.
  const stand = balls.slice(balls.findLastIndex((b) => b.dismissed || b.innings < last.innings) + 1);
  const faced = stand.filter((b) => b.extraType !== 'wide').length;
  return [
    `Batting now: ${inTheMiddle.map((card) => batting(match, card)).join(', ')}.`,
    last.dismissed ? `${players[last.dismissed].name} is just out, so a new batter is coming in.` : `${players[onStrike(last)].name} is on strike.`,
    `${endsOver(last) ? 'The over has just ended. It was bowled by' : 'Bowling now:'} ${bowling(match, bowlers.find((card) => card.id === last.bowler))}.`,
    `The partnership: ${count(runsOff(stand), 'run')} off ${count(faced, 'ball')}.`,
    lastBall,
  ];
}

function aboutMatch({ home, away, venue, oversPerInnings, toss, teams, result }) {
  return [
    `${home.name} play ${away.name} at ${venue}, ${oversPerInnings} overs each.`,
    toss ? `${teams[toss.winner].name} won the toss and chose to ${toss.decision} first.` : "The toss hasn't happened yet.",
    result ? `${result}.` : 'The match is still going on, so nobody has won yet.',
  ];
}

const aboutLastMatch = ({ previousResult }) => [
  previousResult ? `The last match before this one: ${previousResult}.` : 'Nobody won the last match, because no match has been finished before this one.',
];

// `about` tells the AI in questionReader.js when a question is on this topic.
const TOPICS = {
  score: {
    about: 'The score or how the match stands: runs, wickets, overs, run rate, the target, what is still needed, who is ahead',
    facts: aboutScore,
  },
  batters: { about: 'Who has the most runs, the best strike rate or a fifty: comparing all the batters', facts: aboutBatters },
  bowlers: { about: 'Who has the most wickets, the best economy or the worst figures: comparing all the bowlers', facts: aboutBowlers },
  player: { about: 'One or more players mentioned by name: their runs, their bowling, whether they are out and how', facts: aboutPlayers },
  boundaries: { about: 'How many fours or sixes there have been, or who has hit the most of them', facts: aboutBoundaries },
  extras: { about: 'Wides, no-balls and extras', facts: aboutExtras },
  over: { about: 'One over: this over, the last over or an over with a number', facts: aboutOvers },
  big_overs: { about: 'Which over had the most runs or was the most expensive', facts: aboutBigOvers },
  wickets: { about: 'When and how the wickets fell, or who got out first or last', facts: aboutWickets },
  now: { about: 'Who is batting, on strike or bowling right now, their partnership, or the last ball', facts: aboutNow },
  match: { about: 'The match itself: the teams, the ground, the toss, how long it is, who won it', facts: aboutMatch },
  last_match: { about: 'The match before this one', facts: aboutLastMatch },
};

// asked: { topics, players, over } from questionReader.js.
function factsFor(match, asked) {
  const facts = new Set(asked.topics.flatMap((topic) => TOPICS[topic].facts(match, asked))); // two topics can share one
  return facts.size > 0 ? [...facts] : ["This match hasn't had a ball yet."];
}

// An innings that has ended. course says how it went, starting with the total, and highlights has what
// stood out. The first three highlights are the ones to show when there's no AI to choose.
function inningsFacts({ balls: matchBalls, innings, players, teams, oversPerInnings, result }, number) {
  const balls = matchBalls.filter((b) => b.innings === number);
  const card = innings[number - 1];
  const team = teams[card.battingTeam].name;
  const nameOf = (id) => players[id].name;
  const inOvers = (overs) => (overs === '1.0' ? 'in 1 over' : `in ${overs.replace('.0', '')} overs`);
  const upTo = (overs) => balls.filter((b) => b.over < overs);
  const early = upTo(6);
  const beforeLast5 = upTo(oversPerInnings - 5);
  const last5 = balls.slice(beforeLast5.length);

  const course = [];
  const total = `${card.wickets === MAX_WICKETS ? `were all out for ${card.runs}` : `made ${card.runs} for ${card.wickets}`} ${inOvers(card.overs)}`;
  if (number === 1) course.push(`${team} batted first and ${total}.`);
  if (early.length < balls.length) course.push(`After 6 overs, ${team} were ${runsOff(early)} for ${wicketsIn(early)}.`);
  if (number === 1 && card.legalBalls === oversPerInnings * 6) {
    course.push(`The last 5 overs brought ${count(runsOff(last5), 'run')} and ${count(wicketsIn(last5), 'wicket')}.`);
  }
  if (number === 2) {
    const target = innings[0].runs + 1;
    const toSpare = card.runs >= target ? ` with ${count(oversPerInnings * 6 - card.legalBalls, 'ball')} left` : '';
    course.unshift(`${team} needed ${target} to win and ${total}. ${result}${toSpare}.`);
    if (last5.length > 0) course.push(`With 5 overs left, ${team} needed ${count(target - runsOff(beforeLast5), 'run')}.`);
  }

  const [topScorer, ...scorers] = card.batters.toSorted((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3).map((c) => {
    const hits = [c.fours && count(c.fours, 'four'), c.sixes && count(c.sixes, 'six', 'sixes')].filter(Boolean).join(' and ');
    return `${nameOf(c.id)} made ${count(c.runs, 'run')} off ${count(c.balls, 'ball')}${hits && `, with ${hits}`}${c.out ? '' : ', and was not out'}.`;
  });
  const [topBowler, ...bowlers] = card.bowlers.filter((c) => c.wickets > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3)
    .map((c) => `${nameOf(c.id)} took ${count(c.wickets, 'wicket')} for ${count(c.runs, 'run')} ${inOvers(c.overs)}.`);

  // The balls in groups, one for each pair of batters. A wicket ends a partnership.
  const stands = Object.values(Object.groupBy(balls, (_, i) => wicketsIn(balls.slice(0, i))));
  const [stand] = stands.toSorted((a, b) => runsOff(b) - runsOff(a));
  const [start] = stand;
  const pair = `${nameOf(start.striker)} and ${nameOf(start.nonStriker)}`;
  const before = balls.slice(0, balls.indexOf(start));
  const faced = stand.filter((b) => b.extraType !== 'wide').length;
  const who = before.length === 0 ? `the openers, ${pair}` : `${pair}, who came together in over ${start.over + 1} at ${runsOff(before)} for ${wicketsIn(before)}`;

  const overs = oversOf(balls);
  const [mostRuns] = overs.toSorted((a, b) => runsOff(b) - runsOff(a));
  const [mostWickets] = overs.toSorted((a, b) => wicketsIn(b) - wicketsIn(a));

  const highlights = [
    topScorer,
    topBowler,
    `The biggest partnership: ${count(runsOff(stand), 'run')} off ${count(faced, 'ball')} by ${who}.`,
    `The biggest over: ${count(runsOff(mostRuns), 'run')} in over ${mostRuns[0].over + 1}, bowled by ${nameOf(mostRuns[0].bowler)}.`,
    // Not whose over it was, because one of them can be a run-out.
    wicketsIn(mostWickets) > 1 && `${wicketsIn(mostWickets)} wickets fell in over ${mostWickets[0].over + 1}.`,
    ...scorers,
    ...bowlers,
  ];
  return { course, highlights: highlights.filter(Boolean) };
}

module.exports = { TOPICS, readMatch, factsFor, inningsFacts };

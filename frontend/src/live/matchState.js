// Turns the live feed's messages into the match that the screen shows. It only keeps the facts,
// the balls and the leaderboard. The score, the target and who's batting are worked out from the
// balls.

export function applyMessage(match, message) {
  switch (message.type) {
    case 'snapshot':
      return { ...message.match, leaderboard: message.leaderboard, balls: message.balls };

    case 'replay': {
      // The next match may have started while this page was away. Then the old balls can go.
      const balls = [...match.balls, ...message.balls].filter((b) => b.loop === message.match.loop);
      return { ...message.match, leaderboard: message.leaderboard, balls };
    }

    case 'ball':
      return { ...match, balls: [...match.balls, message] };

    case 'commentary':
      return { ...match, balls: match.balls.map((b) => (b.seq === message.seq ? { ...b, commentary: message.text } : b)) };

    case 'leaderboard':
      return { ...match, leaderboard: message.top };

    // These two can turn up just after a replay that already included them, so the page has to
    // check that they're news. Otherwise a late loop_start would wipe the new match's balls.
    case 'loop_start':
      if (message.loop <= match.loop) return match;
      return {
        ...match,
        loop: message.loop,
        toss: { winner: message.tossWinner, decision: message.tossDecision },
        battingFirst: message.battingFirst,
        result: null,
        balls: [],
      };

    case 'match_end':
      return message.loop === match.loop ? { ...match, result: message.result.text } : match;

    default: // over_end and innings_end say nothing the balls don't, and a heartbeat is only a sign of life
      return match;
  }
}

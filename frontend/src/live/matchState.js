// Turns the live feed's messages into the match that the screen shows. It only keeps the facts,
// the balls, the leaderboard and the chat. The score, the target and who's batting are worked out
// from the balls.

// Newest first, and no more than the 50 that a new visitor gets. The same message can come twice,
// because the fan who wrote it gets it from the API as well as over the feed.
function addToChat(chat, messages) {
  const byId = new Map([...chat, ...messages].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 50);
}

export function applyMessage(match, message) {
  switch (message.type) {
    case 'snapshot':
      return { ...message.match, leaderboard: message.leaderboard, chat: addToChat([], message.chat), balls: message.balls };

    // What this device saved last, for as long as there's nothing better to show.
    case 'saved':
      return match ?? message.match;

    case 'replay': {
      // The next match may have started while this page was away. Then the old balls can go.
      const balls = [...match.balls, ...message.balls].filter((b) => b.loop === message.match.loop);
      return { ...message.match, leaderboard: message.leaderboard, chat: addToChat(match.chat, message.chat), balls };
    }

    case 'ball':
      return { ...match, balls: [...match.balls, message] };

    case 'commentary':
      return { ...match, balls: match.balls.map((b) => (b.seq === message.seq ? { ...b, commentary: message.text, ai: message.ai } : b)) };

    case 'leaderboard':
      return { ...match, leaderboard: message.leaderboard };

    case 'chat':
      return { ...match, chat: addToChat(match.chat, [message]) };

    // It can come twice too, and an answer that took the AI long can be about the last match.
    case 'innings_summary': {
      if (message.loop !== match.loop) return match;
      const others = match.inningsSummaries.filter((s) => s.innings !== message.innings);
      return { ...match, inningsSummaries: [...others, message] };
    }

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
        inningsSummaries: [],
        balls: [],
      };

    case 'match_end':
      return message.loop === match.loop ? { ...match, result: message.result.text } : match;

    default: // over_end and innings_end say nothing the balls don't, and a heartbeat is only a sign of life
      return match;
  }
}

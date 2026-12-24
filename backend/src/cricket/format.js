// Says what happened on a ball in a few plain words. It's the first half of the commentary, and all
// of it when the AI has nothing to add (see src/commentary/).

const lastName = (player) => player.name.split(' ').slice(-1)[0];

function describeBall(ctx, ball) {
  const batter = ctx.players[ball.striker];
  const bowler = ctx.players[ball.bowler];
  const who = `${lastName(bowler)} to ${lastName(batter)}`;
  if (ball.extraType === 'wide') return `${who}, wide`;
  if (ball.extraType === 'noball') return `${who}, no-ball${ball.batRuns ? `, and ${ball.batRuns} off the bat` : ''}`;
  if (ball.dismissed) {
    const how = { caught: 'caught', bowled: 'bowled', lbw: 'lbw', runout: 'run out', stumped: 'stumped' }[ball.wicketKind];
    return `${who}, OUT! ${batter.name} ${how}`;
  }
  if (ball.batRuns === 4) return `${who}, FOUR`;
  if (ball.batRuns === 6) return `${who}, SIX`;
  if (ball.batRuns === 0) return `${who}, no run`;
  return `${who}, ${ball.batRuns} run${ball.batRuns === 1 ? '' : 's'}`;
}

module.exports = { describeBall };

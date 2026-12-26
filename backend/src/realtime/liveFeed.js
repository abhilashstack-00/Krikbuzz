// The live feed: a WebSocket server on /ws that tells everyone watching about each ball.
//
// Watching needs no login. A new visitor connects to /ws?matchId=demo. Someone coming back connects
// to /ws?matchId=demo&since=123, where 123 is the last ball they have. The first message they get is
//   'snapshot'   for a new visitor: the match, with every ball of the current loop
//   'replay'     for someone coming back: the match, and how many balls they missed. Those follow
//                right behind it, each in a 'ball' message of its own, oldest first
// Both also have the leaderboard and the last 50 chat messages. After that they get each message
// as it happens: 'ball', 'commentary', 'over_end', 'innings_end', 'innings_summary', 'match_end',
// 'loop_start' and 'chat', a new 'leaderboard' after every full over, and a 'heartbeat' every 10 s.
// 'commentary' comes right behind each live ball with a plain line, and again when the AI has added its
// sentence. 'innings_summary' comes a few seconds after 'innings_end', once the AI has written it.
//
// The page only ever says one thing: 'hidden' when its tab goes to the background, and 'visible'
// when it's back. The AI doesn't write for a tab that nobody is looking at.
//
// Balls keep coming while the server is reading the missed ones from the database, so it
// catches a client up in this order:
//   1. put the client on the live list straight away, but hold its live messages back
//   2. read the balls it missed and send them
//   3. send the messages held back, leaving out any ball that was already part of step 2
// Joining the list after step 2 would be simpler, but a ball that landed in between would
// be lost. A chat message that lands in between can be sent twice, so the page goes by its id.

const { WebSocketServer } = require('ws');
const { describeBall } = require('../cricket/format');
const { ballsAfter } = require('../db/balls');
const { latestMessages } = require('../db/chat');
const { loadMatch, matchFacts } = require('../db/matches');
const { topFans } = require('../db/predictions');

const TOP_FANS = 20; // as many as the page shows

function createLiveFeed({ server, pool, runner, chat, commentary, heartbeatMs = 10000 }) {
  const { matchId, ctx } = runner;
  const names = Object.fromEntries(Object.values(ctx.players).map((p) => [p.id, p.name]));
  const battingOrders = Object.fromEntries(Object.values(ctx.teams).map((t) => [t.id, t.order.map((p) => p.id)]));
  // held: the messages held back during steps 1 and 2, or null once the client is live
  const clients = new Set(); // { socket, tcp, held, lastSeq, heardAt, hidden }

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    clientTracking: false,
    maxPayload: 1024, // clients have next to nothing to say, so a big message is a mistake or an attack
    closeTimeout: 2000, // on shutdown, don't wait the usual 30 s for a phone that has lost its signal
  });

  wss.on('connection', (socket, req) => {
    // ws already hangs up on a client that sends something broken. But an 'error' event that
    // nobody listens for stops the whole server, so there has to be a listener.
    socket.on('error', () => {});
    const query = new URLSearchParams(req.url.split('?')[1]);
    // There's only one match, so nobody has to say which. But a wrong id is a mistake.
    if ((query.get('matchId') ?? matchId) !== matchId) return socket.close(1008, 'No match with that id');

    const client = { socket, tcp: req.socket, held: [], lastSeq: 0, heardAt: Date.now(), hidden: false };
    clients.add(client);
    socket.on('message', (data) => { client.hidden = data.toString() === 'hidden'; });
    socket.on('pong', () => { client.heardAt = Date.now(); });
    socket.on('close', () => clients.delete(client));

    // Without a number that makes sense, they get the whole match like a new visitor.
    const since = query.get('since');
    catchUp(client, /^\d{1,15}$/.test(since) ? Number(since) : null).catch((err) => {
      console.error('[ws] could not catch a client up:', err.message);
      socket.close(1011, 'Could not read the match'); // the page waits a moment and tries again
    });
  });

  async function catchUp(client, since) {
    const send = (type, content) => client.socket.send(JSON.stringify({ type, ...content }));
    const withLine = (ball) => ({ ...ball, commentary: describeBall(ctx, ball) });

    const match = await loadMatch(pool, matchId);
    const seq = Number(match.m.last_seq);
    const isBack = since !== null && since <= seq; // a ball we haven't bowled yet isn't one of ours
    const missed = isBack ? await ballsAfter(pool, matchId, since, seq) : [];
    const now = {
      seq,
      match: { ...matchFacts(match), players: names, battingOrders },
      leaderboard: await topFans(pool, matchId, TOP_FANS),
      chat: await latestMessages(pool, matchId),
    };
    if (isBack) {
      client.tcp.cork(); // packs all of this into a few big packets, instead of a tiny one for each ball
      send('replay', { ...now, missed: missed.length });
      for (const ball of missed) send('ball', withLine(ball));
      // The AI writes about an over after its last ball, so a returning client may not have its
      // sentences for the last balls it saw. Twenty balls is two overs, with room for wides.
      for (const ball of match.balls) {
        if (ball.ai && ball.seq <= since && ball.seq > since - 20) send('commentary', commentaryOn(ball));
      }
      client.tcp.uncork();
    } else {
      send('snapshot', { ...now, balls: match.balls.map(withLine) });
    }

    client.lastSeq = seq;
    const { held } = client;
    client.held = null;
    for (const message of held) deliver(client, message);
  }

  // ai is only there once the AI has written its sentence.
  const commentaryOn = (ball) => ({ matchId, seq: ball.seq, text: describeBall(ctx, ball), ai: ball.ai });

  function deliver(client, { type, seq, json }) {
    if (type === 'ball') {
      if (seq <= client.lastSeq) return; // it was in the snapshot or the replay
      client.lastSeq = seq;
    }
    client.socket.send(json);
  }

  function broadcast(type, event) {
    // Turned into text once here, not once for every client.
    const message = { type, seq: event.seq, json: JSON.stringify({ type, ...event }) };
    for (const client of clients) {
      if (client.held) client.held.push(message);
      else deliver(client, message);
    }
  }

  runner.on('ball', (ball) => {
    broadcast('ball', ball);
    // A message of its own, so slow commentary can never hold up the score.
    broadcast('commentary', commentaryOn(ball));
  });
  commentary.on('written', (ball) => broadcast('commentary', commentaryOn(ball)));
  commentary.on('summary', (summary) => broadcast('innings_summary', summary));
  for (const type of ['over_end', 'innings_end', 'match_end', 'loop_start']) {
    runner.on(type, (event) => broadcast(type, event));
  }
  // The points are saved together with the over's last ball, so they already count here.
  runner.on('over_end', async ({ seq, complete }) => {
    if (!complete) return; // nobody gets points for an over the innings cut short
    try {
      broadcast('leaderboard', { matchId, seq, leaderboard: await topFans(pool, matchId, TOP_FANS) });
    } catch (err) {
      // Nothing waits for this listener, so an error that got out would stop the server. The next
      // over sends the whole leaderboard again.
      console.error('[ws] could not read the leaderboard:', err.message);
    }
  });

  chat.on('message', (message) => {
    if (message.matchId === matchId) broadcast('chat', message);
  });

  // Each side has to notice when the other has gone, because a phone that loses its signal
  // doesn't say goodbye. Browsers answer a ping by themselves, so a client that has missed
  // three is gone. The page can't see pings, so it gets a heartbeat message to listen for.
  const heartbeat = setInterval(() => {
    for (const { socket, heardAt } of clients) {
      if (Date.now() - heardAt > 3 * heartbeatMs) socket.terminate();
      else socket.ping();
    }
    broadcast('heartbeat', { matchId });
  }, heartbeatMs);

  function close() {
    clearInterval(heartbeat);
    wss.close();
    for (const { socket } of clients) socket.close(1012, 'The server is restarting');
  }

  return { close, isWatched: () => [...clients].some((client) => !client.hidden) };
}

module.exports = { createLiveFeed };

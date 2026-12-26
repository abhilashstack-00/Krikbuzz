// Keeps the page connected to the live feed. It remembers the last ball that arrived, so after
// a break it can ask the server for exactly the balls it missed.
//
// There's no React and no web page in this file, so the tests can run it in Node.

const FIRST_RETRY_MS = 500;
const LONGEST_RETRY_MS = 5000;
// The server says something at least every 10 s. After this much silence the line is dead,
// even if the browser hasn't noticed.
const SILENCE_MS = 25000;
// After a break this long, the whole match is less to send than every ball that was missed.
const LONG_BREAK_MS = 5 * 60_000;

// onMessage gets each message from the server, with every ball once and in order. The balls that
// were missed come one by one, but it gets them all together, in the `balls` of the 'replay'.
// onStatus gets 'live' or 'reconnecting'.
export function connect({ url, onMessage, onStatus }) {
  let socket;
  let lastSeq = null;
  let heardAt; // when the last message came
  let replay = null; // the balls that were missed, while they're still coming in
  let failures = 0; // tries in a row that haven't worked
  let live = false;
  let visibility = 'visible';
  let retryTimer;
  let silenceTimer;

  function open() {
    replay = null;
    const knowsTheMatch = lastSeq !== null && Date.now() - heardAt < LONG_BREAK_MS;
    socket = new WebSocket(knowsTheMatch ? `${url}&since=${lastSeq}` : url);
    socket.onmessage = receive;
    socket.onclose = lost; // also called when a connection can't be made at all
    waitForSilence();
  }

  function receive({ data }) {
    waitForSilence();
    heardAt = Date.now();
    let message = JSON.parse(data);
    if (message.type === 'replay') replay = { ...message, balls: [] };
    else if (replay) replay.balls.push(message); // the server sends nothing else in between
    if (replay) {
      if (replay.balls.length < replay.missed) return;
      message = replay;
      replay = null;
    }

    if (message.type === 'snapshot' || message.type === 'replay') {
      lastSeq = message.seq;
    } else if (message.type === 'ball') {
      if (message.seq <= lastSeq) return; // this page already has it
      if (message.seq > lastSeq + 1) return lost(); // one is missing, and reconnecting gets it back
      lastSeq = message.seq;
    }
    onMessage(message);
    if (!live) {
      live = true;
      failures = 0;
      onStatus('live');
      setVisibility(visibility); // the server doesn't know this connection yet
    }
  }

  // Tells the server whether anyone is looking: 'visible', or 'hidden' for a tab in the background.
  function setVisibility(state) {
    visibility = state;
    if (live) socket.send(state);
  }

  function waitForSilence() {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(lost, SILENCE_MS);
  }

  // Tries again after about half a second, then waits twice as long each time, up to 5 s.
  // The random part stops every fan from coming back at the same moment after a restart.
  function lost() {
    close();
    onStatus('reconnecting');
    const wait = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** failures);
    failures += 1;
    retryTimer = setTimeout(open, wait * (0.5 + Math.random() / 2));
  }

  // For when the phone gets its signal back: don't sit out the rest of the wait.
  function retryNow() {
    if (live) return;
    close();
    open();
  }

  // Also takes the socket's handlers away, so one that was given up on can't speak up later.
  function close() {
    live = false;
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
  }

  open();
  return { lost, retryNow, setVisibility, close };
}

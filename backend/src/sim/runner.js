// The live match: bowls one ball every few seconds, saves it, then announces it.
//
// Every ball goes through these steps in this order, so a client never hears about a ball
// that wasn't saved:
//   1. the engine works out the next ball (nothing is saved yet)
//   2. one transaction saves the ball with the next seq and moves matches.last_seq on. If the
//      ball finishes an over, it also gives the fans who predicted that over their points
//   3. after COMMIT, the runner keeps the new state and emits 'ball' for the WebSocket layer
// If the save fails, the runner throws the new state away and the next tick tries again.
// If the database already has that seq, the runner starts a new loop from the database.
//
// Events (all carry matchId):
//   'ball'       { seq, ...ball, score, bowledAt }   right after the ball is saved
//   'over_end'   { seq, loop, innings, over, runs, complete }
//   'innings_end', 'match_end', 'loop_start'
//
//   npm run sim     runs it on its own and prints each ball

const EventEmitter = require('node:events');
const crypto = require('node:crypto');
const { newMatchState, bowl } = require('../cricket/engine');
const { mulberry32 } = require('../cricket/rng');
const { INSERT_BALL, insertParams } = require('../db/balls');
const { scoreOver } = require('../db/predictions');

const envInt = (name, fallback) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// Postgres's error code for a duplicate key.
const UNIQUE_VIOLATION = '23505';
const LOCK_RETRY_MS = 5000;

class MatchRunner extends EventEmitter {
  constructor({ pool, ctx, intervalMs, loopPauseMs, keepLoops, rng }) {
    super();
    this.pool = pool;
    this.ctx = ctx;
    this.matchId = ctx.matchId;
    this.intervalMs = intervalMs ?? envInt('SIM_INTERVAL_MS', 3000);
    this.loopPauseMs = loopPauseMs ?? envInt('SIM_LOOP_PAUSE_MS', 30000);
    // How many loops of balls to keep. Older ones are deleted, or there would be a million rows by
    // 31 Jan. Three are the current match and the two before it, so someone can be away for about 25
    // minutes and still get every ball they missed. Predictions and chat are kept.
    this.keepLoops = Math.max(1, keepLoops ?? envInt('SIM_KEEP_LOOPS', 3));
    this.rng = rng ?? mulberry32(crypto.randomInt(2 ** 31));
    this.state = null;
    this.seq = 0;
    this.timer = null;
    this.ticking = null; // the tick in progress, for stop() to wait for
    this.running = false;
    this.lockClient = null;
    this.outOfSync = false; // true when the database has a ball this runner doesn't know about
    this.restartReason = null; // set by requestRestart(), acted on at the next tick
  }

  // The current loop's state, or null while this server isn't the one bowling the match.
  snapshot() {
    return this.state && { matchId: this.matchId, lastSeq: this.seq, ...this.state };
  }

  // For the admin's restart action. It waits for the next tick instead of running now, so
  // a restart can never happen in the middle of saving a ball.
  requestRestart(reason) {
    this.restartReason = reason;
  }

  // The first tick gets the match lock and starts a new loop. If the database can't be reached
  // yet, that tick fails and the next one tries again, so the server can start before it.
  async start() {
    this.running = true;
    this.restartReason = 'Abandoned: server restarted';
    this.ticking = this.tick();
    await this.ticking;
  }

  // Reads the seq counter back from the database and starts a new loop. The engine state
  // lives only in memory, so half a match can't be resumed: the unfinished loop is marked
  // abandoned and seq keeps counting up. This runs at startup, when an admin asks for a
  // restart, after losing the match lock, and whenever the database turns out to have a ball
  // the runner doesn't know about.
  async restartFromDatabase(reason) {
    const { rows: [m] } = await this.pool.query(
      `SELECT m.current_loop, GREATEST(m.last_seq, COALESCE(MAX(b.seq), 0)) AS last_seq
         FROM matches m LEFT JOIN balls b ON b.match_id = m.id
        WHERE m.id = $1 GROUP BY m.id`,
      [this.matchId]
    );
    if (!m) throw new Error(`match '${this.matchId}' not found: run npm run db:setup first`);
    this.seq = Number(m.last_seq);
    await this.pool.query(
      `UPDATE match_loops SET finished_at = now(), result_text = $2
        WHERE match_id = $1 AND finished_at IS NULL`,
      [this.matchId, reason]
    );
    await this.startLoop(m.current_loop + 1);
  }

  // Finishes the ball that's being saved, and then lets go of the match.
  async stop() {
    this.running = false;
    clearTimeout(this.timer);
    await this.ticking;
    const client = this.lockClient;
    if (client) {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [this.lockName()]).catch(() => {});
      this.releaseLockClient(client);
    }
  }

  lockName() {
    return `krikbuzz-sim:${this.matchId}`;
  }

  // Only one server may bowl the match. During a deploy the old and new server overlap for a
  // moment, and the new one gets false here until the old one has let go of the lock.
  async acquireLock() {
    const client = await this.pool.connect();
    try {
      const { rows: [r] } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [this.lockName()]);
      if (!r.ok) {
        client.release();
        return false;
      }
    } catch (err) {
      client.release(err);
      throw err;
    }
    this.lockClient = client;
    // Postgres frees the lock when the connection holding it breaks. Forgetting the connection
    // here makes the next tick get the lock again.
    client.on('error', (err) => {
      console.error('[sim] lost the connection that holds the match lock:', err.message);
      this.releaseLockClient(client, err);
    });
    return true;
  }

  // Hands the lock's connection back to the pool, once. With an error, the pool closes it.
  releaseLockClient(client, err) {
    if (this.lockClient !== client) return;
    this.lockClient = null;
    client.release(err);
  }

  schedule(delayMs) {
    if (!this.running) return;
    this.timer = setTimeout(() => { this.ticking = this.tick(); }, delayMs);
  }

  async tick() {
    const startedAt = Date.now();
    try {
      if (!this.lockClient) {
        // Another server may have taken the match over, so this one's state is out of date.
        // Get the lock back, then start again from the database.
        this.state = null;
        this.restartReason ??= 'Abandoned: lost the match lock';
        if (!(await this.acquireLock())) {
          console.log('[sim] another server is running this match; waiting for it to stop');
          return this.schedule(LOCK_RETRY_MS);
        }
      }
      if (this.outOfSync || this.restartReason) {
        await this.restartFromDatabase(this.restartReason ?? 'Abandoned: lost track of a save');
        this.outOfSync = false;
        this.restartReason = null;
      } else if (this.state.finished) {
        await this.startLoop(this.state.loop + 1);
      } else {
        await this.bowlOne();
      }
    } catch (err) {
      // A duplicate seq means the database has a ball this runner doesn't know about. The lock should
      // rule that out. But trying the same seq again would fail forever, so if it does happen, the
      // next tick starts again from the database.
      if (err.code === UNIQUE_VIOLATION && err.constraint === 'balls_pkey') {
        this.outOfSync = true;
        console.error(`[sim] ball ${this.seq + 1} is already in the database; starting a new loop from there`);
      } else {
        console.error('[sim] tick failed, retrying next tick:', err.message);
      }
    }
    // Subtract the time this tick took from the wait, so balls keep a steady beat.
    const wait = this.state?.finished ? this.loopPauseMs : this.intervalMs;
    this.schedule(Math.max(0, wait - (Date.now() - startedAt)));
  }

  async startLoop(loop) {
    const state = newMatchState(this.ctx, this.rng, loop);
    await this.transaction(async (client) => {
      await client.query(
        `INSERT INTO match_loops (match_id, loop, toss_winner, toss_decision, batting_first) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (match_id, loop) DO UPDATE SET toss_winner = EXCLUDED.toss_winner, toss_decision = EXCLUDED.toss_decision,
           batting_first = EXCLUDED.batting_first, started_at = now(), finished_at = NULL, winner = NULL, result_text = NULL`,
        [this.matchId, loop, state.tossWinner, state.tossDecision, state.battingFirst]
      );
      await client.query(
        `UPDATE matches SET status = 'live', current_loop = $2, updated_at = now() WHERE id = $1`,
        [this.matchId, loop]
      );
      await client.query('DELETE FROM balls WHERE match_id = $1 AND loop <= $2', [this.matchId, loop - this.keepLoops]);
    });
    this.state = state;
    this.emit('loop_start', {
      matchId: this.matchId, seq: this.seq, loop,
      tossWinner: state.tossWinner, tossDecision: state.tossDecision, battingFirst: state.battingFirst,
    });
  }

  async bowlOne() {
    const bowledAt = Date.now(); // lets the load test time a ball all the way, saving it included
    const { ball, score, state, events } = bowl(this.ctx, this.state, this.rng);
    const seq = this.seq + 1;
    const fullOver = events.find((e) => e.type === 'over_end' && e.complete);
    const matchEnd = events.find((e) => e.type === 'match_end');

    await this.transaction(async (client) => {
      await client.query(INSERT_BALL, insertParams(this.matchId, seq, ball));
      await client.query('UPDATE matches SET last_seq = $2, updated_at = now() WHERE id = $1', [this.matchId, seq]);
      if (fullOver) await scoreOver(client, this.matchId, fullOver);
      if (matchEnd) {
        await client.query(
          `UPDATE match_loops SET finished_at = now(), winner = $3, result_text = $4 WHERE match_id = $1 AND loop = $2`,
          [this.matchId, ball.loop, matchEnd.result.winner, matchEnd.result.text]
        );
        await client.query(`UPDATE matches SET status = 'finished', updated_at = now() WHERE id = $1`, [this.matchId]);
      }
    });

    // The ball is in the database, so it's safe to keep the new state and announce it.
    this.seq = seq;
    this.state = state;
    this.emit('ball', { matchId: this.matchId, seq, ...ball, score, bowledAt });
    for (const e of events) this.emit(e.type, { matchId: this.matchId, seq, ...e });
  }

  // Runs on the connection that holds the match lock. So a ball never has to wait for a free one, even
  // while many fans arrive at once, and a server that has lost the lock can't save another ball.
  // Only the tests bowl without the lock.
  async transaction(work) {
    const locked = this.lockClient;
    const client = locked ?? await this.pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      if (!locked) client.release();
    }
  }
}

module.exports = { MatchRunner };

if (require.main === module) {
  const pool = require('../db/pool');
  const { loadContext } = require('../seed');
  const { describeBall } = require('../cricket/format');
  const { oversText } = require('../cricket/scorecard.mjs');

  const ctx = loadContext();
  const runner = new MatchRunner({ pool, ctx });
  runner.on('loop_start', (e) => console.log(`[sim] loop ${e.loop}: ${ctx.teams[e.tossWinner].name} won the toss and chose to ${e.tossDecision}`));
  runner.on('ball', (b) => {
    const s = b.score;
    console.log(`#${b.seq} L${b.loop} inn ${b.innings} ${b.over}.${b.ball}  ${describeBall(ctx, b).padEnd(44)} ${ctx.teams[s.battingTeam].short} ${s.runs}/${s.wickets} (${oversText(s.legalBalls)})`);
  });
  runner.on('match_end', (e) => console.log(`[sim] ${e.result.text}. Next loop in ${runner.loopPauseMs / 1000} s`));

  const shutdown = async () => {
    await runner.stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  runner.start();
}

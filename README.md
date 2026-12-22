# Krikbuzz Live

A mobile-first live cricket match centre: a simulated match bowls one ball every 3 seconds, and fans follow the score, predict overs, chat and ask an AI about the match.

Work in progress. Done so far: the database schema, seed data and the ball simulator.

## Run it locally

You need Node 22+ and Docker.

```
docker compose up -d                 # Postgres on 127.0.0.1:5434
cd backend
cp .env.example .env
npm install
npm run db:setup                     # tables + seed data, safe to run again
npm run sim                          # the live match, one ball every 3 s
```

Other commands:

```
npm test                             # unit tests
npm run sim:dry                      # one match in memory, with the scorecard
npm run sim:dry -- --stats           # 500 matches: averages, and how often each prediction bucket comes up
```

## How the match data works

- `seed/` holds two fictional teams of 11, the `demo` match settings and the simulator's odds, and the demo logins.
- `backend/src/cricket/engine.js` decides each ball. It's pure: it never touches the database, a timer or `Math.random`, so the same seed always plays the same match. That's how the tests can check hundreds of matches.
- `backend/src/sim/runner.js` saves each ball with the next `seq`, then announces it. `seq` never resets: when the demo restarts, it starts a new `loop` and carries on counting.
- The scorecard isn't stored anywhere. `backend/src/cricket/scorecard.js` works it out from the `balls` table every time.

Numbering: overs are 0-based like a scoreboard (`3.2` = `over_no` 3, `ball_no` 2). A wide or no-ball shares its number with the legal ball that follows.

Simplifications: no byes or leg-byes, a run-out always dismisses the striker, the new batter takes strike, and a tie has no super over. After a server restart, the unfinished loop is marked abandoned and a new one starts. The same happens if a save goes through but the runner never hears back.

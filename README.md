# Krikbuzz Live

A mobile-first live cricket match centre: a simulated match bowls one ball every 3 seconds, and fans follow the score, predict overs, chat and ask an AI about the match.

Work in progress. Done so far: the database schema, seed data, the ball simulator, and the API with logins.

## Run it locally

You need Node 22+ and Docker.

```
docker compose up -d                 # Postgres on 127.0.0.1:5434
cd backend
cp .env.example .env                 # then set JWT_SECRET in it (the file says how)
npm install
npm run db:setup                     # tables + seed data, safe to run again
npm start                            # the API on http://localhost:4000 and the live match, one ball every 3 s
```

Other commands:

```
npm run dev                          # like npm start, but restarts when you save a file
npm run sim                          # only the live match, without the API
npm test                             # unit tests, plus the API tests if TEST_DATABASE_URL is set
npm run sim:dry                      # one match in memory, with the scorecard
npm run sim:dry -- --stats           # 500 matches: averages, and how often each prediction bucket comes up
```

The API tests use a second, throwaway database so they never touch your match data. Create it once with `docker exec krikbuzz-pg createdb -U krikbuzz krikbuzz_test`, then uncomment `TEST_DATABASE_URL` in `.env`.

## API

Everything is JSON under `/api`. To call a route that needs a login, send the token you got from register or login as `Authorization: Bearer <token>`. The demo fan and admin logins are in `backend/seed/users.json`.

| Route | Who can call it | What it does |
|---|---|---|
| `GET /api/health` | anyone | Whether the database is up, whether this server is bowling, and seconds since the last ball |
| `GET /api/matches` | anyone | Each match with its teams, loop, live score and the next over you can predict |
| `GET /api/matches/:id/scorecard` | anyone | The current loop's full scorecard, with player names |
| `POST /api/auth/register` | anyone | Takes `{ email, password, name }`, makes a fan account and returns `{ token, user }` |
| `POST /api/auth/login` | anyone | Takes `{ email, password }` and returns `{ token, user }` |
| `GET /api/auth/me` | logged in | The logged-in user |
| `POST /api/admin/matches/:id/restart` | admins | Abandons the current loop. A new one starts on the next tick. |

Errors come back as `{ "error": "..." }` with a status code: 400 for bad input, 401 when you're not logged in or the password is wrong, 403 when you're not an admin, 404 when there's no such thing, 409 when the email already has an account, and 429 after 10 wrong passwords in 15 minutes or 10 sign-ups in an hour from one IP address. Logging in correctly never counts, and neither does a sign-up form with a mistake in it.

A token only holds the user id. The server looks up the role in the database on every request, so a change of role takes effect at once.

## How the match data works

- `backend/seed/` holds two fictional teams of 11, the `demo` match settings and the simulator's odds, and the demo logins.
- `backend/src/cricket/engine.js` decides each ball. It's pure: it never touches the database, a timer or `Math.random`, so the same seed always plays the same match. That's how the tests can check hundreds of matches.
- `backend/src/sim/runner.js` saves each ball with the next `seq`, then announces it. `seq` never resets: when the demo restarts, it starts a new `loop` and carries on counting.
- The scorecard isn't stored anywhere. `backend/src/cricket/scorecard.js` works it out from the `balls` table every time.

Numbering: overs are 0-based like a scoreboard (`3.2` = `over_no` 3, `ball_no` 2). A wide or no-ball shares its number with the legal ball that follows.

Simplifications: no byes or leg-byes, a run-out always dismisses the striker, the new batter takes strike, and a tie has no super over. After a server restart, or when an admin restarts the demo, the unfinished loop is marked abandoned and a new one starts. The same happens if the server loses its database connection for a moment, or if a save goes through but the runner never hears back.

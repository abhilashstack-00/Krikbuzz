# Krikbuzz Live

A mobile-first live cricket match centre: a simulated match bowls one ball every 3 seconds, and fans follow the score, predict overs, chat and ask an AI about the match.

Live link: https://krikbuzz-production-cad50ff7.up.railway.app

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it works inside.

## Test logins

| | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.test` | `fan-demo-2026` |
| Admin | `admin@krikbuzz.test` | `admin-demo-2026` |

You can watch and ask questions without a login. To predict and chat, use the fan or sign up with any email address, because the site never sends any mail. The admin can also restart the match for everyone: log in, then tap your name at the top right.

Both come from [backend/seed/users.json](backend/seed/users.json).

## Feature status

| Feature | Status |
|---|---|
| Signing up and logging in, with the fan and admin roles checked on the server | done |
| The live score with wickets, overs and the run rate, and the full scorecard, all worked out from the saved balls | done |
| Every ball to everyone who's watching. A phone that loses its signal catches up on the balls it missed | done |
| Predicting the next over for points, with a live leaderboard | done |
| A chat where a word filter and an AI keep abuse out | done |
| Commentary: every ball says right away what happened and how, and after the over an AI puts that into words | done |
| Asking about the match and getting an answer in the same language. An AI words it, but the numbers come from the database | done |
| A page made for phones, that also works with a keyboard or a screen reader | done |
| A scorecard that works offline. Once the page has been open on a phone, it opens there [without a connection](#without-a-connection) too | done |
| A summary after each innings: an AI picks three highlights from the facts and says in a sentence or two how it went | done |
| Several servers that share the crowd | not built, but ARCHITECTURE.md says [how it would work](ARCHITECTURE.md#what-breaks-first-at-100000-fans) |
| Push notifications, questions by voice | not built |

## Run it locally

You need Node 22.13+ and Docker. Run everything from the top folder.

```
docker compose up -d                   # Postgres on 127.0.0.1:5434
cp backend/.env.example backend/.env   # then set JWT_SECRET in it (the file says how)
npm install                            # for the server and the site
npm run build                          # the site
npm run db:setup                       # tables + seed data, safe to run again
npm start                              # everything on http://localhost:4000, one ball every 3 s
```

While you work on the code, run these two side by side instead of `npm start`, and open the address the second one prints. The page updates when you save a file.

```
npm run dev -w backend                 # the server, which restarts when you save a file
npm run dev -w frontend                # the site, which gets its data from that server
```

Other commands:

```
npm test                               # all the tests
npm run load-test -w backend           # 50 people watch for a minute: how long do they wait, and does anyone miss a ball?
npm run try-ai -w backend              # does the real AI refuse the right chat messages? (needs a GEMINI_API_KEY)
npm run try-ask -w backend             # does the real AI understand questions about the match? (needs one too)
npm run sim -w backend                 # only the live match, without the API or the site
npm run sim:dry -w backend             # one match in memory, with the scorecard
npm run sim:dry -w backend -- --stats  # 500 matches: averages, and how often each prediction bucket comes up
```

The load test watches your own server. Add an address to test another one: `npm run load-test -w backend -- https://krikbuzz-production-cad50ff7.up.railway.app`.

The API, prediction, chat, ask and live feed tests use a second, throwaway database so they never touch your match data. Without one they're skipped. Create it once with `docker exec krikbuzz-pg createdb -U krikbuzz krikbuzz_test`, then uncomment `TEST_DATABASE_URL` in `backend/.env`.

GitHub also runs all the tests after each push, and shows [the results](https://github.com/abhilashstack-00/Krikbuzz/actions).

## API

Everything is JSON under `/api`. To call a route that needs a login, send the token you got from signup or login as `Authorization: Bearer <token>`.

| Route | Who can call it | What it does |
|---|---|---|
| `GET /api/health` | anyone | `status` is `ok` while the server can reach its database. Also says whether this server is bowling, and how many seconds ago the last ball was |
| `GET /api/matches` | anyone | Each match with its teams, loop, live score and the next over you can predict |
| `GET /api/matches/:id/scorecard` | anyone | The current loop's full scorecard, with player names |
| `GET /api/matches/:id/balls?since=123` | anyone | `{ balls }`: every ball after number 123, oldest first, for an app that can't use [the live feed](#the-live-feed). Without `since`, all the balls that are stored |
| `GET /api/matches/:id/chat` | anyone | The last 50 chat messages, oldest first |
| `POST /api/matches/:id/chat` | logged in | Takes `{ text }` with 1 to 500 characters, sends it to everyone watching and returns the saved `{ message }` |
| `POST /api/matches/:id/ask` | anyone | Takes `{ question }` with 1 to 200 characters and returns `{ answer, basedOn, score }` (see [how it works](ARCHITECTURE.md#ask-the-match)) |
| `POST /api/auth/signup` | anyone | Takes `{ email, password, name }`, makes a fan account and returns `{ token, user }` |
| `POST /api/auth/login` | anyone | Takes `{ email, password }` and returns `{ token, user }` |
| `GET /api/auth/me` | logged in | The logged-in user |
| `POST /api/matches/:id/predictions` | logged in | Takes `{ innings, over, bucket }`, where `bucket` is `0-5`, `6-10` or `11+`, and returns the saved `{ prediction }` |
| `GET /api/matches/:id/predictions` | logged in | Your predictions in the current loop with their points, newest first |
| `GET /api/matches/:id/leaderboard` | anyone | `{ leaderboard, me }`: the 100 fans with the most points, and your own rank if you send a token |
| `POST /api/matches/:id/simulate` | admins | Starts the simulated match afresh: the current loop is abandoned, and a new one begins on the next tick |

Errors come back as `{ "error": "..." }` with a status code: 400 for bad input, 401 when you're not logged in or the password is wrong, 403 when you're not an admin, 404 when there's no such thing, 409 when the email already has an account or the over you're predicting is locked or already predicted, 422 when a chat message or a new fan's name looks abusive, 503 when there's no AI to read a question, and 429 when it's too much: 10 wrong passwords in 15 minutes, 200 sign-ups in an hour or 30 questions in a minute from one IP address, or 5 chat messages in 10 seconds from one fan. Logging in correctly never counts, and neither does a sign-up form with a mistake in it.

A token only holds the user id. The server looks up the role in the database on every request, so a change of role takes effect at once.

Overs count from 0, like on a scoreboard: `3.2` is `over` 3, `ball` 2, and fans call it the fourth over. A wide or a no-ball has the same number as the legal ball after it.

## Predictions

Fans guess how many runs the next over will bring: 0-5, 6-10 or 11+. The right range earns 10 points, the one next to it 3, and anything else 0. "Next to it" counts on both sides, so 6-10 always earns something.

- One over is open at a time. It opens when the over before it starts and locks at its own first ball, which gives fans about 20 seconds. `GET /api/matches` says which over it is (`nextOver`).
- Each fan gets one prediction per over and can't change it.
- An over that the innings cuts short doesn't count, and neither does one that's never bowled. The API calls those `void`.

The ranges and the points are in `backend/src/cricket/predictions.mjs`, which the server and the page share.

## The live feed

The page gets every ball over a WebSocket on `/ws?matchId=demo`. Watching needs no login. Each message is JSON with a `type`:

| Type | When | What's in it |
|---|---|---|
| `snapshot` | first, for a new visitor | The match, every ball of the current loop, the leaderboard and the last 50 chat messages |
| `replay` | first, for someone coming back | The same without the balls, and in `missed` how many balls follow |
| `ball` | for each ball they missed, oldest first, and then for each new one as soon as it's saved | The ball and its `seq`. A new one also has the score, and a missed one its commentary |
| `commentary` | right behind each new ball, and again after the over | The ball's `seq` and what happened in `text`. The second time, the AI's sentence is in `ai`. It's a message of its own so that slow commentary can't hold up the score. |
| `over_end`, `innings_end`, `match_end`, `loop_start` | when they happen | The over's runs, the innings total, the result, or the next toss |
| `innings_summary` | a few seconds after `innings_end`, if somebody is watching | Three `highlights`, and the AI's `text`, which is null when it had no answer that could be used |
| `leaderboard` | after each full over | The 20 fans with the most points. Your own rank isn't in it, because everyone gets the same message. `GET /api/matches/:id/leaderboard` has that. |
| `chat` | when a fan writes something | The message, with its `id`, the fan's name and the time. The fan who wrote it also gets it back from the API, so the page uses the `id` to show it once. |
| `heartbeat` | every 10 s | Only the match id. It tells the page that the connection still works. |

Every ball has a number, its `seq`, that goes up by one and never resets. To catch up after a break, connect to `/ws?matchId=demo&since=123`, where 123 is the last ball you have. The server then sends every ball after it, once and in order, before it goes on with the live ones. It keeps the balls of three matches, so this works after breaks of up to about 25 minutes. ARCHITECTURE.md has [the steps](ARCHITECTURE.md#coming-back-after-a-lost-signal).

The page only ever sends `hidden` when its tab goes to the background, and `visible` when it's back. That way the AI doesn't write commentary for a tab that nobody is looking at.

## Without a connection

The page also opens without a connection, on any phone or computer where it has been open before. It shows the match as it was at the last ball that arrived, with the scorecard, and says from what time that is. Predicting, chatting and asking have to wait. When the signal is back, the match goes on by itself.

To try it, open the live link, wait for a ball, switch on flight mode and open the page again. With "Add to Home screen" in the browser's menu it also gets an icon and opens like an app.

On your own computer this only works after `npm run build` and `npm start`, because `npm run dev` leaves it out. ARCHITECTURE.md explains [how it works](ARCHITECTURE.md#without-a-connection).

## The simulated match

`backend/seed/` holds the two fictional teams of 11, the settings of the `demo` match with the simulator's odds, and the demo logins. The match starts again half a minute after it ends, with a new toss.

A few rules are simpler than in real cricket: there are no byes or leg-byes, a run-out always dismisses the striker, the new batter takes strike, and a tie has no super over.

## Hosting

The live link is one Railway service that runs everything, with a Railway Postgres beside it. Railway installs both parts from the top folder and runs `npm run build` by itself. The rest is set on the service:

| Setting | Value | Why |
|---|---|---|
| Root directory | empty | The server and the site are built together |
| Pre-deploy command | `npm run db:setup` | Brings the tables up to date before the new server starts |
| Start command | `node backend/src/server.js` | With `npm start`, Railway's stop signal goes to npm and the server never hears it, so it's cut off instead of finishing what it's doing |
| `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY` | secret | `backend/.env.example` explains them |
| `TRUST_PROXY` | `1` | The limits on logins, sign-ups and questions count each visitor by their own IP address. Without it they'd count Railway's proxies, which visitors share |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `10` | The time an old server gets to finish |

## AI usage log

I built Krikbuzz Live with Claude Code, an AI that works in my project folder. It wrote most of the code, the tests and the documents. I decided what to build and in which order, chose Railway and Google's free AI plan, set up the accounts and secrets, and approved every release.

- 21 and 22 Dec: the database, the match simulator, the API with logins, and going live on Railway
- 23 Dec: the live feed, the match screen, predictions, the leaderboard and the chat
- 24 Dec: the AI commentary
- 25 Dec: asking the match, the scorecard, the load test and ARCHITECTURE.md
- 26 Dec: comparing everything with the brief, the contract tests, commentary that keeps to the ball data, a scorecard that works offline, the innings summary, and tests that run on GitHub after each push

# Krikbuzz Live

A mobile-first live cricket match centre: a simulated match bowls one ball every 3 seconds, and fans follow the score, predict overs, chat and ask an AI about the match.

Live link: https://krikbuzz-production-cad50ff7.up.railway.app

Work in progress. Done so far: the ball simulator, the live score screen, catching up after a lost connection, logins, over predictions, the leaderboard, the chat, the AI commentary and asking an AI about the match.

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
npm run load-test -w backend           # 50 people watch for a minute: how late is each ball, and does anyone miss one?
npm run try-ai -w backend              # does the real AI refuse the right chat messages? (needs a GEMINI_API_KEY)
npm run try-ask -w backend             # does the real AI understand questions about the match? (needs one too)
npm run sim -w backend                 # only the live match, without the API or the site
npm run sim:dry -w backend             # one match in memory, with the scorecard
npm run sim:dry -w backend -- --stats  # 500 matches: averages, and how often each prediction bucket comes up
```

The load test watches your own server. Add an address to test another one: `npm run load-test -w backend -- https://krikbuzz-production-cad50ff7.up.railway.app`.

The API, prediction, chat, ask and live feed tests use a second, throwaway database so they never touch your match data. Without one they're skipped. Create it once with `docker exec krikbuzz-pg createdb -U krikbuzz krikbuzz_test`, then uncomment `TEST_DATABASE_URL` in `backend/.env`.

## API

Everything is JSON under `/api`. To call a route that needs a login, send the token you got from register or login as `Authorization: Bearer <token>`. The demo fan and admin logins are in `backend/seed/users.json`.

| Route | Who can call it | What it does |
|---|---|---|
| `GET /api/health` | anyone | Whether the database is up, whether this server is bowling, and seconds since the last ball |
| `GET /api/matches` | anyone | Each match with its teams, loop, live score and the next over you can predict |
| `GET /api/matches/:id/scorecard` | anyone | The current loop's full scorecard, with player names |
| `GET /api/matches/:id/chat` | anyone | The last 50 chat messages, oldest first |
| `POST /api/matches/:id/chat` | logged in | Takes `{ text }` with 1 to 500 characters, sends it to everyone watching and returns the saved `{ message }` |
| `POST /api/matches/:id/ask` | anyone | Takes `{ question }` with 1 to 200 characters and returns `{ answer, basedOn, score }` (see [Ask the match](#ask-the-match)) |
| `POST /api/auth/register` | anyone | Takes `{ email, password, name }`, makes a fan account and returns `{ token, user }` |
| `POST /api/auth/login` | anyone | Takes `{ email, password }` and returns `{ token, user }` |
| `GET /api/auth/me` | logged in | The logged-in user |
| `POST /api/predictions` | logged in | Takes `{ matchId, innings, over, bucket }`, where `bucket` is `low`, `mid` or `high`, and returns the saved `{ prediction }` |
| `GET /api/predictions?matchId=demo` | logged in | Your predictions in the current match with their points, newest first |
| `GET /api/leaderboard` | anyone | `{ top, me }`: the 20 fans with the most points, and your own rank if you send a token |
| `POST /api/admin/matches/:id/restart` | admins | Abandons the current loop. A new one starts on the next tick. |

Errors come back as `{ "error": "..." }` with a status code: 400 for bad input, 401 when you're not logged in or the password is wrong, 403 when you're not an admin, 404 when there's no such thing, 409 when the email already has an account or the over you're predicting is locked or already predicted, 422 when a chat message or a new fan's name looks abusive, 503 when there's no AI to read a question, and 429 when it's too much: 10 wrong passwords in 15 minutes, 10 sign-ups in an hour or 10 questions in a minute from one IP address, or 5 chat messages in 10 seconds from one fan. Logging in correctly never counts, and neither does a sign-up form with a mistake in it.

A token only holds the user id. The server looks up the role in the database on every request, so a change of role takes effect at once.

## Predictions

Fans guess how many runs the next over will bring: 0-5, 6-10 or 11+. The right range earns 10 points, the one next to it 3, and anything else 0. "Next to it" counts on both sides, so 6-10 always earns something.

- One over is open at a time. It opens when the over before it starts and locks at its own first ball, which gives fans about 20 seconds. `GET /api/matches` says which over it is (`nextOver`).
- Each fan gets one prediction per over and can't change it. A unique key in the database makes sure of that, even when two requests arrive together.
- The demo plays the same overs again in every match, so the server adds the current loop to each prediction. Without it, over 5 of the second match would look like a duplicate of over 5 of the first.
- The points are saved in the same transaction as the over's last ball. If the server crashes, that over has either both or neither.
- An over that the innings cuts short doesn't count, and neither does one that's never bowled. The API calls those `void`.
- The balls of old matches are deleted (the last 10 matches are kept), but predictions stay, so nobody loses points.

The ranges and the points are in `backend/src/cricket/predictions.mjs`, which the server and the page share. The page's own part is in `frontend/src/fan/`: `api.js` sends the requests, `useAccount.js` keeps the login in the browser, and `usePredictions.js` makes the picks and asks for your points after each over. A pick shows as soon as you tap it, and goes back with a reason if the server refuses it.

## Commentary

The commentary on a ball comes in two halves. First there's a plain line that says what happened, such as "Bhutia to Menon, FOUR". The server makes it from the ball itself and sends it straight away. After the over, an AI adds a sentence to each of its balls that says how it happened, such as "Short and wide, cut away past point." The simulator only decides the runs and the wickets, so the AI makes up the shot and the fielder, and a note on the page says so.

`backend/src/commentary/commentator.js` does this when an over ends:

1. It asks the AI about all the balls in one request. Asking after every ball would take up to 28,800 requests a day, and the free plan allows 500 for each model. Only the over goes to Google, nothing about the fans.
2. It checks the answer. There has to be one sentence for every ball. A sentence with a number or a player's name in it is left out, because the AI could get those wrong.
3. It saves the sentences, and only then sends them to everyone watching.

The score never waits for any of this. When the AI is slow, busy or over its limit, the plain lines are there anyway. `backend/src/ai/gemini.js` asks a second model if the first has no answer, and leaves a model that failed alone for a minute.

The AI only writes while someone is looking. The page sends `hidden` when its tab goes to the background and `visible` when it's back, so a forgotten tab doesn't use up the requests. The two models have 1,000 a day, enough for about five hours of watching. Someone who arrives after a quiet spell gets the last over written up at the next ball.

## Ask the match

Anyone can ask about the match, such as "Who's the top scorer?" or "Lama ne kitne run banaye?" An AI that answers by itself makes up numbers now and then. So here the numbers come from the database, and the AI only reads the question and words the answer. The code is in `backend/src/ask/`:

1. `questionReader.js` asks an AI what the question is about: which of our 12 topics, which player and which over. This AI can't write. It only says how likely each option on our lists is, so whatever a question tells it to do, all that comes back is something from a list. A question about anything else, such as the weather, is refused here.
2. `facts.js` looks the topic up and writes down what the database says, in plain sentences: "Most runs in the match: Tenzin Lama with 65 runs off 35 balls." The numbers come from the saved balls, through the same code as the scorecard on the page, so an answer can't disagree with the score above it. Something that hasn't happened yet is a fact too: "No wicket has fallen yet."
3. `answerer.js` gives the question and the facts to a second AI, which answers in a sentence or two, in the language of the question. If the facts don't have the answer, it says so, and the fan is told that the scorecard doesn't say.

Before an answer goes out, the server checks that every number, player and team in it is in the facts as well. If something isn't, or if the second AI is slow or over its limit, the fan gets the facts themselves. The check can't notice when the AI mixes up two things that are both in the facts, so the facts leave little room for that. They say "bowled by Vishnu Raghavan of Coastal Cyclones", for example, because with only the name the AI once got the team wrong.

On the page (`frontend/src/components/Ask.jsx`), each answer has the score it goes with next to it, because the match moves on every 3 seconds. The facts that the AI had are below it, under "From the scorecard".

Most answers take a second or two. If an AI is slow, a second request starts after 1.5 seconds, and whichever is answered first counts (`backend/src/ai/firstAnswer.js`).

The first AI has 10,000 free requests a day, which it shares with the chat, and the second has 1,000, which it shares with the commentary. Only the question goes to Google, without the fan's name. Nothing is saved, and only the fan who asked sees the answer.

## Chat

Anyone can read the chat, and fans who are logged in can write in it. `backend/src/routes/chat.js` takes a new message through these steps:

1. The fan's own limit, 5 messages in 10 seconds. Refused messages count too, so nobody can keep changing a word until it gets through.
2. The word filter. Abuse gets a 422 and is never saved.
3. The AI check, if the server has a `GEMINI_API_KEY`. It reads what the word filter let through, because abuse doesn't need a rude word: "go back to where you came from" has none. The AI scores each message from 0 to 1, and 0.6 or more is refused. Only the message goes to Google, not the fan's name, and on the free plan Google may use it to improve its products. If there's no answer within 3 seconds, the message goes through, and the AI isn't asked again for half a minute.
4. The message is saved, and only then sent to everyone over the live feed.

Steps 2 and 3 are in `backend/src/moderation/`.

The word filter knows English, Hindi and Hinglish, and the usual disguises such as "f*ck", "b1tch" and "f u c k". It only looks for whole words. Otherwise it would refuse a message about the Wankhede stadium, and "catch chod diya", which means that someone dropped a catch. Insults like "idiot" are fine about a shot but not about another fan. New fans' names go through the same filter.

## The live feed

The page gets every ball over a WebSocket on `/ws`. Watching needs no login. Each message is JSON with a `type`:

| Type | When | What's in it |
|---|---|---|
| `snapshot` | first, for a new visitor | The match, every ball of the current loop, the leaderboard and the last 50 chat messages |
| `replay` | first, for someone coming back | The same, but only the balls they missed |
| `ball` | as soon as a ball is saved | The ball, its `seq` and the score |
| `commentary` | right behind each ball, and again after the over | The ball's `seq` and its plain line in `text`. The second time, the AI's sentence is in `ai`. It's a message of its own so that slow commentary can't hold up the score. |
| `over_end`, `innings_end`, `match_end`, `loop_start` | when they happen | The over's runs, the innings total, the result, or the next toss |
| `leaderboard` | after each full over | The 20 fans with the most points. Your own rank isn't in it, because everyone gets the same message. `GET /api/leaderboard` has that. |
| `chat` | when a fan writes something | The message, with its `id`, the fan's name and the time. The fan who wrote it also gets it back from the API, so the page uses the `id` to show it once. |
| `heartbeat` | every 10 s | Only the match id. It tells the page that the connection still works. |

Every ball has a number, its `seq`, that goes up by one and never resets. That's what makes it possible to catch up. When a phone loses its signal, the page keeps the last score, says "Reconnecting" and tries again every few seconds. It connects to `/ws?lastSeq=123`, where 123 is the last ball it has, and the server does this:

1. It puts the phone on the live list straight away, but holds its live messages back.
2. It reads the balls after 123 from the database and sends them.
3. It sends the messages it held back, leaving out any ball that was already part of step 2.

Joining the live list last would be simpler, but a ball bowled between reading and joining would be lost. Someone who missed more than 300 balls gets a new snapshot, because by then a different match is on.

The server's half is `backend/src/realtime/liveFeed.js`. The page's half is in `frontend/src/live/`: `connection.js` stays connected, `matchState.js` keeps the match up to date, and `matchView.js` works out what to show.

## How the match data works

- `backend/seed/` holds two fictional teams of 11, the `demo` match settings and the simulator's odds, and the demo logins.
- `backend/src/cricket/engine.js` decides each ball. It's pure: it never touches the database, a timer or `Math.random`, so the same seed always plays the same match. That's how the tests can check hundreds of matches.
- `backend/src/sim/runner.js` saves each ball with the next `seq`, then announces it. When the demo restarts, it starts a new `loop`, and `seq` carries on counting.
- The scorecard isn't stored anywhere. `backend/src/cricket/scorecard.mjs` works it out from the balls every time. The server and the page both use that file, so the API and the screen can't show different scores.

Numbering: overs are 0-based like a scoreboard (`3.2` = `over_no` 3, `ball_no` 2). A wide or no-ball shares its number with the legal ball that follows.

Simplifications: no byes or leg-byes, a run-out always dismisses the striker, the new batter takes strike, and a tie has no super over. After a server restart, or when an admin restarts the demo, the unfinished loop is marked abandoned and a new one starts. The same happens if the server loses its database connection for a moment, or if a save goes through but the runner never hears back.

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

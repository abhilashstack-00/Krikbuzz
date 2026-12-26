# How Krikbuzz Live works

[README.md](README.md) says how to run the project and lists its API. This file explains how it works inside, why it's built this way, and where it stops coping.

## The parts

```mermaid
flowchart TB
    phone["Fans' phones<br>the React page"]
    subgraph server["One Node server"]
        feed["Live feed<br>WebSocket on /ws"]
        api["API and website<br>HTTP"]
        runner["Match runner<br>a ball every 3 s"]
        comm["AI commentary<br>and summaries"]
        ask["AI chat check<br>and answers"]
    end
    db[("Postgres")]
    google["Google's AI"]

    phone ~~~ feed
    feed ~~~ runner
    feed ~~~ comm
    feed -->|balls, commentary, chat, leaderboard| phone
    phone -->|logins, predictions, chat, questions| api
    runner --> feed
    comm --> feed
    api --> ask
    runner --> db
    api --> db
    comm --> google
    ask --> google
```

One Node program bowls the match, sends the live feed, and serves the API and the website. That makes one thing to deploy and one address for the page, and the parts can tell each other things with Node's own events. Whatever has to survive a restart is in Postgres. Google's AI only gets jobs that the match can do without.

The price is that all of it shares one thread, so nothing slow may run there. Password checks run on other threads, for example. With a library that didn't do that, 20 people logging in at once held a ball up for more than a second.

Everything a fan sends goes to the API, chat messages included. The logins, the limits and the error codes are there already, so the WebSocket only has to send things out, and that goes for new chat messages too.

## How a ball reaches a phone

```mermaid
sequenceDiagram
    participant Runner as Match runner
    participant DB as Postgres
    participant Feed as Live feed
    participant Phones as Every phone
    participant Comm as Commentary
    Runner->>DB: save the next ball
    DB-->>Runner: saved
    Runner->>Feed: announce it
    Feed->>Phones: the ball and the score
    Feed->>Phones: its plain line, "Bhutia to Menon, FOUR"
    Note over Runner,Comm: after the last ball of an over
    Runner->>Comm: the over is finished
    Note over Comm: asks the AI about<br>all its balls at once
    Comm->>DB: save the sentences
    Comm->>Feed: announce them
    Feed->>Phones: a sentence for each ball
```

1. [engine.js](backend/src/cricket/engine.js) decides what happens on the ball, down to the shot and where it goes. It never touches the database, a timer or `Math.random`, so the same seed always plays the same match. That's how the tests can check hundreds of matches.
2. [runner.js](backend/src/sim/runner.js) saves the ball in one transaction. If the ball ends an over, the fans' points are in the same transaction, and if it ends the match, so is the result. The runner has a database connection of its own for this, so a ball never waits behind a crowd of fans.
3. Only then does the runner announce the ball, so a crash can never take back something that fans have already seen.
4. [liveFeed.js](backend/src/realtime/liveFeed.js) turns the ball into JSON once and sends it to everyone. The commentary follows in a message of its own, so it can never hold up the score.
5. The page adds the ball to the ones it has and works out the score.

The scorecard isn't saved anywhere. [scorecard.mjs](backend/src/cricket/scorecard.mjs) works it out from the balls every time, and the page uses the same file as the server. So the page, the API and the answers in the Ask tab always agree.

On the live site, 50 people watching at once each got every ball. Half of the balls arrived within 0.1 seconds, and all of them within 0.4.

## Coming back after a lost signal

Every ball has a number, its `seq`. It goes up by one with each ball and never starts again, not even when the next match begins. So "everything after 123" always means the same balls.

```mermaid
sequenceDiagram
    participant Phone
    participant Feed as Live feed
    participant DB as Postgres
    Note over Phone: lost its signal after ball 123
    Phone->>Feed: connect to /ws?matchId=demo&since=123
    Note over Feed: puts the phone on the live list,<br>but holds its messages back
    Feed->>DB: the balls after 123
    Note over Feed: ball 127 is bowled now<br>and held back
    DB-->>Feed: 124, 125 and 126
    Feed->>Phone: 124, 125 and 126, one by one
    Feed->>Phone: ball 127, which it held back
```

The order matters. If the server read the missed balls first and put the phone on the list after that, a ball bowled in between would be lost. This way round, the worst that can happen is that the server has a ball twice, and its `seq` gives the second one away.

The page has its own share of the work, in [connection.js](frontend/src/live/connection.js):

- The server says something at least every 10 seconds. After 25 seconds of silence the page gives up on the connection, because a browser often doesn't notice by itself that the signal is gone.
- It tries again after about half a second and then waits longer each time, up to 5 seconds. Part of each wait is random, so the fans don't all come back at the same moment after a restart.
- If a ball is missing, it reconnects and asks for that one.

The balls they missed come one by one, but the page only shows them once the last one is there. After more than five minutes away it asks for the whole match instead, because by then that's less to send than every ball it missed.

## Without a connection

To open without a connection, the page needs two things that are already on the phone: its own files, and a match to show.

The files are the job of [sw.js](frontend/src/sw.js). It's a service worker, a small program that the browser runs beside the page and that sees every request the page makes. On the first visit it saves the page with its script, styles and fonts. If the server hasn't answered within 3 seconds, the page opens from there.

The match is saved by the page itself, after every ball, in [savedMatch.js](frontend/src/live/savedMatch.js). The score and the scorecard are always worked out from the balls, so they come out right without a connection too.

An old score must not look like a live one. After 3 seconds without a connection the board says "Offline", and the guessing game makes way for the time the score is from. A page that has just been opened does that sooner, as soon as it's clear that it can't connect. Once it can, it asks for the whole match, and that takes the place of the saved one.

Saved files bring a danger of their own: fans could be stuck with an old version. So whenever the server answers, the page comes from there. Each build also puts a new list of files into the service worker. The browser notices, saves the new files and deletes the old ones. The API's answers are never saved.

## What's in the database

| Table | One row is |
|---|---|
| `users` | a fan or an admin, with a bcrypt hash of the password |
| `teams`, `players` | one of the two made-up teams, or one of their 22 players |
| `matches` | the demo match, with its current loop and its last `seq` |
| `match_loops` | one run of the demo: its toss and its result |
| `innings_summaries` | an innings that has ended: its three highlights and the AI's text |
| `balls` | one ball, with its `seq`, who bowled it to whom, and how it happened |
| `predictions` | one fan's guess for one over |
| `chat_messages` | one message |

The demo starts again after every match, so there's an over 5 in each of them. The `loop` number tells them apart, and the server adds it to every prediction. Without it, over 5 of the second match would look like a duplicate of over 5 of the first.

A ball every 3 seconds makes about a million rows in five weeks. So when a match starts, the runner deletes the balls of all but that match and the two before it. The predictions stay, and nobody loses points.

The tables are defined in [schema.sql](backend/src/db/schema.sql).

## Predictions

The rules are in the [README](README.md#predictions). This is how the server keeps to them:

- The open over is always the one after the over of the last saved ball. No clock decides it, so none can be wrong. The server and the page work it out with the same function, in [live.mjs](backend/src/cricket/live.mjs).
- If two requests from one fan arrive together, a unique key on fan, match, loop, innings and over only lets one of them in. The other gets a 409.
- If the server crashes as an over ends, that over has either both its last ball and its points or neither, because they're saved in one transaction.

On the page, a pick shows as soon as it's tapped. If the server refuses it, it disappears again and the page says why.

## The AI

| Job | Model | When there's no answer |
|---|---|---|
| Commentary: put into words how each ball happened | Gemini 3.1 Flash-Lite, or 3.5 Flash-Lite if that one fails | Fans see the simulator's own line |
| Summary: pick three highlights of an innings and say how it went | The same two as the commentary | Fans see the first three facts on the list |
| Chat: is this message abusive? | Gemini Decision 2 | The message goes through, because the word filter has already read it |
| Ask: what is this question about? | Gemini Decision 2 | The fan is told to try again in a minute |
| Ask: put the facts into words | The same two as the commentary | The fan gets the facts themselves |

Gemini Decision 2 can't write. It only says how likely each answer on a list is, so whatever a stranger tells it to do, all that comes back is a few numbers. The free plan allows 10,000 requests a day for it, and 500 for each Flash-Lite model.

Google gets the over, the facts about an innings, the message or the question, and never a fan's name. On the free plan it may use them to improve its products. Without a `GEMINI_API_KEY` the site runs without these jobs.

### Commentary

The simulator doesn't stop at the runs and the wickets. From [a list](backend/seed/deliveries.json) it also picks how the ball happened, for example "short and wide, cut past point" for a four, and that's saved with the ball. So each ball has two lines on the page the moment it's bowled: what happened, and how.

After the over, the AI turns the second line into commentary: "Too much width, and it's cut away past point." It gets the data of those balls and nothing else, and it may not add anything to it.

[commentator.js](backend/src/commentary/commentator.js) asks about a whole over in one request, because one for every ball would be up to 28,800 a day. It also stops when nobody is looking: the page tells the server when its tab goes to the background. That way the free requests last for about five hours of watching a day.

The answer has to have one sentence for every ball. Before one goes out, the server checks it. A sentence with a number or a player's name in it is left out, because the AI could get those wrong. So is one with a place, a kind of ball or an event that the ball's own line doesn't have. In the trials, for example, the AI sent a ball to long-on that had gone to long-off. About 3 sentences in 100 were left out, and for those balls fans keep the simulator's line.

The check goes by a list of words, so a wrong shot can still get through. That's rare, because the right one is in the data.

### The summary of an innings

When an innings ends, [summarizer.js](backend/src/commentary/summarizer.js) gives the AI a numbered list of what stood out: the top scorer, the biggest partnership, the over with the most runs and so on. These are sentences that the server makes from the saved balls. The AI answers with the numbers of three, so it can't get a highlight wrong.

It also writes a sentence or two on how the innings went. Those are its own words, so they go through the same check as the answers below. If they don't pass, fans only see the highlights.

That's one request for each innings. If nobody is watching when an innings ends, the request waits for the next visitor. A new match cancels it.

### Ask the match

An AI that answers by itself makes up numbers now and then. So here the numbers come from the database, and the AI only reads the question and words the answer:

1. [questionReader.js](backend/src/ask/questionReader.js) finds out what the question is about: which of our 12 topics, which player and which over. A question about anything else, such as the weather, is refused here.
2. [facts.js](backend/src/ask/facts.js) writes down what the saved balls say about that, in plain sentences: "Most runs in the match: Tenzin Lama with 65 runs off 35 balls." Something that hasn't happened yet is a fact too: "No wicket has fallen yet."
3. [answerer.js](backend/src/ask/answerer.js) gives the question and the facts to an AI, which answers in a sentence or two, in the language of the question. It has to name that language before it answers, and it can only pick one that goes with the letters of the question. Without this, a question in Tamil now and then got its answer in Hindi. If the facts don't have the answer, the fan is told that the scorecard doesn't say.

Before an answer goes out, [factCheck.js](backend/src/ai/factCheck.js) makes sure that every number, player and team in it is in the facts as well. If something isn't, the fan gets the facts themselves.

This check can't notice when the AI mixes up two things that are both in the facts. So the facts leave little room for that: they say "bowled by Vishnu Raghavan of Coastal Cyclones", because with only the name the AI once got the team wrong. The page also shows the facts under each answer, and the score that goes with it.

Most answers take a second or two. When an AI hasn't answered after 1.5 seconds, a second request starts, and the first answer to come back counts. Nothing is saved, and only the fan who asked sees the answer.

### Chat

A new message goes through these steps in [chat.js](backend/src/routes/chat.js):

1. The fan's own limit, 5 messages in 10 seconds. Refused messages count too, or someone could keep changing a word until it gets through.
2. The word filter, which is instant and free. It knows English, Hindi and Hinglish, and the usual ways to disguise a word. It only looks for whole words, or it would refuse a message about the Wankhede stadium. New fans' names go through it as well.
3. The AI. It reads what the word filter let through, because abuse doesn't need a rude word: "go back to where you came from" has none. It gives each message a score from 0 to 1, and 0.6 or more is refused. In the trials, abuse scored at least 0.67 and cricket talk at most 0.4.
4. The message is saved, and only then sent to everyone.

If the AI hasn't answered after 3 seconds, the message goes through and the AI gets half a minute's rest. Without the rest, every message would be 3 seconds late for as long as the AI is down.

## When something goes wrong

| What happens | What the server does | What fans notice |
|---|---|---|
| A phone loses its signal | It drops the phone after about half a minute without a sign of life | "Reconnecting", after 3 seconds "Offline" and the time of the score, and then the balls they missed |
| The database can't be reached | The next ball can't be saved, so it isn't announced. The runner tries again every 3 seconds | The score stands still, and then a new match starts |
| The connection breaks while a ball is being saved | The runner can't tell whether the ball got through. So it trusts the database and starts a new match from there, and `seq` carries on after the last ball that did | A new match starts early |
| The server restarts | Half a match can't go on, because its state was only in memory. It's marked as abandoned and a new one starts, with `seq` carrying on | A few seconds of "Reconnecting" or "Offline", and then a new match |
| Two servers run at once, during a deploy | Only the one that holds a lock in Postgres may bowl, and it saves the balls on the connection that has the lock. If it loses that, it can't save another ball. The other server waits until the lock is free | The same as a restart |
| Someone sends the live feed something broken or far too big | It hangs up on them | Nothing |

## Trade-offs

| I chose | Because | The price |
|---|---|---|
| One Node program for everything | It's one thing to deploy, and its parts can talk to each other directly | It all shares one thread, and I can't just start a second one beside it |
| Working out the score from the balls every time | There's only one version of it, so two screens can't disagree | The server reads the whole match again for everyone who arrives |
| Keeping the state of the match in memory | Saving a ball is one short transaction | A restart ends the match that's on |
| Only Postgres, without Redis | It's one thing less to run and to pay for | The limits are counted in memory, so a restart sets them back to zero |
| Asking the AI about a whole over instead of each ball | The free requests last for about five hours a day instead of less than one | Its sentence comes up to 20 seconds after the ball |
| Letting a chat message through when the AI doesn't answer | The chat never stands still | While Google is down, abuse without a rude word gets through |
| Refusing a question when the scorecard doesn't have the answer | Nobody gets a number that an AI made up | Some fair questions are refused as well |
| Keeping the balls of only three matches | The table stays small, and catching up stays quick | After more than about 25 minutes away, some of the missed balls are gone |
| Login tokens that work for 7 days | The server doesn't need a list of who's logged in | It can't take back a single token, so a stolen one works until it runs out |

## What breaks first at 100,000 fans

One server can't carry that many. To find out where it gives way, I let a simulated crowd loose on it, on a laptop with 4 cores. 500 people were no trouble: when they all arrived together, they had the match within 3 seconds, and after that every ball within 0.1 seconds. Beyond that, the weakest spot comes first:

1. Many people arrive at once, for example after a restart. Late in a match, 1,000 of them waited 5 to 7 seconds, and the next ball came up to 4 seconds late. The server reads the whole match again for each one: six queries, and about 70 KB to send. I'd keep the match in memory and make one snapshot per ball for everyone who arrives.
2. An over ends. 1,000 fans who were logged in waited up to 4.5 seconds for their points. Their pages all ask at the same moment, and each time the database adds up everybody's points. I'd add them up once after each over and let every request read from that.
3. A ball is bowled. 2,000 people kept the server busy for up to 0.1 seconds. For 100,000 that would be 3 to 5 seconds, and there's a ball every 3. One thread sends every message to every fan, and a busy chat makes that many times worse. I'd run several servers. One bowls, which the lock already takes care of, and passes each ball on through Redis, and every server sends it to its own share of the fans. A busy chat would go out in small batches, a few times a second.
4. Points are given out. 100,000 predictions took 1.1 seconds, and the over's last ball waits for them, because they're in one transaction. I'd give the points out right after the ball. If the server crashes in between, it can do that step again, because it only touches predictions that have no points yet.

The steps for coming back would stay the same. They only need the `seq` and the database, so a phone could come back to any of the servers. The limits on logins, questions and chat messages are counted in one server's memory, so they would have to move to Redis too.

`npm run load-test -w backend -- --people 1000` lets a crowd like this loose on your own server.

## How it's tested

The tests in `backend/test/` use a real Postgres database, because that's where the hard cases are: two predictions at the same moment, an over whose last ball can't be saved, a ball that's bowled while a phone is still catching up. One of them runs the page's own code against the real live feed, cuts the connection again and again, and then checks that the page has every ball. Another file, [contract.test.js](backend/test/contract.test.js), goes through the addresses and names that other programs rely on, one by one. The AI is replaced by a small stand-in, so the tests are quick and always give the same result. `npm run try-ai -w backend` and `npm run try-ask -w backend` ask the real one.

The tests in `frontend/test/` don't need a browser. They have stand-ins for what it would do, such as the connection, the phone's storage and the events of the service worker.

After each push, GitHub runs all of them and builds the site, on Linux and with three versions of Node. [tests.yml](.github/workflows/tests.yml) tells it how.

## Where things are

```
backend/
  seed/             the teams, the match settings, the simulator's odds, how a ball can happen, and the demo logins
  src/server.js     starts everything, and stops it in the right order
  src/sim/          the match runner: bowls, saves and announces each ball
  src/cricket/      the rules of the match and of the predictions, without a database or a timer
  src/realtime/     the live feed
  src/routes/       the API, one file for each part of it
  src/http/         what the routes share: logins, limits and errors
  src/db/           the tables and the queries
  src/commentary/   the AI's half of the commentary, and the summary of each innings
  src/ask/          questions about the match, and the facts that answer them
  src/moderation/   keeps abuse out of the chat
  src/ai/           talks to Google's models, and checks what they say against the facts
  scripts/          the load test, and trying out the real AI
frontend/
  src/live/         stays connected, keeps the match up to date, saves it and works out what to show
  src/fan/          the login and the fan's own predictions
  src/components/   what's on the screen
  src/sw.js         opens the page without a connection
  public/           the icons, and what a phone needs to know to install the page like an app
```

# Krikbuzz Live

A mobile-first cricket match centre for following a simulated game, predicting the next over and discussing every ball with other fans.

[Live demo](https://krikbuzz-production-9e329ace.up.railway.app) · [Architecture and data model](ARCHITECTURE.md) · [Environment example](backend/.env.example) · [Local setup](#local-setup)

## Reviewer guide

### Test logins

- **Guest** Open the live demo in a private window. Scores, chat history, rankings and Ask the Match are public.
- **Fan** Choose Sign up and enter a unique email, display name and password of at least eight characters. Sign out and use that same email and password to test login. Use the same account in another window to test duplicate picks. There is no shared production password.
- **Admin** A fan calling the simulation endpoint receives 403. The local role setup below explains how to promote a test account in your own database. Production admin credentials are private.

### Feature status

| Area | Status and evidence |
| --- | --- |
| M1–M2 | Bearer sessions, role checks, persisted ball sequence and legal-ball scoring implemented. |
| M3 and G1 | Railway runs two API replicas and one worker. The public 50-client check split 22/28, received 250/250 updates, measured 529 ms maximum latency and replayed two missed deliveries across replicas. |
| M4–M5 | Prediction locking, settlement, rankings, moderated chat and shared chat limits implemented. Moderation uses Toxic-BERT and rules. Some abusive variants may escape detection. |
| M6 | Partial. Gemini selects grounded wording. Commentary can reuse a template or fall back to rules. Fresh inference on every ball is not guaranteed. |
| M7 and bonus | Mobile UI and offline reload tested in Chrome. Voice depends on browser support. Wicket alerts require opt-in on the deployed origin. |
| G2 | A closing ball can carry a recap with three highlights. Model availability determines whether verified fallback text is used. |

### AI usage log

| Use | Tool and verification |
| --- | --- |
| Development | Codex assisted implementation, debugging, tests, documentation and Railway deployment. Checks included isolated database tests, browser tests and public WebSocket replay. |
| Artwork | ImageGen generated the stadium backdrop. |
| Commentary and summaries | Gemini 3.1 Flash-Lite selects IDs from approved options. The server inserts the real score and players. Both model and fallback responses were observed for live balls. |
| Ask the Match | The server computes valid answers from stored data before Gemini selection. Unsupported questions are refused. Tests reject fabricated model responses. |
| Chat | The deployed API uses local Toxic-BERT with English, Hindi and Hinglish rules. Automated tests cover rejection before storage or broadcast. |

For a quick full-stack local run, create the backend environment file as described below, install frontend dependencies with `npm ci --prefix frontend` from the repository root, and run `npm run build --prefix frontend`. Complete the database and chat setup below and open [the local app](http://localhost:3000/). For production, set `KRIKBUZZ_ROLE=api` on the web replicas and `KRIKBUZZ_ROLE=worker` on the separate worker. Both need the same PostgreSQL, Redis, Gemini and push configuration. The API container applies migrations on startup.

## Current scope

The Express API provides health and readiness checks, signup, login, profile lookup, logout and fan/admin access checks. The looping demo supports REST and ordered WebSocket replay. Fans can predict the next over, follow the live leaderboard and join moderated match chat. The match feed includes ball commentary, three-highlight innings recaps and a public question endpoint.

## Local setup

Use Node.js 24 or newer, npm and Docker Desktop with Compose. Start Docker Desktop. From the repository root, run

```sh
cd backend
npm ci
```

Run the following command **once on a fresh checkout** to create `.env`. It fills both password placeholders in `.env.example` with the same random value and refuses to overwrite an existing file.

```sh
node -e 'const fs = require("node:fs"); const password = require("node:crypto").randomBytes(24).toString("hex"); fs.writeFileSync(".env", fs.readFileSync(".env.example", "utf8").replaceAll("REPLACE_ME", password), {flag: "wx", mode: 0o600})'
```

Run all remaining commands from `backend/`. For on-device match generation on a supported Mac, run `npm run ai:setup` before `npm run dev`. See Part 8 for the hosted option and fallback behavior.

```sh
npm run db:up
npm run db:deploy
npm run db:status
# When REDIS_URL is configured
npm run redis:up
npm run chat:setup
npm run dev
```

Compose starts PostgreSQL 17 on `127.0.0.1:5433`, forwarding to port 5432 inside the container. The local database and user are both named `krikbuzz`. The first startup initializes the database with `POSTGRES_PASSWORD`. Keep `.env` across restarts. Editing the password in that file alone will not change an existing database password. Use separate credentials for deployment.

The API listens on port 3000 by default. To use another port, run `PORT=4000 npm run dev`. Press Ctrl+C to stop the API. Use `docker compose stop db` to stop the local database and `npm run db:up` to start it again. The named volume retains committed data across container replacements. Deleting the volume deletes the local data.

## Check the running API

In a second terminal, run

```sh
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/ready
curl -i http://localhost:3000/api/live-status
```

| Endpoint | What it checks | Expected result |
| --- | --- | --- |
| `GET /api/health` | Express can answer requests | HTTP 200 with `{"status":"ok"}` even when the database is offline |
| `GET /api/ready` | PostgreSQL is readable and the configured Redis pair can exchange a probe | HTTP 200 with `{"status":"ready"}` or HTTP 503 with `{"status":"unavailable"}` |
| `GET /api/live-status` | The shared worker is reporting and the automatic score is fresh | HTTP 200 when healthy, HTTP 503 when degraded or unavailable |

If readiness returns 503, check `docker compose ps`, `npm run db:status` and the connection settings in `backend/.env`. An empty users table is valid.

## From HTTP to a database row

1. `src/server.ts` validates the HTTP port and starts the app defined in `src/app.ts`.
2. For readiness, Express calls `getDatabase()` in `src/db.ts`. It reads `DATABASE_URL` and builds one Prisma client per API process on first use.
3. The generated client maps `user.findFirst({ select: { id: true } })` to a query that reads at most one ID. The PostgreSQL adapter reuses a pool of up to five connections per process.
4. An empty table is valid. In Redis mode readiness also requires a recent Pub/Sub round trip. No ID or database error details appear in the public response.

## Schema and migrations

PostgreSQL stores users as rows. A future prediction will reference a user by ID, allowing a leaderboard to group predictions across overs. A document store could embed predictions inside each over, but then reading one fan's history would span many documents.

| Column | Rule |
| --- | --- |
| `id` | PostgreSQL generates a UUID. The primary key identifies a user even if their email changes. |
| `email` | The unique index and PostgreSQL's `citext` extension reject case variants of an existing email. The migration account needs permission to enable this extension. |
| `name` | Required display name. Different fans may share a name. |
| `password_hash` | Required field for a password hash. Signup hashes the password with Argon2id. |
| `role` | PostgreSQL accepts `fan` or `admin` and defaults to `fan`. The signup handler ignores client-supplied roles. |
| `created_at` | PostgreSQL records the creation time. |

Inspect the actual table definition without reading account data.

```sh
docker compose exec db psql -U krikbuzz -d krikbuzz -c '\d users'
```

The model in `prisma/schema.prisma` describes the desired structure. Each file in `prisma/migrations/` records a change in SQL. Prisma tracks applied migrations in `_prisma_migrations`.

- To apply committed migrations, run `npm run db:deploy`. This is safe to repeat when nothing is pending.
- After editing the schema locally, run `npm run db:migrate -- --name describe_the_change --create-only`, review the generated SQL, then run `npm run db:migrate`. Commit both the schema and migration. Make later changes in new migrations.
- `prisma generate` builds TypeScript code from the model. It runs before development and builds and leaves the database untouched. Restart the dev server after editing the schema to regenerate the client.

## Part 3 · Authentication and authorization

After pulling these changes into an existing checkout, stop any old API process, run `npm ci`, `npm run db:up`, `npm run db:deploy` and `npm run dev` in `backend/`. Keep your existing `.env`.

| Request | Required input | Success |
| --- | --- | --- |
| `POST /api/auth/signup` | JSON with `name`, `email`, `password` | 201 with `{token, user}` |
| `POST /api/auth/login` | JSON with `email`, `password` | 200 with a fresh `{token, user}` |
| `GET /api/auth/me` | Bearer token | 200 with `{user}` |
| `POST /api/auth/logout` | Bearer token | 204, revoking that session only |
| `POST /api/matches/:id/simulate` | Bearer token and admin role | 200 with the generated delivery. The caller cannot select its outcome. |

Use `Content-Type: application/json`. Names are trimmed and limited to 1–80 characters. Emails are trimmed and lowercased. Passwords accept 8–128 characters and retain whitespace. The API returns only the user's ID, email, name and role.

### Try it locally

Open <http://localhost:3000/api/health> and use that tab's developer console for this example. It creates one local fan with a randomly generated password. The password and token stay in the function scope.

```js
await (async () => {
  const account = { email: crypto.randomUUID() + "@example.invalid", password: crypto.randomUUID() };
  const post = (path, body) => fetch("/api/auth/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const signup = await post("signup", { ...account, name: "Demo fan" });
  if (!signup.ok) throw new Error("Signup failed with HTTP " + signup.status);
  const { token } = await signup.json();
  const headers = { Authorization: "Bearer " + token };
  const me = () => fetch("/api/auth/me", { headers });
  console.log(await (await me()).json()); // fan profile
  console.log((await fetch("/api/auth/logout", { method: "POST", headers })).status); // 204
  console.log((await me()).status); // 401
  console.log((await post("login", account)).status); // 200
})();
```

### How an authenticated request works

1. Signup validates input with Zod. Argon2id hashes the password with a fresh salt, 19 MiB of memory, two iterations and one lane. Prisma creates the fan and first session in one transaction. A duplicate email returns 409.
2. Login verifies the submitted password against the stored Argon2id string. Unknown emails and incorrect passwords both return 401 with the same message. Signup and login share a per-process limit of 60 attempts per IP per minute (429 on excess). Multi-instance deployments will need shared rate-limit storage and proxy configuration.
3. Each successful signup or login returns a random 32-byte token encoded as base64url. The client sends `Authorization: Bearer <token>` on protected requests. Keep tokens private and use HTTPS outside local development.
4. The sessions table stores a SHA-256 digest of the random token, a foreign key to the user and an absolute seven-day expiration. The digest is for looking up high-entropy tokens. Passwords use the slower Argon2id algorithm.
5. The `authenticate` middleware loads the session with its current user, rejects invalid or expired sessions with 401 and passes the identity in `res.locals.auth`. The `requireAdmin` middleware returns 403 for fans. The database read costs an extra lookup per protected request but applies revocations and role changes immediately.
6. Logout deletes the current session. Deleting a user cascades to all their sessions. Expired rows are rejected on access and can be pruned separately with `DELETE FROM sessions WHERE expires_at <= now();`. No automatic cleanup job runs yet.

There is no public route to grant admin privileges. For a local walkthrough, a database operator can promote a verified test account by its ID using `UPDATE users SET role = 'admin' WHERE id = '<verified-user-uuid>';` in psql. Set the role back to `fan` afterwards. No default admin credentials are shipped.

## Part 4 · Live cricket engine

Run `npm run db:up`, `npm run db:deploy` and `npm run dev` from `backend/` after installing dependencies. With `DATABASE_URL` configured, the simulator automatically plays a delivery roughly every 2.8 seconds. The simulator counts scoring and commit time inside `deliveryIntervalMs` and uses PostgreSQL to recover a pending deadline after a restart. The 2.8-second target leaves 200 ms of headroom against the three-second limit. Use `SIMULATOR=off npm run dev` for a read-only timer configuration. Authorized manual simulation still works.

### Read the demo

```sh
curl -s http://localhost:3000/api/matches
curl -s 'http://localhost:3000/api/matches/demo/balls?since=0'
```

The first response is an array. Find the entry with `id` equal to `demo`. It contains a consistent snapshot of the latest game and its `lastSeq`. The `scorecards` array includes both sides' batting and bowling figures for each innings played so far. Before the first ball, the array is empty.

For the second request, replace 0 with the last sequence you processed. The response is `{"balls":[...]}` in ascending sequence order, strictly after that cursor. An up-to-date cursor gives an empty array. Invalid cursors return 400 and an unknown match returns 404. Omitting the cursor reads the full feed, which grows for the lifetime of the demo. Use incremental requests for normal operation.

A ball contains its match, game and innings identifiers, the participants before the delivery, outcome, team totals after it and a timestamp. A one-based `over` and `ball` describe the delivery slot. The string `overs` describes completed overs and legal balls. For example, after a wide at slot (1, 6), the score still reads 0.5 overs. Only `seq` advances on every delivery. A wicket can also end an innings with fewer than six balls in its final over.

### 4A · Relationships and storage

```text
Match (demo) → Game 1, Game 2, ...
                 └─ Innings 1 and 2
                      └─ Ball (match ID, sequence)
Team → lineup version → 11 Players ← striker, non-striker and bowler on each Ball
```

Each game stores a lineup version. The original demo players remain available to finish in-progress games and replay older deliveries. The next game uses the real XIs. An open client on the original lineup receives `nextTeams` in the centre response and switches at the game boundary. Games alternate who bats first. An innings references its game by match ID and game number. The primary key on balls supports ordered replay across innings and games. A separate index locates an innings within a game.

### 4B–4E · Generation, scoring and results

The demo simulates new games with the XIs from the [Gold Coast T20I on 6 November 2025](https://www.cricket.com.au/matches/CA%3A23420/australia-men-india-men-australia-v-india-t20is-2025-men). Open **Playing XIs** on the Live or Scorecard tab to see historical figures. The main scoreboard and Ask use only this simulated game.

**Historical data.** The counts in `backend/src/cricket/form.json` are derived from [Cricsheet](https://cricsheet.org/downloads/) under [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/). They cover 42,115 deliveries across 185 available men's T20Is involving India or Australia from 1 January 2021 through 5 November 2025, excluding super overs. Missing matches and the time window affect the sample. Averages use runs per dismissal, strike rates use runs per 100 balls faced, and economy uses runs charged per six legal balls. These are sample statistics. The fixture itself supplies the roster and bowling spells only. Australia's chase ended during over 19, so we assigned India's unused 20th to Arshdeep Singh.

To rebuild with Python 3.10 or later, download the [men's T20I JSON archive](https://cricsheet.org/downloads/t20s_male_json.zip) and run the following in `backend/`. The archive can change. Compare the embedded sample digest and review the counts before updating the checked-in file. The live server needs no download.

```sh
python3 scripts/player_data.py /path/to/t20s_male_json.zip > /tmp/krikbuzz-form.json
diff -u src/cricket/form.json /tmp/krikbuzz-form.json
```

**Generating a delivery**

- `src/cricket/form.ts` uses event frequencies in overs 1–6, 7–15 and 16–20. A batting average alone cannot say whether a player scores through singles or boundaries. To reduce small-sample noise we mix in 60 balls of batting-position data for the striker and 100 balls of phase data for the bowler. These weights are modeling choices.
- For legal outcomes, multiply the batter and bowler rates and divide by the shared phase rate once. Normalize the results, reserving the bowler's estimated probability of wides and no-balls. A no-ball uses pooled off-bat runs. Wicket types use the bowler's counts plus a pooled prior of 20 dismissals. These are estimated matchups. The model does not adjust for pitch, weather or chase pressure.
- `src/cricket/delivery.ts` retains the original generator to finish legacy games and script repeatable scoring scenarios in tests.
- `src/cricket/innings.ts` applies each outcome. The six legal balls in an over may be interspersed with wides and no-balls. Each extra costs one run. A no-ball can include runs off the bat and grants a free hit, carried across a wide. The demo supports caught, bowled, LBW and stumped dismissals. Free hits exclude these wickets. Byes, run-outs, rain rules and super overs are outside this model.
- Batters switch on odd runs off the bat and at the end of an over. This demo counts balls faced excluding wides, and balls bowled excluding both wides and no-balls. The bowling plan limits bowlers to four overs each and prevents consecutive overs. The run rate uses six times the score divided by legal deliveries, rounded to two decimals. Before the first legal ball the displayed rate is zero.
- The first innings ends at 120 legal balls or ten wickets. The chase also ends as soon as the batting side reaches the first total plus one. The last delivery leaves the game in `inningsBreak` or `finished` until the next tick. A finished game with a null `winnerId` is tied.

### 4F–4G · Timer, manual deliveries and recovery

`src/cricket/matches.ts` handles the timer and the admin endpoint in one transaction. A conditional PostgreSQL update reserves the next sequence and sets the next deadline. A competing timer waits for that row and rechecks the deadline. If any write fails, the counter rolls back with the delivery. An admin can request an extra delivery immediately with `POST /api/matches/demo/simulate` and an admin Bearer token.

Only the latest game is needed to reconstruct live stats. Replaying its stored outcomes avoids a second mutable scoreboard and recovers strike and free hits after a process restart. This trades CPU and database reads for a simpler recovery model. Every event also stores the cumulative score so historical replay can return it directly. The demo resumes on startup without inventing balls for time spent offline.

## Part 5 · WebSockets and reconnects

The REST API and raw WebSocket server share one port. A browser opens the WebSocket using an HTTP Upgrade request. Use `ws://localhost:3000/ws?matchId=demo&since=45` locally or `wss://` behind HTTPS. The connection is public and read-only. Send predictions and chat over authenticated HTTP.

### See a live ball

Open <http://localhost:3000/api/health> and run this in that tab’s console. The example starts from the current score and prints each subsequent delivery. Run `feed.close()` to stop.

```js
const matches = await (await fetch("/api/matches")).json();
const demo = matches.find(match => match.id === "demo");
const url = new URL("/ws", location.href);
url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
url.search = new URLSearchParams({ matchId: demo.id, since: demo.lastSeq });
const feed = new WebSocket(url);
feed.onmessage = event => {
  const ball = JSON.parse(event.data);
  if (ball.type === "ball") console.log(ball.seq, ball.batsman, ball.runs, ball.totalRuns, ball.totalWickets);
  if (ball.type === "leaderboard") console.table(ball.leaderboard);
  if (ball.type === "chat") console.log(ball.user.name, ball.text);
  if (ball.type === "commentary") console.log(ball.ballSeq, ball.commentary, ball.inningsSummary);
};
```

Each ball frame is one JSON object with the same fields as an entry in the REST balls array. For example, the relevant fields of one delivery could be `{"type":"ball","matchId":"demo","seq":46,"runs":4,"totalRuns":67}`. The server sends only deliveries with sequence numbers greater than the supplied cursor. The default cursor is zero, which replays the entire feed. A malformed cursor or missing match ID fails the upgrade with HTTP 400. An unknown match or attempted write closes the connection with code 1008.

### Reconnecting without missing a ball

1. Start with the scoreboard and its matching `lastSeq`. The browser helper in `frontend/src/live.mjs` takes an HTTP(S) base URL, match ID, cursor and synchronous `onBall` callback. It returns a function to stop the connection.
2. `src/live/hub.ts` joins the match before querying PostgreSQL. The hub serializes a live delivery once, after its transaction commits, and sends it only to subscribers of that match.
3. `src/live/subscription.ts` reads 128 ordered deliveries at a time. While a page is loading, live events raise a number representing the highest committed sequence observed. The subscriber reads through that number before returning to direct delivery. Fans requesting identical pages in the same event-loop turn share the query.
4. For example, after processing 45 the client disconnects. When it returns, 46–50 are stored. If 51 commits during the read, the subscriber finishes through 51, ignores duplicates and can then send 52 directly. The client advances its cursor only after applying each update. Across a page reload, get a new snapshot or restore the cursor and matching score together.
5. The helper retries transient disconnects with exponential backoff and jitter. A sequence gap triggers a reconnect from the last successful update. A policy rejection ends retries.

```js
import { followMatch } from "./live.mjs";

const stop = followMatch({
  baseUrl: "http://localhost:3000",
  matchId: "demo",
  since: demo.lastSeq,
  onBall: ball => console.log(ball),
  onState: state => console.log(state)
});
// Call stop() when the view unmounts.
```

### Connection limits and scaling

The server pings every 30 seconds and terminates connections that fail to answer by the next check. WebSocket clients normally reply to pings automatically. Replay pauses if queued data exceeds 256 KiB. Five seconds of stalled replay or an attempted write past 512 KiB triggers a 1013 close so the fan can resume later. Ordered replay depends on retaining the history in PostgreSQL.

Each API owns its WebSocket connections. The dedicated worker passes deliveries, settlement notifications and analysis to the API through Redis Pub/Sub. APIs relay approved chat to one another. The hub also checks PostgreSQL for missed deliveries, as described in Part 14B. At 100,000 fans, measure socket memory, outbound bandwidth and the time to enqueue one broadcast. Simultaneous reconnects can also exhaust the database pool. A local 50-client run cannot establish production capacity.

### Reproduce the fan-out check

Leave `npm run dev` running. In a second terminal in `backend/`, run `npm run test:live`. It opens 50 sockets to the same demo, asserts contiguous sequences for five new deliveries, checks that successive deliveries are at most 3 seconds apart and each reaches every fan in under one second, then disconnects one fan for two deliveries and checks replay into the next live ball. The demo must be running. The test uses the database's creation timestamp and the receiving machine's clock. Synchronize clocks when testing a remote server with `npm run test:live -- https://your-host.example`.

## Part 6 · Predictions and leaderboard

From `backend/`, apply the fourth migration with `npm run db:deploy` and start `npm run dev`. Use `GET /api/matches` to read the demo's `nextPrediction`. This is the one open target. It contains the game number, innings (1 or 2) and one-based over (1–20). The first delivery of an over closes it, including a wide or no-ball. During the last over the next target moves to the chase or the next game.

| Route | Access | Response |
| --- | --- | --- |
| `POST /api/matches/:id/predictions` | Bearer | 201 with `{prediction}` |
| `GET /api/matches/:id/predictions` | Bearer | Your latest 40 picks, newest first, in `{predictions}` |
| `GET /api/matches/:id/leaderboard` | Public | `{matchId, asOfSeq, leaderboard}` with all scored fans |

### Make a pick

Pass a current login token into this function from your app or a local test session. A sample body is `{"innings":1,"over":7,"bucket":"6-10"}`. Including the optional `gameNumber` from the scoreboard also protects against an old request arriving in a later game.

```js
async function predict(token, bucket) {
  const matches = await (await fetch("/api/matches")).json();
  const { nextPrediction } = matches.find(m => m.id === "demo");
  const response = await fetch("/api/matches/demo/predictions", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ ...nextPrediction, bucket })
  });
  return { status: response.status, body: await response.json() };
}
```

Malformed requests return 400, invalid sessions 401, unknown matches 404, and expired windows or duplicate picks 409. If the target changed, show the updated `nextPrediction` from the conflict response and let the fan choose again. The server derives identity from the session and selects the game itself.

### How the server handles a race

A transaction takes a shared row lock on the match. Other fans can take the same lock. The simulator has to update that row before writing a ball. If the pick goes first, it commits before the ball. If the delivery goes first, the fan reads the new sequence and cannot enter that over. A composite primary key on match, game, innings, over and user rejects a second pick even from two browser tabs. This approach trades a short wait at the over boundary for a single authoritative decision in PostgreSQL.

### Points and live rankings

| Actual over runs | Pick `0-5` | Pick `6-10` | Pick `11+` |
| --- | ---: | ---: | ---: |
| 0–5 | 10 | 3 | 0 |
| 6–10 | 3 | 10 | 3 |
| 11 or more | 0 | 3 | 10 |

All runs count, including extras. The sixth legal ball settles the over. If an innings ends earlier, its partial final over scores the actual runs made. An over that never starts is void. Pending picks have a null `settledSeq`. Voids have a settlement sequence and null points. A scored miss has zero points.

The closing ball and the scores commit together. Only unsettled rows are updated, so another attempt cannot add points twice. Rankings sum stored points across all games in the match feed. Equal totals share a rank (1, 1, 3), with a stable order by user ID. Pending and void picks are excluded.

After a scoring change the socket sends a `leaderboard` frame with the top 50, keyed by `asOfSeq`. It follows the related ball and does not advance the replay cursor. Pass `onLeaderboard: rows => console.table(rows)` to the Part 5 client to load standings on connect and reconnect and receive subsequent snapshots. The public list includes rank, user ID, name, total points, scored prediction count and exact hits. For larger feeds, measuring aggregate query cost is the next step before introducing cached totals.

## Part 7 · Fan chat

Use the same match ID for HTTP and WebSocket requests. Reading is public. Posting uses the Bearer session from login. A chat room follows the match feed across looping games.

| Request | Result |
| --- | --- |
| `GET /api/matches/demo/chat` | Latest 50 messages in chronological order and a nullable `nextBefore` |
| `GET /api/matches/demo/chat?before=123` | Up to 50 messages with IDs below 123 |
| `POST /api/matches/demo/chat` with `{"text":"What a catch!"}` | HTTP 201 with `{message}` after moderation and commit |

With the Part 5 socket open, call this function from the same origin using a current login token.

```js
async function sendChat(token, text) {
  const response = await fetch("/api/matches/demo/chat", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ text })
  });
  return { status: response.status, body: await response.json() };
}
```

### Following one message

1. The session identifies the author. The server accepts one trimmed line of up to 500 UTF-16 code units. Invalid input returns 400, missing or expired credentials 401 and an unknown match 404.
2. PostgreSQL checks the fan's last five accepted messages across all sessions and matches. A sixth inside ten seconds returns 429 with a `Retry-After` header in seconds. This early check avoids spending model time on a full quota.
3. Obvious abuse rules and the selected model screen the message outside the transaction. Blocked messages get 422. An unavailable model, invalid verdict or full moderation queue returns 503. Neither path stores or broadcasts the text.
4. A short transaction locks the fan row and checks the rolling window again. If two tabs passed the first check with one slot left, only one can use it. A separate advisory lock orders inserts per match without locking the scoreboard row for updates. This serializes writes in a busy room. Rejected attempts consume no slots, so production deployments should also limit requests before model inference.
5. After commit, the hub broadcasts `{type:"chat", id, matchId, user:{id,name}, text, createdAt}` to that match locally and forwards the approved message to other APIs via Redis. Each chat message has its own ID. The ball cursor stays unchanged. The browser helper accepts `onChat: messages => console.table(messages)`. It merges live frames with the latest 50 messages on connect and reconnect, orders by ID and removes duplicates. Fetch older pages separately. Render fan names and messages as plain text. History failures report `chat-unavailable` via `onState`.

### Choosing a moderator

**Local default.** Run `npm run chat:setup` once from `backend/` with curl installed. It downloads about 113 MiB of [quantized Toxic-BERT](https://huggingface.co/Xenova/toxic-bert) from a pinned revision, verifies SHA-256 digests and caches the files under the ignored `.models/` directory. Repeating the command verifies the cache. The first eligible post loads the classifier into memory. Chat text stays on the backend. A score of at least 0.5 on any toxicity label blocks a post. The classifier mainly understands English. Before calling any model, the API checks for profanity, slurs and threats in English, Hindi and Hinglish. It folds lookalikes and repeated letters, checks split and masked words, and allows one spelling edit on selected longer insults. Matching leaves the original message unchanged. Sarcasm, spelling variations and heated cricket criticism can be misclassified. For example, “What a stupid shot” was flagged during local testing.

**LLM option.** To use an OpenAI-compatible chat completions service, set `CHAT_MODERATOR=llm`, `CHAT_LLM_URL` (full endpoint), `CHAT_LLM_MODEL` and, if required, `CHAT_LLM_API_KEY` in `backend/.env`, then restart the API. This mode skips the local model download. The provider receives the moderation instructions and submitted text. Keep the key server-side. Remote requests require HTTPS, with HTTP allowed on loopback for local development. The model must respond with exactly `ALLOW` or `BLOCK`. Requests time out after five seconds. All modes limit active checks to twelve per process. See Part 14D for the Groq preset and hybrid on-device moderation. Score delivery has no dependency on a moderation verdict.

## Part 8 · Commentary, match questions and innings recaps

### Choose a model

Run `npm run db:deploy` before starting the updated API. Match generation and Part 7 chat moderation have separate configuration and failure policies.

| Setting in `backend/.env` | Setup and behavior |
| --- | --- |
| `MATCH_AI=apple` | Default on macOS. Run `npm run ai:setup` with Swift and the FoundationModels framework available. This compiles an ignored helper in `.models/`. It uses the on-device language model if available. |
| `MATCH_AI=groq` | Use the strict Groq preset in Part 14D. A server-side `GROQ_API_KEY` is required. |
| `MATCH_AI=hosted` | Supply `MATCH_LLM_URL` (full chat completions endpoint), `MATCH_LLM_MODEL` and optionally `MATCH_LLM_API_KEY`. Use HTTPS for remote services. HTTP is allowed on loopback. |
| `MATCH_AI=off` | Default elsewhere. Uses factual, deterministic lines and answers without model calls. |

Restart the API and worker after changing these settings. Hosted mode sends delivery facts, innings aggregates or a supported question and verified options to the configured provider. Keep credentials on the server. The simulator runs continuously even without spectators, so budget for roughly one commentary call every 2.8 seconds, an extra call at each innings end and calls for supported fan questions. The service limits generation to six concurrent requests per process and a 4.5 second timeout per call. A missing configured key or invalid endpoint stops startup. At runtime, timeout, overload or invalid output can lead to factual fallback after the retry policy described in Part 14D.

A language model predicts tokens, which can be words or parts of words. A fluent sentence alone gives no guarantee that a name or number is correct. The backend builds valid wordings from cricket facts. The Apple and Groq adapters constrain the model to the IDs of those options. The generic hosted adapter requests one verbatim choice. Every path checks the resulting text against the verified options before publication. This limits linguistic variety and prevents unsupported details such as a shot direction or an invented score.

### Follow a delivery

1. PostgreSQL stores the ball with `analysis_due` in the simulator transaction. The first WebSocket frame is still a `ball`. It includes an immediate factual `commentary` line and `commentarySource: "pending"`. Earlier deliveries recorded before the migration use a factual fallback without a bulk model backfill.
2. After commit a worker claims the row with a conditional update and a 30-second lease. Inference runs outside the transaction. Up to three balls run concurrently. A periodic scan recovers overdue jobs after a crash or burst.
3. Only the worker still holding that lease can save and publish the result. The primary key `(matchId, seq)` gives a single stored line per delivery. A crash after generation and before persistence can repeat a provider call. There is no exactly-once billing guarantee.
4. A `commentary` frame carries `matchId`, `ballSeq`, `commentary` and `commentarySource` (`model` or `fallback`). Replace the line for that ball. Only a ball frame advances the replay cursor. Replay waits to deliver each patch until its ball has been sent.
5. The closing ball also carries `inningsSummary` with the game number, innings, summary, exactly three highlights and source. The worker queries that precise innings even if the simulator has since moved on. Historical ball reads include any saved results.

Pass `onCommentary: update => console.log(update.ballSeq, update.commentary)` and `onSummary: recap => console.table(recap.highlights)` to `followMatch`. On reconnect, the client refreshes completed patches for the last 50 deliveries and the two latest recaps up to its existing cursor. This covers losing a connection between a ball and its patch. Treat repeated patches as replacements keyed by ball sequence. Older results are available through ball history.

```sh
curl -s http://localhost:3000/api/matches/demo/analysis
```

### Ask the match

```sh
curl -i http://localhost:3000/api/matches/demo/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"Who is the top scorer?"}'
```

This public endpoint returns `{"answer":"..."}`. The `X-Match-Seq` header identifies the score snapshot, and `X-Answer-Source` reports `model`, `fallback` or `refusal`. Blank or overlong questions return 400, unknown matches 404 and excess requests 429. The limit is 60 requests per minute per IP on one server.

The server takes a repeatable-read snapshot of the latest game and reconstructs the same scorecard as the match API. It closes the transaction before asking the model to phrase the answer. Supported English questions cover the score, run rate, wickets, overs, current players, target, chase requirements, last ball, named batters, boundaries, leading scorers and wicket takers. Leaders include ties across both innings of this game by default. Add “this innings” for current innings leaders. For example, try “Who is on strike?”, “How many runs are needed to win?” or “Who has taken the most wickets?”.

Typed and voice questions use the same spelling checks. Exact matches take priority. The parser can correct up to three words, each by one spelling edit or a common shortcut, then checks the full question again. Try “Wht is the curent scroe?” or “Who is the top scorrer?”. Name corrections use the current scorecard and ambiguous matches are refused. Unavailable stats, unknown phrasing, historical games, predictions and requests to ignore the scorecard get a refusal. The model has no database credentials or SQL tools. Even when it returns a fabricated answer the API can only publish one of the verified options.

### Verification

`npm test` covers model output validation, a mock hosted provider, replay and browser recovery. `npm run test:db` covers competing workers, expired leases, a delayed model, tied scorers, rollovers and an innings won on a wide. Run `npm run test:live` with the simulator and selected provider active to check the delivery latency independently of commentary latency.

Use `npm run test:ai` against the running local API with an active model. It checks a model-generated live line against REST replay, a supported score question, a refusal and any available recaps. Unlike the isolated test suites this check requires real model output. It will fail if the provider is disabled or unavailable.

## Part 9 · React match centre

From a second terminal in the repository root, install and start the web client while the API is running on port 3000.

```sh
cd frontend
npm ci
npm run dev
```

Open <http://127.0.0.1:5173/>. Vite proxies HTTP requests under `/api` and WebSocket upgrades at `/ws` to the local Express server. For a single origin without Vite, run `npm run build` in `frontend/`. Express serves the resulting `frontend/dist/` at <http://localhost:3000/>. Rebuild after changing the UI. The browser and backend use the same pure cricket rules, so keep both directories together at build time.

### How the browser stays current

1. `useMatch` fetches `GET /api/matches/demo/centre`. A single PostgreSQL snapshot returns both public rosters, the current game’s deliveries and its last committed sequence. Loading only this game bounds the initial response independently of how many times the demo has looped.
2. One `followMatch` subscription joins from that sequence. Switching tabs preserves the connection. The client applies deliveries in sequence and updates React. A reconnect requests any gap, and the first delivery of a new game replaces the old deliveries while preserving the sequence. The connection status and retry action are visible if the server is unavailable.
3. `src/score.mjs` runs the same innings engine and prediction window calculation as Express. Replaying a T20 in the browser costs a small amount of CPU per update and avoids a scorecard request per delivery. Only the server accepts picks, settles points and moderates chat.
4. Commentary updates replace pending lines, keyed by the sequence. The latest two completed innings recaps are available under Commentary. Fan chat and rankings use their own updates. The score cursor remains independent.
5. Reading the match and asking questions are public. The authenticated flows keep the opaque Bearer token in per-tab session storage and restore the account through `/api/auth/me`. Signing out revokes the server session. Scripts on this origin can access session storage, so avoid injecting untrusted scripts or HTML. User-generated text is rendered as React text. The theme is the only setting persisted to local storage.

### Browser verification

From `frontend/`, run `npm test` for the local score model. Run `npm run test:browser` with Chrome installed, backend dependencies, the migrated development database and local chat model available. It builds both projects and runs a temporary local server against an isolated game and test account. Checks cover narrow and desktop layouts, a failed initial request, socket recovery, scorecard, questions, signup, prediction settlement, rankings, chat moderation, sign-out and game rollover. The script removes its fixtures. It never submits test picks or messages to the live demo.

The stadium background at `frontend/public/stadium.jpg` was generated with the built-in imagegen tool and exported as a web JPEG. The generation prompt was

> Create a cinematic ultra-wide panoramic sports photograph for a cricket scoreboard background, aspect ratio 4:1. A grand packed Indian cricket stadium at night, viewed symmetrically from low in the stands looking across the oval. Deep midnight blue and petrol teal sky, cool white floodlight arrays blazing from the far left and right edges, soft light shafts through humid haze, detailed curving tiers of tiny cheering spectators and scattered glints of white light. A thin strip of vivid emerald outfield along the bottom. Keep the central 60% dark and calm with open sky for white score text to be added later. Frame the two floodlight clusters about 10% from each edge and one third from the top. Photorealistic, atmospheric and immersive. No graphics, lettering, logos, signage, flags or foreground figures.

## Part 10B · Local Redis and Pub/Sub verification

PostgreSQL holds the match history. Redis delivers notifications to connected subscribers. The API and worker connect independently. See Part 10C for startup commands and event flow.

From `backend/`, after installing dependencies and creating `.env`, run

```sh
npm run redis:up
docker compose exec -T redis redis-cli PING
npm run test:redis
```

Expect `PONG`. Compose binds Redis to `127.0.0.1:6380` on the host, forwarding to port 6379 inside the container. A service inside this Compose network can use `redis://redis:6379`. This unauthenticated Redis instance is for local development only. Stop it with `docker compose stop redis`.

To enable the two connections in the API, add `REDIS_URL=redis://127.0.0.1:6380` to `backend/.env` and restart the local launcher. Omit the variable for the existing single-process setup. The integration test defaults to that local address and honors `REDIS_URL` when configured. Use a development instance for tests. When Redis is configured, the API checks both PostgreSQL and Redis readiness.

Each process shares a publisher and a subscriber across its fans. Keeping subscriptions on a dedicated socket separates incoming messages from outbound commands. The client retries lost connections and disables offline command queuing. [Redis Pub/Sub](https://redis.io/docs/latest/develop/pubsub/) has at-most-once delivery. A disconnected subscriber needs PostgreSQL replay to recover missed balls.

### Try one publisher and two subscribers

In two separate terminals, run the following command from `backend/`. Wait for both subscriptions to be acknowledged.

```sh
docker compose exec redis redis-cli SUBSCRIBE krikbuzz:check:practice
```

In a third terminal, run

```sh
docker compose exec redis redis-cli PUBLISH krikbuzz:check:practice '{"seq":101,"runs":6}'
```

With just these subscribers, the publisher reports two recipients. Both subscribers should print the same payload. Exit each subscriber with Ctrl+C. This test channel is independent of the demo. The automated test uses a unique channel, checks the actual payloads, then unsubscribes one client and verifies that only the other gets the next message.

## Part 10C · Run the API and background worker separately

The **API** serves HTTP requests, WebSockets, chat moderation and Ask. Only authenticated admins can request a manual delivery. The **worker** has no HTTP port. It runs the demo clock, generates ball commentary and writes innings recaps. Each process has its own database pool, so budget for both when setting PostgreSQL connection limits.

### Running locally

From `backend/`, run `npm ci` on a fresh checkout and configure PostgreSQL as above. Set `REDIS_URL=redis://127.0.0.1:6380` in `.env`. Use one of the following launch options.

- **One command** — run `npm run dev` or, after building, `npm start`. With Redis configured, `src/main.ts` starts an API, one active worker and an idle standby for rapid worker replacement. Without a Redis URL this local shortcut runs the existing all-in-one setup.
- **Independent processes** — after the preparation below, run each command in a separate terminal. Start exactly one worker for the deployment. Additional API processes use only `start:api`. Do not combine these with the one-command launcher, which starts its own worker.

```sh
npm run db:up
npm run db:deploy
npm run redis:up
npm run build
```

| Terminal | Compiled | With file watching |
| --- | --- | --- |
| 1 · API | `npm run start:api` | `npm run dev:api` |
| 2 · Background jobs | `npm run start:worker` | `npm run dev:worker` |

Use the same database, Redis URL and optional `REDIS_PREFIX` in both processes. The default channel is `krikbuzz:worker:v1`. Use a distinct prefix per environment sharing Redis. The standalone worker requires both URLs and waits for its initial Redis subscription. With `SIMULATOR=off`, the worker still processes commentary for admin deliveries.

### What crosses the process boundary

1. PostgreSQL commits the delivery and any prediction settlement together. The producer publishes the committed ball and, when needed, a settlement notification. Each API delivers the ball to its local match room and refreshes the leaderboard after settlement.
2. The worker analyzes its own balls immediately. It also listens for balls from the API's admin route. A PostgreSQL lease protects analysis jobs. Commentary and three-highlight recaps travel back through Redis after persistence.
3. Each process ignores messages with its own origin ID. Remote messages go directly to consumers, which prevents forwarding loops. The hub still checks sequence numbers and replays missing balls. Part 10D adds a separate channel for approved chat.

A stopped standalone worker pauses automatic play. Restart it under a process supervisor in deployment. PostgreSQL retains the sequence, due time and outstanding analysis. Each hub independently recovers missed deliveries from PostgreSQL. Monitor worker liveness and score freshness at `/api/live-status`.

Run `npm run test:worker` against development PostgreSQL and Redis. The tests use isolated matches, a unique Redis prefix and the deterministic commentary fallback. They check the API with the worker stopped, manual deliveries, restart on an open socket, and the end-of-innings leaderboard and recap. Run `npm run test:live` and `npm run test:ai` against the running demo for timing and model checks.

## Part 10D · Distributing match events

`src/redis/events.ts` shares one publisher and one subscriber per process. All channels use the same optional `REDIS_PREFIX`. Each match event includes its match ID, so an API can route it to the correct WebSocket room without creating one Redis subscription per fan.

| Default channel | Producers | Subscribers | Contents |
| --- | --- | --- | --- |
| `krikbuzz:worker:v1` | Worker and admin simulation route | APIs and worker | Deliveries, prediction settlement notifications, commentary and recaps |
| `krikbuzz:chat:v1` | APIs | APIs | Approved, committed public chat messages |
| `krikbuzz:pulse:v1:demo` | All processes | All processes for the configured simulator match | Readiness probes, worker heartbeats and recovery signals |

### Follow a message from API A to API B

1. A authenticates the fan and checks the quota. After moderation, PostgreSQL locks that fan's row and checks the quota again before saving. Both processes use the same five-message window.
2. After commit, A sends the public message to its local room and publishes once. A process UUID lets A ignore its own Redis echo. The payload contains the public author ID and display name, text, message ID, match ID and creation time.
3. B checks the envelope, type, channel and public fields in `src/redis/protocol.ts`. It sends the result directly to its local room. Receiving an event never fires the publisher again. The worker does not subscribe to chat.
4. Each active room remembers 128 recent chat IDs to discard repeated frames. Concurrent API requests can publish out of order, so the hub accepts an unseen lower ID. The browser merges by ID and sorts messages. Closing the last connection releases the room cache.

Redis is a trusted internal service. Schema checks catch malformed payloads, while moderation and authorization run at the HTTP boundary. Restrict Redis publishing to trusted processes. A prefix isolates channel names and does not grant access control.

This design avoids a database lookup for each remote message. Every API receives traffic for all matches, even if a room is empty there. Pub/Sub does not retain disconnected messages. On reconnect the browser reloads the latest 50 chat messages from PostgreSQL. The bounded duplicate cache does not guarantee exactly-once delivery through outages.

Run `npm run test:distribution` in `backend/` with development Redis and PostgreSQL running. It starts two temporary API processes with an isolated channel prefix and a local mock moderation provider. It checks both posting directions, a shared rate limit, rejected messages, duplicate and out-of-order IDs, match isolation and the unchanged ball cursor. `npm test` includes the Redis protocol checks.

## Part 10E · Verify two WebSocket hubs

Run `npm run test:distribution` from `backend/` with the migrated development database and Redis running. The suite creates isolated matches, starts temporary API processes on different ports and removes its fixtures. The broadcast test connects 25 WebSockets per API before starting one simulator worker. The test worker uses deterministic commentary so the check needs no external model.

- Each socket must receive five consecutive, identical ball events, each in under one second from the stored creation timestamp. Successive deliveries must be at most three seconds apart. The check reports per-API worst latency and the overall 95th percentile for those 250 messages.
- One fan disconnects from the second API for two balls and resumes on the first with its last sequence number. Both missed deliveries must arrive in order before the following live ball. The check also compares scoring fields with both APIs' PostgreSQL history. Commentary and summaries can be finalized after the original broadcast.
- A separate short match races two predictions for one user across both APIs. Exactly one succeeds. Both sets of fans must see the closing ball before the matching leaderboard and the same three-highlight recap.

To check two already running APIs against the live `demo`, supply their distinct origins. Both must share the same database, Redis prefix and worker. Use direct API URLs to control the split. Keep the database and test machine clocks synchronized for latency measurements.

```sh
npm run test:live -- http://127.0.0.1:3001 http://127.0.0.1:3002
```

With no arguments, `npm run test:live` still checks 50 clients on port 3000. A single URL checks 50 clients at that endpoint. Local timings include the database transaction, Redis propagation and WebSocket delivery. Public network performance must be measured separately.

## Part 10F · Run both APIs and one worker locally

Multi-server mode requires the `nginx` executable on your PATH (on macOS, `brew install nginx`). Check with `nginx -v`. The single-server commands do not need Nginx.

After the initial database setup and migrations, install the frontend packages once with `npm ci --prefix ../frontend` from `backend/`. Stop any other Krikbuzz dev server, Vite session or worker using this demo. Run the following from `backend/` with Docker Desktop running.

```sh
npm run dev:multi
```

1. Compose waits for PostgreSQL on 5433 and Redis on 6380. Prisma generates the client.
2. The launcher starts two independent API processes. Each must listen on its own port, subscribe to Redis and pass an HTTP request to `/api/ready` against PostgreSQL.
3. Vite starts on [127.0.0.1:5173](http://127.0.0.1:5173). Its `/api` and `/ws` routes use the same Nginx listener as the main page.
4. Nginx starts on [127.0.0.1:3000](http://127.0.0.1:3000). The launcher verifies `/api/ready` through the proxy.
5. One worker starts the demo clock and analysis. Each committed ball reaches both API hubs through Redis. The worker has no public port.

The defaults are `PROXY_PORT=3000`, `API_A_PORT=3001`, `API_B_PORT=3002` and `WEB_PORT=5173`. Override them in `backend/.env` or run e.g. `API_A_PORT=3003 npm run dev:multi` if 3001 is busy. Multi-server mode defaults to `redis://127.0.0.1:6380` when `REDIS_URL` is unset. The launcher binds Nginx, the APIs and Vite to loopback. The original `npm run dev` still defaults to 3000.

A startup failure stops the group. After startup, the launcher replaces an exited API, web server or proxy after one second. A failed replacement for one of those services shuts down the group. An active worker exit triggers a separate standby handover described in Part 14C. Vite reloads frontend changes. Restart the command for backend changes. Ctrl+C stops the app processes and leaves the Docker services running. This supervisor runs while the terminal stays open.

To run Nginx, the compiled APIs and the worker with the database and Redis already up, run `npm run build` and then `npm run start:multi` from `backend/`. Both APIs also serve the frontend if you have built it with `npm run build --prefix ../frontend`.

### Verify the running pair

From another terminal in `backend/`, use the configured ports in the commands below. If you supplied port overrides only in the launch shell, supply them again to the live check.

```sh
curl -fsS http://127.0.0.1:3001/api/ready
curl -fsS http://127.0.0.1:3002/api/ready
npm run test:live:multi
```

The live check splits 50 connections equally between both APIs and reconnects across them. Run `npm run test:multi` for isolated startup, port conflict, Vite proxy, API restart, replay and shutdown tests. These use temporary ports, a separate match and a dedicated Redis prefix. They require both projects' dependencies, the migrated development database and Redis.

## Part 10G · Nginx load balancing

Open [127.0.0.1:3000](http://127.0.0.1:3000) after starting `npm run dev:multi` from `backend/`. The local launcher renders `backend/nginx/krikbuzz.conf.template` into a temporary directory and starts a foreground Nginx master. Its configuration, PID file and temporary files are private to that run. Leave the system Nginx service stopped if it uses the same port. The launcher stops its own Nginx process on shutdown.

### Following one fan

1. The browser loads the page from port 3000. In development Nginx forwards the page and hot reload to Vite. With `start:multi` the APIs serve the built frontend instead.
2. A request for `/api/matches/demo/centre` enters the shared API pool. [Nginx least connections](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#least_conn) favors the API with fewer active upstream connections and rotates between equally busy APIs. Long-lived sockets count toward the load. This can produce an uneven split of new requests when one API already has more fans.
3. The browser opens `/ws?matchId=demo&since=…` through the same port. Nginx forwards the [WebSocket upgrade](https://nginx.org/en/docs/http/websocket.html) and keeps that socket connected to the selected API. The proxy read timeout is 90 seconds. The hub sends a ping every 30 seconds.
4. If an API exits, its open sockets close. The browser reconnects with its last sequence number. Either API can read missed deliveries from PostgreSQL before sending new Redis events. Both also validate the same database-backed bearer sessions. This removes the need for sticky sessions.

The proxy tries up to two servers on connection errors or timeouts. A failed peer sits out for two seconds before it becomes eligible again. This is passive failure detection. A hung API can take longer to detect. The [retry configuration](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_next_upstream) leaves retries of already forwarded POST requests disabled. A client facing an uncertain write result should check stored state before resubmitting.

### Verify from another terminal

```sh
cd backend
curl -i http://127.0.0.1:3000/api/health
npm run test:live:proxy
npm run test:multi
```

The local `X-Krikbuzz-API` response header identifies A or B for both HTTP and WebSocket handshakes. The proxy check opens 50 sockets through one port, requires both APIs to participate, compares delivery data and timing, and verifies ordered replay against stored history. Run it on an otherwise quiet demo to measure the split. The isolated tests cover port conflicts, bearer authentication across APIs, a dropped socket, reconnect during an API outage, return to service and cleanup.

This setup runs on one machine. Nginx, the worker, Redis and PostgreSQL each have one instance. The authentication rate limiter remains per API and sees the local proxy address. Before public deployment, configure trusted client address forwarding and shared request limits, add TLS and test from outside the host.

## Part 11 · Offline scorecard and installation

1. Run `npm run dev:multi` from `backend/` and open [Krikbuzz Live](http://127.0.0.1:3000/) online. Allow the first visit to finish loading the app and a score. Use the download icon when your browser offers installation. Offline viewing works in a normal tab too.
2. In Chrome DevTools, switch Network to **Offline** and reload normally. The saved score shows the last ball’s local date and time. Inspect either innings, the playing XIs and commentary. Predictions, chat, account actions, rankings and Ask require a connection. The app queues no writes.
3. Wait for several balls and restore the network. The app automatically requests a fresh match centre and opens the WebSocket from the saved sequence. The client checks every replayed sequence, then displays the authoritative score at the catch-up point and resumes normal updates. Retry also works if the device has Wi-Fi but the server is unreachable.

Use the same browser profile and origin throughout. Ports 3000 and 5173 have separate storage. For a public deployment use HTTPS, as described in [MDN’s installation guide](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable). A first visit needs connectivity. If the browser clears site data, visit online again to rebuild it.

### What stays on the device

- **Cache Storage** holds a versioned list of public app files. The service worker tries the network first for the home page and falls back to a compiled copy. Vite supplies this copy in memory during development so an offline reload also works without the Vite server. New builds install a separate cache and clean up previous Krikbuzz versions on activation.
- **IndexedDB** stores one current game with the teams, public deliveries, commentary and last sequence. A single transaction prevents a lagging tab from replacing a later delivery. Replaying the saved deliveries through the shared cricket engine reconstructs runs, wickets, legal overs and player stats. A new game replaces the previous game. Missing or invalid data produces an empty state.
- The service worker bypasses API routes and authenticated requests. Session tokens remain in per-tab session storage. The scorecard store excludes account data, private picks, chat, Q&A and rankings. After an offline reload the client checks the session again when it reconnects.

Run `npm test` and `npm run test:browser` in `frontend/` with the Part 9 prerequisites. The browser check disconnects a temporary Chrome profile, reloads both innings, advances the isolated game through a rollover, verifies replay and session recovery, and tests an empty score store.

## Part 12 · Voice Ask the match

Open [Krikbuzz Live](http://127.0.0.1:3000/) online in a supported browser. Find **Ask the match**, tap the microphone and grant access if prompted. Wait for **Listening** and ask “Who is the top scorer?” or “What is the current run rate?” The field previews speech. A final transcript automatically submits one question. Tap the stop icon or press Escape to cancel. A typed draft stays intact. Use the speaker beside an answer to hear the exact response, then tap it again to stop.

### From speech to a verified answer

1. The frontend checks for `SpeechRecognition` or `webkitSpeechRecognition` in a secure context. The microphone starts only after a tap. Recognition uses Indian English (`en-IN`) to match the English question patterns. Browser support varies. For a deployed app, use HTTPS.
2. An interim transcript stays in memory. Only a nonempty final question of up to 300 characters is sent to `POST /api/matches/demo/ask`. The same server code as typed questions computes statistics, checks model wording and refuses unsupported questions. Krikbuzz receives no audio. [Browser speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) may send audio to an external speech service.
3. Recognition stops on cancellation, loss of connectivity, a hidden tab, a game change or a 20-second timeout. Late callbacks from an old session are ignored. Typing and suggested questions still work if speech input is missing or blocked. The offline scorecard keeps Ask disabled. Optional playback uses the browser’s speech synthesis feature independently of microphone support.

### Verification

From `frontend/`, run `npm run test:browser` with the Part 9 prerequisites. The voice checks supply simulated recognition and playback events in a temporary Chrome profile. They exercise the real interface and local API, including partial speech, duplicate final events, cancellation, permission errors, a supported question, a refusal, disconnects and text fallback. For device testing, repeat the spoken example with a physical microphone and check the transcript, speaker output and permission-denied experience.

## Part 13 · Wicket push notifications

Open the bell on the score banner and choose **Turn on alerts**. The browser asks for permission on that click. This preference belongs to the browser profile and works for guests. It continues through new demo games and sign-outs. On a shared device, choose **Turn off alerts** before leaving. The demo simulates a ball every 2.8 seconds, so alerts can be frequent. A notification shows the dismissed batter, bowler, score and overs. Tapping it focuses an open match tab or opens the match centre.

### Configure one deployment

After the initial setup, run the following from `backend/`. Replace the example contact with your public contact page or a `mailto:` address.

```sh
npm ci
npm run db:up
npm run db:deploy
npm run push:setup -- https://example.org/contact
npm run dev:multi
```

The setup script generates one VAPID key pair with `web-push` and writes it to the ignored `backend/.env`. Running it again keeps the existing identity. Use the same `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on all APIs and the worker, using a secret manager in deployment. The browser receives only the public key. Rotating the keys requires browsers to resubscribe. Without the settings the sender stays off and the rest of the match centre works.

Use [a secure browser context](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe) and allow outbound HTTPS to your browser's push service. Use HTTPS on a phone. On [iOS and iPadOS 16.4 or newer](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), add the site to the Home Screen and launch it there. If a previous offline version remains active, close all Krikbuzz tabs and reopen once to activate the updated service worker.

### From a wicket to an alert

1. `GET /api/matches/demo/push` returns the public key. `POST` registers a browser subscription with its endpoint, encryption keys and current match sequence. `DELETE` with the same subscription removes it. The endpoint and keys are sensitive and must stay out of logs. The API restricts destinations to supported Google, Mozilla, Apple and Windows HTTPS push hosts.
2. Only the background worker scans committed deliveries for its configured match (default `demo`). It checks once a second while idle and processes up to 12 subscriptions at a time. It sees simulator and admin deliveries even if Redis misses an event. WebSocket delivery never waits for a push request.
3. PostgreSQL enforces one row per match and endpoint. An atomic update advances each device's sequence before sending. Overlapping worker scans cannot both claim the same wicket. The service worker also tags each notification by match and sequence.
4. These are best-effort alerts. The worker ignores wickets older than one minute and gives the push service a 60-second delivery lifetime. A failed request or crash after a claim can lose that alert. It deliberately avoids replaying potentially delivered requests. Expired endpoints (HTTP 404 or 410) are removed. At large subscriber counts, move sends to a partitioned queue with independent workers and monitor delivery lag.

### Verify

Run `npm run test:db` in `backend/` and `npm run test:browser` in `frontend/` with the Part 9 prerequisites. Isolated checks cover concurrent registration and claims, signed encrypted payloads, expired endpoints, permission denial, opt-in, the installed service worker's push and click handlers, and opt-out. They simulate provider delivery and OS notification display. For a real-device check, enable alerts, close the match tab, wait for a wicket and tap the alert. Then turn alerts off and verify that subsequent wickets stay silent.

## Part 14B · Detecting and recovering a stalled feed

Use the same `SIMULATOR_MATCH_ID` (default `demo`) and `SIMULATOR` setting on every process. [Status checks](backend/src/live/status.ts) keep three decisions independent.

- Use `/api/health` to check whether Express can respond. A dependency outage should not repeatedly restart every API.
- Use `/api/ready` to check an API before routing traffic to it. In Redis mode a process subscribes first, then sends a unique probe over its own publisher and waits to receive it on the same subscriber used by the hub. Probes repeat every two seconds. A disconnect or six seconds without a valid echo fails readiness until a new echo arrives. In single-process mode without Redis, the database check alone determines readiness.
- Use `/api/live-status` for monitoring. It reports `matchId`, `lastSeq`, `ballAgeMs`, `workerAgeMs`, `worker`, `redis` and `feed` when PostgreSQL is reachable. A six-second heartbeat gap with healthy Redis means the worker is missing. Without Redis connectivity its state is unknown. The in-process worker reports `local`. Manual mode exempts the score from the age limit. Keep this endpoint out of the API startup gate because the launcher starts the worker last.

### A fan has ball 45 and Redis loses ball 46

1. PostgreSQL commits ball 46. Ordinarily Redis reaches each hub immediately. Even if that publication is lost and no ball 47 follows, the [recovery loop](backend/src/live/recovery.ts) checks all active match cursors together every 400 ms. Idle hubs skip the query.
2. Two consecutive observations of a cursor at or beyond 46 allow normal broadcasts time to arrive. A fan still on 45 receives 46 through the existing ordered replay. An in-progress replay extends its target. A late Redis copy of 46 is ignored. The tradeoff is about 2.5 small reads per second per active API. Detection typically takes 400–800 ms plus database, scheduling and network time. This is not a hard latency guarantee.
3. After a recovered gap or Redis reconnection, the hub shares one bounded `sync` snapshot per active room, ordered behind the corresponding delivery. This restores the latest 50 chat messages, available commentary from the last 50 balls, two recent recaps and top 50 ranks. The client merges these by ID and sequence. Only ball messages advance its cursor.
4. If the simulator stops producing deliveries, automatic games show **Delayed** after six seconds and retain a read-only scorecard with the last ball time. The browser uses the server time supplied with the centre and elapsed time on the device. Opening an old score or receiving chat cannot reset that timer. A fresh delivery restores the live controls. The six-second warning threshold leaves the 2.8-second simulator interval and three-second delivery requirement unchanged.

This recovery path assumes PostgreSQL remains available. It cannot create a ball while the worker is stopped. The local launcher restarts failed processes. Independently deployed workers need supervision. A Redis outage may delay secondary updates until a gap or recovery signal. Full delivery history stays in PostgreSQL.

### Repeat the drills

From `backend/`, run `npm run test:distribution` and `npm run test:worker` with the development database and Redis running. The [Redis drill](backend/test/distribution/recovery.test.js) cuts a temporary API's private link, checks readiness, recovers the last ball on two open sockets, restores secondary data and verifies a new Pub/Sub message. Expected Redis connection errors come from the isolated API. The worker test stops and restarts its own child while the same fan stays connected. From `frontend/`, run `npm run test:browser` to verify delayed status, read-only controls and automatic recovery in Chrome.

## Part 14C · Delivery timing and worker replacement

### Following the deadline

A timer scheduled for 2,800 ms becomes eligible after that delay. The event loop can still run it late. Previously, a 240 ms transaction followed by a fresh 2,800 ms wait would put the next attempt about 3,040 ms after the first.

1. [PostgreSQL reserves the sequence and the deadline](backend/src/cricket/matches.ts) in the same conditional update. The worker records a monotonic timestamp as soon as the claim succeeds. The transaction includes the ball and prediction settlement. Publication starts after commit.
2. [The simulator](backend/src/cricket/simulator.ts) subtracts elapsed work from the interval. If scoring and commit consume 240 ms after the claim, about 2,560 ms remain. Only one tick runs at a time. A temporary error retries after 50 ms, with exponential backoff capped at two seconds.
3. If a timer wakes early, including after a restart or a manual delivery, the guarded update changes nothing. The worker asks PostgreSQL how much time remains using the database clock. A fresh statement sees any competing commit. This adds one read on a missed claim and avoids fixed 300 ms polling. A late wake plays one ball and starts a fresh deadline. No deliveries are invented for downtime.

### Restarting a worker

The Redis-enabled one-command and multi-server launchers use the [worker supervisor](backend/src/supervisor.ts). One worker generates deliveries. A second Node process preloads the modules and waits for activation over its parent process connection. The standby uses memory but opens no Redis or database connections, sends no heartbeat and runs no background jobs.

- On a graceful shutdown the active worker disarms its timer and notifies the supervisor before draining outstanding commentary and push work. On a crash the process close triggers promotion. The new worker connects to Redis and uses the persisted database deadline. An old in-flight claim and a new attempt still share PostgreSQL's row lock.
- A promoted worker gets a new standby. If the spare is still loading, promotion waits for it. A full launcher shutdown disables promotion. The single-process mode without Redis and independently run `start:worker` have no built-in spare.
- The spare shares the host. Host suspension, slow dependencies, a worker that hangs without exiting or losing Redis during promotion can still delay a ball. Redis idle timeouts now retry with capped backoff and jitter, including after host sleep.

### Measuring the three-second requirement

`GET /api/live-status` reports `lastGapMs` for the latest two stored deliveries and `overdue` when the automatic score has no ball or is older than three seconds. The existing six-second stale UI threshold is separate. A delivery taking at least 200 ms logs the time spent acquiring the claim, scoring and committing, and dispatching local events. Dispatch timing excludes asynchronous Redis and network delivery.

Run these commands from `backend/` with the local stack running. The observation test is read-only. It checks consecutive sequence numbers, stored creation gaps, actual arrival gaps and per-ball latency. Use a clock-synchronized observer for latency measurements. It fails on a dropped socket, six seconds of silence, a gap above three seconds or latency at or above one second.

```sh
npm run test:multi
npm run test:live:proxy
npm run test:cadence -- 120
# 24-hour observation, optionally supply the staging origin after the duration
npm run test:cadence -- 86400
```

The launcher test uses an isolated match. It stops the active child roughly 200 ms before a due delivery, first gracefully and then abruptly, and checks promotion, sequence continuity and timing on the same socket. The cadence monitor measures one observer. Use the separate 50-client proxy check for fan-out.

## Part 14D · Production AI configuration

### Provider decision

The Apple helper uses a system framework on supported Macs. A Linux server cannot run that helper. The server supports a Groq preset with strict JSON selection and the existing generic chat completions adapter. Hosted calls require explicit opt-in. No cloud key belongs in Git, Vite configuration, a browser or a chat message.

An always-running match at 2.8 seconds per ball needs about **21.4 requests per minute**, **30,857 per day** or **925,714 per 30 days** for commentary alone. The [Groq free quota](https://console.groq.com/docs/rate-limits) listed for GPT-OSS 20B at review was 10 requests per minute and 100 per day. Check the project's actual limits before enabling hosted simulation. Budget for bursts, retries and interactive calls, and set a provider spending limit.

| Option | USD per million input / output tokens | Illustrative 30-day commentary cost |
| --- | --- | ---: |
| [Groq GPT-OSS 20B](https://console.groq.com/docs/models) | $0.17 / $0.36 | $57.21 |
| [Gemini 3.1 Flash-Lite](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite) | $0.25 / $1.50 | $111.09 |

These estimates assume 300 input and 30 billable output tokens per call. For example, Groq costs approximately 0.925714 × (300 × $0.17 + 30 × $0.36). Reasoning tokens, prompt size, failed requests and retries can change the bill. This excludes recaps, supported questions, moderation, hosting and tax. Recheck rates before deployment. The Groq preset uses [strict structured output](https://console.groq.com/docs/structured-outputs) with [low reasoning effort](https://console.groq.com/docs/reasoning). Gemini is a comparison option with an [OpenAI-compatible endpoint](https://aistudio.google.com/docs/openai), without a verified preset in this project.

### Configure the backend

For local development on a supported Mac, run `npm run ai:setup` and `npm run chat:setup` from `backend/`. Use `MATCH_AI=apple` and `CHAT_MODERATOR=hybrid` for a local LLM alongside the classifier. Without an explicit moderator, the classifier and abuse rules remain the local default. On other platforms the default match mode is `off`, which serves factual fallback and does not meet the per-ball LLM requirement.

For Groq, set these variables on the intended processes. Supply the key through a server-side secret manager or the ignored development environment file.

```dotenv
MATCH_AI=groq
CHAT_MODERATOR=groq
GROQ_API_KEY=<server-side-secret>
AI_USAGE_LOG=1
```

The match switch enables commentary, recaps and supported questions. The moderation switch separately enables sending submitted chat text. Both switches use `openai/gpt-oss-20b` on the fixed Groq HTTPS endpoint. Generic endpoints receive only their own configured credentials. No mode forwards user IDs, emails, sessions or push subscriptions as extra context. Free-text questions and messages can still contain personal information. Inform users before enabling hosted processing.

### What the model can decide

1. Commentary options use the current delivery, with role labels in place of player names. The server renders the selected template with the exact stored players. Questions use one scorecard snapshot and recaps use the closing innings. Those tasks can include player names. Unsupported questions return a refusal without a model call. In the preset, the model chooses a short ID. The server resolves it to its own exact wording. A made-up name, number or extra field fails validation. This limits stylistic variety.
2. The initial ball is immediate. A background commentary or summary job can retry once after 150–299 ms on timeout, temporary failure or invalid output. Both attempts fit inside the existing 30-second lease. Each match call has a 4.5-second timeout. Retry does not replay the delivery. The final source remains `fallback` if neither attempt yields a verified choice. A model outage can therefore still prevent full AI coverage.
3. Questions and moderation use one attempt. HTTP 429 or a 503 with `Retry-After` pauses that endpoint and model in the current process. The default cooldown is five seconds if the header cannot be used. Quota is shared at the provider, so check usage across processes. Permanent credential failures receive no immediate retry.
4. Moderation screens obvious abuse first. In hosted modes only a validated `ALLOW` can pass. A `BLOCK` returns 422, and an unavailable or invalid hosted verdict returns 503. Hybrid mode requires both the local classifier and Apple to approve. A missing verdict returns 503. The language fixtures cover a small sample of dialects and contexts.

### Verification and monitoring

From `backend/`, build after configuration changes and restart the API and worker. Run the probe before enabling continuous hosted traffic. It uses synthetic text, makes real requests to the configured providers and may incur charges.

```sh
npm run build
npm run ai:probe
npm run test:ai
npm run ai:coverage -- 100
```

- `ai:probe` checks synthetic commentary, a known scorer, refusal and English, Hindi and Hinglish moderation fixtures without creating accounts or posting to chat.
- `test:ai` checks a live model patch against replay, score Q&A, refusal and recent recaps. A single successful model call cannot establish continuous coverage.
- `ai:coverage` reads PostgreSQL for the latest 1–10,000 deliveries of the configured match. It reports model, fallback, unlabelled and pending counts, recap sources and the oldest pending age across the match. It exits unsuccessfully on empty history, fallback, unlabelled history or a pending job older than 30 seconds. A fresh pending line is still unresolved. For a closed window, pass a final sequence as well. For example, `npm run ai:coverage -- 100 67500` checks sequences 67,401–67,500 and also fails on missing or pending deliveries in that range.
- With `AI_USAGE_LOG=1`, processes log cumulative counters every 25 completed selections per provider and task. They include elapsed time, retries, failure categories and provider-reported input and output tokens. Counters reset on restart. Unmetered calls, local moderation rules, concurrency skips and refusals are outside token totals. Use provider invoices for billing. Logs omit prompts, response bodies and credentials.

The automated provider tests use simulated Groq responses and a loopback chat completions server. In staging, repeat the probe with an authorized key, verify the quota and observe complete innings before making a hosted availability claim.

## Tests and builds

Run the following from `backend/`.

```sh
npm test
npm run test:db
npm run test:moderation
```

The first suite builds and tests HTTP behavior without requiring a database. The second requires a migrated development database. It tests readiness, duplicate registration, login, session isolation, expiration and role changes. The constraint test rolls back. HTTP tests use temporary accounts and isolated one-over matches and delete them after testing. The engine suite covers weighted draws, overs and completions. Database tests exercise competing timers, failed transactions, game boundaries and ordered replay. Run database tests only on a development database. The chat integration test uses a local mock of the chat completions endpoint to exercise rejection, outages, rate limits and room isolation. The third suite runs the actual local model after `npm run chat:setup`. No hosted API key is needed for tests.

Development runs TypeScript directly with Node's file watcher. Use `npm run build` for strict type checking and compilation to `dist/`, then `npm start` to run the compiled server.

## Build plan

1. Set up the API, health check and automated tests.
2. Set up PostgreSQL and Prisma migrations.
3. Authenticate fans and enforce fan and admin permissions.
4. Simulate the looping `demo` match and persist each delivery with a sequence number.
5. Stream balls over WebSockets, replay missed deliveries and test with 50 clients.
6. Lock predictions at the first delivery of each over and update the leaderboard.
7. Add rate-limited fan chat and moderation.
8. Generate ball commentary and answer match questions using stored statistics.
9. Build and test the mobile match centre.
10. Test deployment, scaling, offline access, voice questions and wicket alerts.

## Development

Keep each change focused on one working increment. Run the relevant checks before committing and document how to reproduce them as the project grows.

### Gemini on Railway

Set `GEMINI_API_KEY` as a private service variable and `MATCH_AI=gemini` with `REDIS_URL` configured. Keep `CHAT_MODERATOR=local`. Gemini 3.1 Flash-Lite selects among verified lines. Only the selected commentary template ID is reused for the same delivery type for 24 hours. Each ball supplies fresh player names and score. This mode does not run new inference per ball. Ask and summaries use fresh choices. Redis caps attempts at 12 per rolling minute and 40 commentary, 290 summary and 140 Ask requests per rolling day. Other apps sharing the project can consume quota too. Errors or exhausted limits use factual fallback. No billing changes are required by this code.

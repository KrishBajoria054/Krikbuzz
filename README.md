# Krikbuzz Live

A mobile-first cricket match centre for following a simulated game, predicting the next over and discussing every ball with other fans.

## Current scope

The Express API provides health and readiness checks, signup, login, profile lookup, logout and fan/admin access checks. The looping demo is available through REST and a public WebSocket feed with ordered replay.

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

Run all remaining commands from `backend/`.

```sh
npm run db:up
npm run db:deploy
npm run db:status
npm run dev
```

Compose starts PostgreSQL 17 on `127.0.0.1:5433`, forwarding to port 5432 inside the container. The local database and user are both named `krikbuzz`. The first startup initializes the database with `POSTGRES_PASSWORD`. Keep `.env` across restarts. Editing the password in that file alone will not change an existing database password. Use separate credentials for deployment.

The API listens on port 3000 by default. To use another port, run `PORT=4000 npm run dev`. Press Ctrl+C to stop the API. Use `docker compose stop db` to stop the local database and `npm run db:up` to start it again. The named volume retains committed data across container replacements. Deleting the volume deletes the local data.

## Check the running API

In a second terminal, run

```sh
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/ready
```

| Endpoint | What it checks | Expected result |
| --- | --- | --- |
| `GET /api/health` | Express can answer requests | HTTP 200 with `{"status":"ok"}` even when the database is offline |
| `GET /api/ready` | The API can read the migrated users table | HTTP 200 with `{"status":"ready"}` or HTTP 503 with `{"status":"unavailable"}` |

If readiness returns 503, check `docker compose ps`, `npm run db:status` and the connection settings in `backend/.env`. An empty users table is valid.

## From HTTP to a database row

1. `src/server.ts` validates the HTTP port and starts the app defined in `src/app.ts`.
2. For readiness, Express calls `getDatabase()` in `src/db.ts`. It reads `DATABASE_URL` and builds one Prisma client per API process on first use.
3. The generated client maps `user.findFirst({ select: { id: true } })` to a query that reads at most one ID. The PostgreSQL adapter reuses a pool of up to five connections per process.
4. A successful query returns readiness even when there are no users. No ID or database error details appear in the public response.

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

Run `npm run db:up`, `npm run db:deploy` and `npm run dev` from `backend/` after installing dependencies. With `DATABASE_URL` configured, the API process automatically plays a delivery roughly every two seconds. Use `SIMULATOR=off npm run dev` for a read-only timer configuration. Authorized manual simulation still works.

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
Team → 11 Players ← striker, non-striker and bowler on each Ball
```

The third migration seeds India and Australia with fictional lineups. Games alternate who bats first. An innings references its game by match ID and game number. The primary key on balls supports ordered replay across innings and games. A separate index locates an innings within a game.

### 4B–4E · Generation, scoring and results

- `src/cricket/delivery.ts` uses illustrative weights per 100 draws. A deterministic random source lets tests cover every interval.
- `src/cricket/innings.ts` applies each outcome. The six legal balls in an over may be interspersed with wides and no-balls. Each extra costs one run. A no-ball can include runs off the bat and grants a free hit, carried across a wide. The demo models bowled wickets only. A wicket draw on a free hit becomes a dot. Byes, run-outs, rain rules and super overs are outside this model.
- Batters switch on odd runs off the bat and at the end of an over. This demo counts balls faced excluding wides, and balls bowled excluding both wides and no-balls. Five bowlers rotate in order. The run rate uses six times the score divided by legal deliveries, rounded to two decimals. Before the first legal ball the displayed rate is zero.
- The first innings ends at 120 legal balls or ten wickets. The chase also ends as soon as the batting side reaches the first total plus one. The last delivery leaves the game in `inningsBreak` or `finished` until the next tick. A finished game with a null `winnerId` is tied.

### 4F–4G · Timer, manual deliveries and recovery

`src/cricket/matches.ts` handles the timer and the admin endpoint in one transaction. A conditional PostgreSQL update reserves the next sequence and sets the next deadline. A competing timer waits for that row and rechecks the deadline. If any write fails, the counter rolls back with the delivery. An admin can request an extra delivery immediately with `POST /api/matches/demo/simulate` and an admin Bearer token.

Only the latest game is needed to reconstruct live stats. Replaying its stored outcomes avoids a second mutable scoreboard and recovers strike and free hits after a process restart. This trades CPU and database reads for a simpler recovery model. Every event also stores the cumulative score so historical replay can return it directly. The demo resumes on startup without inventing balls for time spent offline.

## Part 5 · WebSockets and reconnects

The REST API and raw WebSocket server share one port. A browser opens the WebSocket using an HTTP Upgrade request. Use `ws://localhost:3000/ws?matchId=demo&since=45` locally or `wss://` behind HTTPS. The connection is public and read-only. Send predictions and chat through their own authenticated routes when available.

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
  console.log(ball.seq, ball.batsman, ball.runs, ball.totalRuns, ball.totalWickets);
};
```

Each text frame is one JSON object with the same fields as an entry in the REST balls array. For example, the relevant fields of one delivery could be `{"type":"ball","matchId":"demo","seq":46,"runs":4,"totalRuns":67}`. The server sends only deliveries with sequence numbers greater than the supplied cursor. The default cursor is zero, which replays the entire feed. A malformed cursor or missing match ID fails the upgrade with HTTP 400. An unknown match or attempted write closes the connection with code 1008.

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

The hub currently receives commits from one Node process. Additional replicas need a shared event source such as Redis Pub/Sub and gap recovery from PostgreSQL. At 100,000 fans, measure socket memory, outbound bandwidth and the time to enqueue one broadcast. Simultaneous reconnects can also exhaust the database pool. A local 50-client run cannot establish production capacity.

### Reproduce the fan-out check

Leave `npm run dev` running. In a second terminal in `backend/`, run `npm run test:live`. It opens 50 sockets to the same demo, asserts contiguous sequences for five new deliveries, checks every timestamp difference is under one second, then disconnects one fan for two deliveries and checks replay into the next live ball. The demo must be running. The test uses the database's creation timestamp and the receiving machine's clock. Synchronize clocks when testing a remote server with `npm run test:live -- https://your-host.example`.

## Tests and builds

```sh
npm test
npm run test:db
```

The first suite builds and tests HTTP behavior without requiring a database. The second requires a migrated development database. It tests readiness, duplicate registration, login, session isolation, expiration and role changes. The constraint test rolls back. HTTP tests use temporary accounts and isolated one-over matches and delete them after testing. The engine suite covers weighted draws, overs and completions. Database tests exercise competing timers, failed transactions, game boundaries and ordered replay. Run these tests only on a development database.

Development runs TypeScript directly with Node's file watcher. Use `npm run build` for strict type checking and compilation to `dist/`, then `npm start` to run the compiled server.

## Build plan

1. Set up the API, health check and automated tests.
2. Store users and enforce fan and admin permissions.
3. Simulate the looping `demo` match and persist each delivery with a sequence number.
4. Stream balls over WebSockets, replay missed deliveries and test with 50 clients.
5. Build the live scorecard and commentary feed.
6. Lock predictions at the first delivery of each over and update the leaderboard.
7. Add rate-limited fan chat, moderation and match questions backed by stored statistics.
8. Test deployment, offline access, voice questions and wicket alerts.

## Development

Keep each change focused on one working increment. Run the relevant checks before committing and document how to reproduce them as the project grows.

# Krikbuzz Live

A mobile-first cricket match centre for following a simulated game, predicting the next over and discussing every ball with other fans.

## Current scope

The Express API has a public health check and a PostgreSQL readiness check. The first migration creates the users table. Signup, login and role enforcement are planned for the next part.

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
| `password_hash` | Required field for a password hash. The authentication layer will be responsible for hashing. |
| `role` | PostgreSQL accepts `fan` or `admin` and defaults to `fan`. The API still needs to enforce who can choose a role. |
| `created_at` | PostgreSQL records the creation time. |

Inspect the actual table definition without reading account data.

```sh
docker compose exec db psql -U krikbuzz -d krikbuzz -c '\d users'
```

The model in `prisma/schema.prisma` describes the desired structure. Each file in `prisma/migrations/` records a change in SQL. Prisma tracks applied migrations in `_prisma_migrations`.

- To apply committed migrations, run `npm run db:deploy`. This is safe to repeat when nothing is pending.
- After editing the schema locally, run `npm run db:migrate -- --name describe_the_change --create-only`, review the generated SQL, then run `npm run db:migrate`. Commit both the schema and migration. Make later changes in new migrations.
- `prisma generate` builds TypeScript code from the model. It runs before development and builds and leaves the database untouched. Restart the dev server after editing the schema to regenerate the client.

## Tests and builds

```sh
npm test
npm run test:db
```

The first suite builds and tests HTTP behavior without requiring a database. The second requires a migrated development database. It tests readiness, the default fan role, case-insensitive lookup and duplicate rejection. Test writes run in a transaction that rolls back.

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

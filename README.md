# Krikbuzz Live

A mobile-first cricket match centre for following a simulated game, predicting the next over and discussing every ball with other fans.

## Project status

Part 1 adds a public health endpoint. Match simulation, accounts and the frontend are still planned.

## Run the API locally

Use Node.js 24 or newer and npm. From the repository root, run

```sh
cd backend
npm ci
npm run dev
```

Open <http://localhost:3000/api/health> or run this in a second terminal.

```sh
curl -i http://localhost:3000/api/health
```

Expect HTTP 200 and the following JSON.

```json
{ "status": "ok" }
```

This endpoint checks that the API can answer a request. It makes no database or AI calls, so it cannot tell you whether those services are available.

Press Ctrl+C to stop the server. If port 3000 is busy, start it with `PORT=4000 npm run dev` and use port 4000 in the URL.

## How the backend works

- `backend/src/app.ts` registers the routes. Express calls the matching handler for each incoming request. The health handler sends JSON without requiring an account.
- `backend/src/server.ts` validates the port and starts listening. Keeping startup separate lets tests import the routes without starting a server on port 3000.
- `npm run dev` uses Node's built-in TypeScript support and restarts on edits. This is quick, but it skips type checking.
- `npm run build` runs the TypeScript compiler in strict mode. It writes JavaScript into `dist/` and rewrites local `.ts` imports to `.js` for Node. Run `npm start` to serve that build.
- `npm test` builds first, then runs `test/health.test.js` with Node's test runner. It sends a real HTTP request to a temporary local server and checks the status, content type and exact JSON object.

Run all npm commands inside `backend/`. Commit `package-lock.json` so that `npm ci` installs the same dependency versions on other machines.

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

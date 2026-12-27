# Krikbuzz Live production readiness audit

27 December 2026 · revision `f2de663` · local macOS host · Node 26.0.0 · PostgreSQL 17 · Redis 8 · Nginx → two API processes and one simulator worker

**Decision — keep the local demo, hold the public release.** The local 50-fan test passed with ample time to spare. The main risks are silent loss of live updates, delivery cadence during interruptions, and incomplete model coverage. The public link, sustained production traffic and real phone notifications remain unverified. This review changes no runtime settings.

## Evidence against the brief

| Requirement | Result | Evidence and limits |
| --- | --- | --- |
| M1 · Authentication and roles | Passed locally | Signup, login, shared Bearer sessions, expiry, 401/403 and admin simulation tested. The server assigns the role. Proxy limits need work before launch. |
| M2 · Score and sequence | Passed locally | Independent SQL found no sequence, cumulative run, wicket, legal-ball, delivery slot or free-hit dismissal errors through 64,416. The [engine](../backend/src/cricket/innings.ts) computes overs from legal balls and run rate as runs × 6 / legal balls, with a zero-ball guard. |
| Always-live demo | At risk | All 59 intervals in a continuous test were below 3 s. Five intervals exceeded 3 s in a separate hour of stored history. |
| M3 · Fan-out and replay | Passed locally | 25 clients per API through Nginx, 3,000 of 3,000 identical ordered deliveries, p95 8 ms, maximum 9 ms. Reconnect across APIs passed separately. Public latency remains unmeasured. |
| M4 · Predictions | Passed locally | Competing submissions across APIs produced one accepted pick. An opening wide locks the over. Tests cover settlement, leaderboard and game rollover. All three settled demo records matched independent calculation, including voids. That sample is small. |
| M5 · Chat | Passed locally with a provider caveat | Shared per-user 5 per 10 s rule, cross-API broadcast, abuse rejection with 422, and failure handling tested. Default moderation uses a classifier and rules. See the LLM requirement below. |
| M6 · Commentary and questions | Partial | All 60 deliveries had text, 53 used the model and seven retained fallback. Top scorer matched independent aggregation. An unsupported question was refused. |
| M7 · Product quality | Passed sampled checks | Chrome tests at widths from 320 to 1,440 px covered loading failures, match flow, auth, predictions, chat and questions. A manual keyboard and screen-reader pass on the deployed app remains open. |
| G1 · Redis | Passed locally | Two API processes share committed events. Redis loss can leave apparently healthy connections stale. |
| G2 · Innings recap | Passed sampled checks | In 24 hours ending at sequence 64,284, all 91 completed innings had one model-labelled recap on the closing ball with three highlights. |
| Bonus · PWA, voice and push | Partially verified | Offline reload, game rollover and ordered recovery passed in Chrome. Speech events, push provider delivery and OS display were simulated. Real phones still need testing. |

The [API routes](../backend/src/cricket/routes.ts), [authentication routes](../backend/src/auth/routes.ts), [health endpoint](../backend/src/app.ts) and [WebSocket upgrade](../backend/src/live/hub.ts) cover the requested contract. Nine database migrations were applied. The backend passed 78 tests across the main, database, Redis, worker, model, distribution and launcher suites. The frontend passed four unit tests and the browser check. Both npm dependency audits reported zero known advisories at review time. This is a dependency snapshot, with no independent security certification.

## Release blockers in order

### 1. Detect and recover a stalled live feed

**Reproduced.** A temporary API connected to the development database with an unavailable Redis endpoint. It logged Redis connection errors and never subscribed, yet [GET /api/ready](../backend/src/app.ts#L13) returned HTTP 200 and `{"status":"ready"}`. The existing demo stayed running. The endpoint checks only the user table. [The API](../backend/src/server.ts) can listen before subscription, and [the browser](../frontend/src/live.mjs#L59) marks the socket connected on open. A working socket does not establish that scores are advancing.

**How recovery works today.** The worker commits a ball and its settlement in PostgreSQL, then [publishes the event](../backend/src/redis/events.ts). Each API sends the event to its own sockets. The browser retains the last applied sequence. On reconnect it sends that cursor to either API. The [hub](../backend/src/live/hub.ts) joins the room first. [Replay](../backend/src/live/subscription.ts) reads PostgreSQL in pages of 128, tracks the newest observed sequence during replay and sends consecutive deliveries. Duplicate frames are discarded. A gap triggers another read. Commentary and leaderboard events cannot advance the ball cursor.

[Redis Pub/Sub uses at-most-once delivery](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics). A publish failure after commit or a subscriber outage can go unnoticed until another ball exposes the gap or a fan reconnects. Missing chat, leaderboard and analysis updates need separate refreshes. One worker, one database, one Redis service and one host remain shared failure points.

**Release check.** Keep `/api/health` as process liveness. Check current Redis subscription health in multi-process readiness. Track the worker heartbeat and demo age separately so a shared outage does not remove every API serving saved scores. Have each active hub periodically compare its cursor with PostgreSQL, catch up and refresh secondary views after reconnect. Show stale status in the UI. In staging interrupt Redis, pause the worker and restart one API separately. Verify stale status, automatic recovery on open sockets and exactly ordered replay, including a missed final event with no later publication.

### 2. Enforce the delivery interval independently of fan-out speed

The [simulator](../backend/src/cricket/simulator.ts) waits 2,800 ms **after** awaiting work. The [database claim](../backend/src/cricket/matches.ts#L180) sets eligibility during that work. A slow transaction or scheduling delay can consume the remaining 200 ms. [Settlement](../backend/src/predictions/scoring.ts) updates all pending picks in the delivery transaction, preserving atomic scoring but adding latency to the busiest balls.

- From sequences 63,151–64,284, p95 stored gap was 2.822 s and five of 1,134 gaps exceeded 3 s. Two exceeded 10 s. The longest was 390.247 s. The first interval uses sequence 63,150 as its starting point.
- From sequences 64,297–64,356 on an uninterrupted local run, the longest stored gap was 2.827 s. The longest client arrival gap was 2.826 s. Zero frames missed the one-second deadline measured from the stored timestamp to same-host receipt.
- Development history includes possible pauses, restarts or host sleep. Timestamps alone cannot identify the cause. The short successful run cannot establish continuous availability.

**Release check.** Keep 2.8 s and the database guard. Schedule against the next due time, record claim, commit and publish timings, and supervise the worker on an always-on host. Run a 24-hour staging test with concurrent predictions at over boundaries. Flag every interval above 3 s and every client latency at or above 1 s. Record planned outage drills separately.

### 3. Meet the AI requirement on the deployment host

[Commentary](../backend/src/ai/commentary.ts) is immediate and factual. A [background job](../backend/src/ai/worker.ts) asks a model to select a precomputed line and accepts only an exact choice. The model has no freedom to change a number. A fallback also clears the job's due time, so a temporary model failure can leave that line permanently deterministic. The audit hour had **996 model and 138 fallback lines** (12.2% fallback), with zero blank lines. The separate 60-ball test confirms fallback during continuous play. Logs did not establish the exact reasons.

[Ask the match](../backend/src/ai/ask.ts) matches supported question patterns, computes answer choices from a consistent stored scorecard and refuses unknown questions. This limits paraphrase coverage. At sequence 64,381, the model-selected answer gave Tilak Varma 53 runs, matching independent aggregation of the game at the same cursor. Validation protects against invented numbers, while correctness still depends on the score engine and intent matching.

[Provider selection](../backend/src/ai/model.ts) defaults to Apple on macOS and off elsewhere. A Linux deployment needs an explicitly configured hosted provider or a portable alternative. [Chat moderation](../backend/src/chat/moderation.ts) defaults to local toxic-BERT plus rules. That provides AI moderation, but the brief also specifies an LLM for moderation. Use and verify the LLM option for strict compliance. A provider outage currently rejects chat with 503, protecting fans at the cost of availability.

**Release check.** Test the selected provider on staging for all three tasks. Track timeouts, busy workers, invalid choices, fallback rate and oldest pending job. Retry transient commentary failures with a bound while keeping live delivery independent. Count final fallback lines separately and require a valid model line for every ball before claiming full M6. Exercise English, Hindi and Hinglish moderation, false positives, unsupported questions, tie scores and three-highlight recaps. Keep secrets outside version control.

### 4. Prepare the public edge and shared limits

[Password hashing](../backend/src/auth/credentials.ts) uses fresh salts and Argon2id at 19 MiB, two iterations and parallelism one, matching the [OWASP baseline](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id). [Sessions](../backend/src/auth/sessions.ts) use random 32-byte tokens, store only the SHA-256 digest, expire after seven days and reload the role from PostgreSQL. This allows immediate revocation at the cost of a lookup on protected requests. Public spectators do not need that lookup for each ball.

The [local proxy](../backend/nginx/krikbuzz.conf.template#L38) binds to loopback and clears forwarded client addresses. The signup/login, ask and push limiters see the proxy address and maintain separate counters on each API. Fans can exhaust each other's quota, and switching instances changes the counter. The chat limit is independent and backed by PostgreSQL.

**Release check.** Serve the built frontend over HTTPS and WSS, keep internal services private, overwrite forwarded addresses at the trusted edge and restrict [Express proxy trust](https://expressjs.com/en/guide/behind-proxies.html) to that edge. Use a [shared limiter store](https://express-rate-limit.mintlify.app/overview). Verify two independent client addresses and one client alternating between APIs. Add a tested content security policy because same-origin scripts can read the tab's session token. Verify database backup restoration, automated migrations and rollback before directing public traffic here.

## What breaks first at 100,000 fans

1. **Connection capacity.** The [Nginx template](../backend/nginx/krikbuzz.conf.template#L2) has one worker and 2,048 connections. [Nginx counts upstream sockets too](https://nginx.org/en/docs/ngx_core_module.html#worker_connections). Each proxied WebSocket occupies two connections. That gives a theoretical ceiling of 1,024 fans before HTTP traffic, other sockets or file descriptor limits. Spread connections across proxies and API hosts with room for more than 200,000 aggregate proxy connections and reconnection surges. This ceiling is calculated, not load-tested.
2. **Simultaneous joins.** The browser loads the centre, chat, analysis and leaderboard along with its WebSocket. A cold start for 100,000 fans can mean roughly 400,000 HTTP reads plus upgrades and replay. Identical same-turn replay requests share a read. Each [database pool](../backend/src/db.ts) allows five connections and a three-second statement timeout. Cache sequence-labelled public snapshots, coalesce repeated reads and measure pool wait time. Keep private predictions and sessions out of the shared cache.
3. **History growth.** A sample of 1,000 consecutive balls returned 575,082 bytes. At 2.8 s per delivery, 30 days add about 925,714 rows. At the sample size that adds roughly 532 MB of uncompressed JSON to a full replay. [HTTP history](../backend/src/cricket/matches.ts#L143) currently loads all matching rows before serializing. Preserve the required `{"balls":[...]}` response and every ball after `since`. Capture a final sequence, read bounded pages by sequence, stream JSON respecting backpressure and stop on disconnect. Keep the current-game snapshot for normal joins.
4. **Settlement and rankings.** [Prediction locking](../backend/src/predictions/routes.ts) and the [composite primary key](../backend/prisma/schema.prisma#L188) prevent two devices from submitting different picks for the same user, game, innings and over. A duplicate receives 409. Exact, adjacent and distant buckets earn 10, 3 and 0. Preserve those guarantees under bursts. The [leaderboard](../backend/src/predictions/leaderboard.ts) aggregates all settled games for the match on every request. Only socket output is capped at 50. Maintain incremental totals and cache a versioned ranking for joins. Measure over-end transaction latency before changing settlement.
5. **Network and notifications.** Live ball frames averaged 557 bytes. At 100,000 fans this means 55.7 MB per ball, about 159 Mbit/s averaged over 2.8 s and about 446 Mbit/s to send the entire burst within one second. A continuous 30 days would consume about 51.6 TB for ball payloads alone. Commentary, chat, TLS, headers and replay add traffic. The [push worker](../backend/src/push/worker.ts) claims 12 devices at a time before sending and skips wickets older than 60 s. A crash after claim can lose an alert. Measure queue age and use durable delivery jobs with per-device deduplication before large campaigns.

**Scale test plan.** Start with the required 50 clients from outside the host, then increase concurrency in stages on provisioned staging infrastructure. Include simultaneous joins, slow readers, reconnects and chat. Collect worst latency as well as percentiles, missed sequences, duplicates, connection failures, memory, event loop delay, database pool waits, Redis reconnects and transfer. Stop increasing load on a failed requirement. No 100,000-client test was run.

## Illustrative monthly budget

A small single-host evaluation deployment trades redundancy for cost. No provider was provisioned. These are USD planning figures for 30 days, with no capacity guarantee.

| Item | Assumption | Estimate |
| --- | --- | ---: |
| Demo host | [Lightsail Linux bundle](https://aws.amazon.com/lightsail/pricing/) with 4 GB RAM and 80 GB SSD. Mumbai receives half the listed 4 TB transfer allowance. Verify memory with both APIs and moderation loaded. | $24.00 |
| Commentary | [Gemini 3.1 Flash-Lite standard pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite) at $0.25 per million input tokens and $1.50 per million output tokens. Assume 925,714 calls, 300 input and 30 billed output tokens each. | $111.09 |
| Illustrative subtotal | Host and commentary only | **$135.09** |

The token counts are assumptions. Measure actual usage and confirm provider compatibility, quota and rate limits before choosing a plan. The simulator alone needs about 21.4 commentary calls per minute even with no fans. Q&A, moderation, summaries, retries, monitoring, backups, taxes and excess transfer are extra. A redundant deployment or sustained 100,000-fan audience requires a separate budget.

## Repeat the checks

Use the [development setup](../README.md) with migrated development PostgreSQL, Redis, installed models and Chrome. The integration suites create test fixtures. Use a dedicated test environment. Run the live checks with the local two-API launcher running.

```sh
cd backend
npm run db:status
npm run test:multi
node --test test/*.test.js test/db/*.test.js test/redis/*.test.js test/worker/*.test.js test/model/*.test.js
node --test test/distribution/*.test.js
npm run test:live:proxy
npm run test:ai -- http://127.0.0.1:3000
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U krikbuzz -d krikbuzz < ../docs/audit-demo.sql
npm audit
cd ../frontend
npm test
npm run test:browser
npm audit
```

The [read-only SQL](audit-demo.sql) uses one consistent snapshot. Add `-v through=64284` to the psql arguments to reproduce the fixed window on the original database. The newest live window can include pending analysis. The score and prediction checks scan history, so use a development copy or replica as it grows.

The standard proxy check delivered 250 matching frames across 50 sockets, then replayed 64,291 and 64,292 on the other API before live sequence 64,293. The longer measurement was a separate observation. To repeat it, connect 50 fans with the same current cursor, wait for all sockets to open, then record the next 60 sequences. Compare every raw ball payload and each fan's sequence, record arrival time minus `createdAt`, and check persisted commentary after the worker has caught up. Synchronize clocks for remote tests.

**Final sign-off.** Recheck the public URL with the contract suite, run the uninterrupted timing test and outage drills, then test offline reload, microphone permission, spoken answers and a real closed-tab wicket push followed by opt-out on supported phones. Record the deployment revision and evidence before marking these items complete.

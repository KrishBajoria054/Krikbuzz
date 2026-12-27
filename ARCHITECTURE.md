# Krikbuzz Live architecture

[Public match centre](https://krikbuzz-production-9e329ace.up.railway.app) · [Setup and API guide](README.md) · [Prisma schema](backend/prisma/schema.prisma)

## Production topology

Railway routes each connection to one of two identical API replicas. Both serve the built React app and hold their own WebSocket connections. A separate worker owns the demo clock. Locally, Nginx performs the routing in multi-server mode.

```mermaid
flowchart TB
  Fan["Browser / installed PWA"] <-->|HTTPS and WSS| Edge["Railway public domain"]
  Edge <--> A["Express API A + WebSocket hub"]
  Edge <--> B["Express API B + WebSocket hub"]
  A <-->|queries and writes| DB[(PostgreSQL)]
  B <-->|queries and writes| DB
  W["Worker · simulator, analysis, alerts"] -->|commit delivery and settle picks| DB
  DB -->|pending analysis and wickets| W
  W <-->|events and heartbeat| R[(Redis Pub/Sub)]
  R <--> A
  R <--> B
  W <-->|commentary and recap choices| G["Gemini Flash-Lite"]
  A <-->|Ask| G
  B <-->|Ask| G
  W -->|Web Push| P["Browser push service"]
  P -->|wicket alert| Fan
```

Each API runs chat moderation locally. Redis also stores short-lived Gemini quota counters and commentary template IDs. The browser never receives model credentials.

## Data model

The diagram uses physical table names. Each edge represents a foreign key. Multiple player roles on a delivery are grouped for readability.

```mermaid
erDiagram
  users ||--o{ sessions : owns
  users ||--o{ predictions : submits
  users ||--o{ chat_messages : writes
  teams ||--o{ players : fields
  teams ||--o{ matches : home
  teams ||--o{ matches : away
  teams o|--o{ games : wins
  teams ||--o{ innings : bats
  matches ||--o{ games : loops
  games ||--o{ innings : contains
  innings ||--o{ balls : records
  players ||--o{ balls : "striker, non-striker or bowler"
  matches ||--o{ predictions : accepts
  matches ||--o{ chat_messages : hosts
  matches ||--o{ wicket_subscriptions : tracks
```

| Table | Key and purpose |
| --- | --- |
| users | UUID primary key, unique case-insensitive email, password hash and server-assigned role. |
| sessions | Token hash primary key, user reference and expiry. Deleting a session revokes it on both APIs. |
| teams, players | Text IDs. A position is unique within a team and lineup. The game pins its lineup for historical replay. |
| matches | Stable ID such as `demo`. Stores the teams, over limit, last sequence and next delivery deadline. |
| games | Primary key `(match_id, number)`. Each repeat gets a new number, timestamps and optional winner. |
| innings | Primary key `(match_id, game_number, number)`. Records batting team, chase target and completion time. |
| balls | Primary key `(match_id, seq)`. Stores innings reference, players, outcome, cumulative totals, legal balls and analysis state. The closing ball can hold a recap. |
| predictions | Primary key `(match_id, game_number, innings, over, user_id)`. Stores bucket, actual runs, settlement sequence and points. A prediction can precede the innings it targets. |
| chat_messages | Independent increasing ID. Match and user indexes support ordered history and the rolling send limit. |
| wicket_subscriptions | Unique `(match_id, endpoint)`. Browser keys and a last-claimed sequence allow independent opt-in per device. |

## Following a ball through the system

1. The [worker](backend/src/cricket/matches.ts) attempts a conditional update on the match row. PostgreSQL checks the deadline under lock. A competing timer must wait and recheck it. An admin can explicitly advance the feed.
2. The transaction advances the cursor, writes the ball and settles eligible predictions. A rollback restores the cursor. Wides and no-balls get their own sequence without increasing legal balls. Six legal balls complete an over. Run rate is six times runs divided by legal balls, guarded at zero.
3. After commit, Redis distributes the event to both hubs. Each pushes it to its own fans. Commentary, summaries and notifications run separately. The demo targets 2.8 seconds between deliveries.
4. The browser retains the last applied sequence across game boundaries. A fan returning with `/ws?matchId=demo&since=41` can land on either replica. The hub joins the room first and reads [ordered pages](backend/src/live/subscription.ts) of up to 128 balls. If 44 arrives while 42 and 43 are being loaded, the hub catches up through 44 in sequence and ignores duplicates.
5. Redis can lose events during a disconnect. [Room recovery](backend/src/live/recovery.ts) compares active rooms against storage so even a missed final ball can be recovered. Chat, leaderboard and commentary updates never advance the delivery cursor.

## Decisions and limits

- **Concurrent picks.** The prediction transaction takes a shared match lock while checking the open window. The first delivery, including an extra, closes that window. The composite key rejects a second pick from the same account on another device. An exact bucket earns 10 points and an adjacent bucket earns 3.
- **Shared sessions.** Public viewing needs no login. Authenticated requests pay for a database lookup so logout and role changes apply across replicas.
- **Chat.** Rules and Toxic-BERT screen posts before insertion. Blocked posts return 422. A second quota check under a user lock keeps parallel sends within five accepted posts per ten seconds across APIs. Language coverage remains imperfect.
- **Grounded answers.** A consistent scorecard snapshot supplies the numbers. Gemini chooses a verified option. Unsupported questions are refused. Unavailable inference falls back to verified wording. Reusing a template ID saves quota but does not meet a strict requirement for fresh model inference on every ball.
- **Push.** Claiming a wicket before sending prevents competing workers from sending it twice. A crash between claim and delivery can lose a notification.
- **At 100,000 fans.** WebSocket writes, memory for slow clients and network traffic are likely first limits. A 1 KB frame to every fan costs roughly 100 MB per delivery before protocol overhead. Measure queue sizes and event-loop delay, add API replicas, and stagger reconnects to protect PostgreSQL from replay spikes. The production test covered 50 clients. The worker, database and Redis remain shared dependencies.

Check `/api/health` for process liveness, `/api/ready` for storage and broker readiness, and `/api/live-status` for the worker heartbeat and feed age.

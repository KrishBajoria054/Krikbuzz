# Krikbuzz Live

A mobile-first cricket match centre for following a simulated game, predicting the next over and discussing every ball with other fans.

## Project status

Repository setup is complete. The application is still in development.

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

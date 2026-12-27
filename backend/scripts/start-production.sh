#!/bin/sh
set -eu
case "${KRIKBUZZ_ROLE:-combined}" in
  worker) exec node dist/worker.js ;;
  api) entry=dist/server.js ;;
  combined) entry=dist/main.js ;;
  *) echo "Invalid KRIKBUZZ_ROLE" >&2; exit 1 ;;
esac
npm run db:deploy
exec node "$entry"

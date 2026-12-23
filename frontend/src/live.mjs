// Start with the lastSeq from the displayed scoreboard. onBall must apply its
// update synchronously. A retry resumes after the last successfully applied ball.
export function followMatch({ baseUrl, matchId, since, onBall, onLeaderboard, onState = () => {} }) {
  const url = new URL("/ws", baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  let cursor = since;
  let stopped = false;
  let delay = 250;
  let retry;
  let socket;

  // Snapshots do not consume ball sequences. Wait for the corresponding score,
  // and discard older snapshots if a reconnect fetch races a newer live update.
  let boardSeq = -1;
  let pending;
  function showBoard(board) {
    if (!onLeaderboard || stopped) return;
    if (board?.matchId === matchId && board.asOfSeq > boardSeq &&
        (!pending || board.asOfSeq > pending.asOfSeq)) pending = board;
    if (pending && pending.asOfSeq <= cursor) {
      boardSeq = pending.asOfSeq;
      onLeaderboard(pending.leaderboard.slice(0, 50));
      pending = undefined;
    }
  }

  function connect() {
    url.searchParams.set("since", String(cursor));
    socket = new WebSocket(url);
    socket.onopen = () => {
      onState("connected");
      if (onLeaderboard) {
        const path = "/api/matches/" + encodeURIComponent(matchId) + "/leaderboard";
        fetch(new URL(path, baseUrl))
          .then(response => {
            if (!response.ok) throw new Error("Leaderboard unavailable");
            return response.json();
          })
          .then(showBoard)
          .catch(() => { if (!stopped) onState("leaderboard-unavailable"); });
      }
    };
    socket.onmessage = event => {
      if (stopped || socket.readyState !== WebSocket.OPEN) return;
      try {
        const ball = JSON.parse(event.data);
        if (ball.type === "leaderboard") {
          showBoard(ball);
          return;
        }
        if (ball.type !== "ball" || ball.matchId !== matchId || ball.seq <= cursor) return;
        if (ball.seq !== cursor + 1) {
          socket.close(4000, "Missing delivery");
          return;
        }
        onBall(ball);
        cursor = ball.seq;
        if (pending) showBoard();
        delay = 250;
      } catch {
        socket.close(4001, "Delivery could not be applied");
      }
    };
    socket.onclose = event => {
      if (stopped) return;
      if (event.code === 1008) {
        onState("rejected");
        return;
      }
      // Stagger reconnects after a shared network outage.
      retry = setTimeout(connect, delay + Math.random() * delay / 2);
      delay = Math.min(delay * 2, 10_000);
      onState("reconnecting");
    };
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.close();
  };
}

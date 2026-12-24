// Start with the lastSeq from the displayed scoreboard. onBall must apply its
// update synchronously. A retry resumes after the last successfully applied ball.
export function followMatch({ baseUrl, matchId, since, onBall, onLeaderboard, onChat, onCommentary, onState = () => {} }) {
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

  // A live frame can arrive before the initial history fetch resolves.
  // Merge by message ID so the latest 50 stay ordered and free of duplicates.
  const chat = new Map();
  function showChat(messages) {
    if (!onChat || stopped) return;
    for (const message of messages) {
      if (message.matchId === matchId) chat.set(message.id, message);
    }
    const sorted = [...chat.values()].sort((a,b) => a.id - b.id);
    for (const old of sorted.slice(0, -50)) chat.delete(old.id);
    onChat(sorted.slice(-50));
  }

  function connect() {
    url.searchParams.set("since", String(cursor));
    socket = new WebSocket(url);
    socket.onopen = () => {
      onState("connected");
      if (onChat) {
        const path = "/api/matches/" + encodeURIComponent(matchId) + "/chat";
        fetch(new URL(path, baseUrl))
          .then(response => {
            if (!response.ok) throw new Error("Chat unavailable");
            return response.json();
          })
          .then(page => showChat(page.messages))
          .catch(() => { if (!stopped) onState("chat-unavailable"); });
      }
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
        if (ball.type === "commentary") {
          if (ball.matchId === matchId && ball.ballSeq <= cursor) onCommentary?.(ball);
          return;
        }
        if (ball.type === "chat") {
          showChat([ball]);
          return;
        }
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

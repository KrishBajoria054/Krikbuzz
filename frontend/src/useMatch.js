import { useEffect, useMemo, useState } from "react";
import { followMatch } from "./live.mjs";
import { applyBall, applyCommentary, scoreboard } from "./score.mjs";

export async function request(path, { body, token, signal } = {}) {
  const response = await fetch("/api" + path, {
    method: body ? "POST" : "GET",
    signal: signal ?? AbortSignal.timeout(12000),
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: "Bearer " + token }),
    },
    body: body && JSON.stringify(body),
  });
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error ?? "Couldn’t reach Krikbuzz. Please try again.");
    error.status = response.status;
    error.retryAfter = data?.retryAfter;
    throw error;
  }
  return data;
}

export const room = "/matches/demo";

export function useMatch() {
  const [state, setState] = useState(null);
  const [status, setStatus] = useState("connecting");
  const [attempt, setAttempt] = useState(0);
  const [chat, setChat] = useState(null);
  const [leaders, setLeaders] = useState(null);
  const [summaries, setSummaries] = useState([]);
  const [warning, setWarning] = useState("");

  useEffect(() => {
    let stop;
    const controller = new AbortController();
    const { signal } = controller;
    setStatus("connecting");
    setWarning("");
    request(room + "/centre", { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      .then((snapshot) => {
        if (signal.aborted) return;
        setState(snapshot);
        stop = followMatch({
          baseUrl: location.origin,
          matchId: snapshot.id,
          since: snapshot.lastSeq,
          onBall: (ball) => setState((prev) => applyBall(prev, ball)),
          onCommentary: (patch) => setState((prev) => applyCommentary(prev, patch)),
          onSummary: (recap) =>
            setSummaries((prev) =>
              [...prev.filter((s) => s.ballSeq !== recap.ballSeq), recap]
                .sort((a, b) => b.ballSeq - a.ballSeq)
                .slice(0, 2),
            ),
          onChat: setChat,
          onLeaderboard: setLeaders,
          onState: (next) => {
            if (signal.aborted) return;
            if (next.endsWith("-unavailable")) setWarning(next.split("-")[0] + " history");
            else {
              if (next === "connected") setWarning("");
              setStatus(next);
            }
          },
        });
      })
      .catch(() => {
        if (!signal.aborted) setStatus("failed");
      });
    return () => {
      controller.abort();
      stop?.();
    };
  }, [attempt]);

  const score = useMemo(() => state && scoreboard(state), [state]);
  return { score, chat, leaders, summaries, status, warning, retry: () => setAttempt((n) => n + 1) };
}

import { useEffect, useMemo, useRef, useState } from "react";
import { readScore, saveScore } from "./offline.mjs";
import { followMatch } from "./live.mjs";
import { applyBall, applyCommentary, scoreboard } from "./score.mjs";

export async function request(path, { body, token, signal, method } = {}) {
  const response = await fetch("/api" + path, {
    method: method ?? (body ? "POST" : "GET"),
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
  const latest = useRef(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [status, setStatus] = useState("connecting");
  const [storageFailed, setStorageFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chat, setChat] = useState(null);
  const [leaders, setLeaders] = useState(null);
  const [summaries, setSummaries] = useState([]);
  const [warning, setWarning] = useState("");

  useEffect(() => {
    const offline = () => setOnline(false);
    const online = () => {
      setOnline(true);
      setAttempt(n => n + 1);
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, []);

  useEffect(() => {
    let stop, retryTimer;
    const controller = new AbortController();
    const { signal } = controller;
    function display(snapshot) {
      if (signal.aborted || latest.current === snapshot) return;
      latest.current = snapshot;
      setState(snapshot);
      saveScore(snapshot).catch(() => setStorageFailed(true));
    }

    async function fallback() {
      const saved = latest.current ?? await readScore();
      if (signal.aborted) return;
      if (saved) {
        latest.current = saved;
        setState(saved);
      }
      setStatus(online ? "failed" : "offline");
      // The device can have Wi-Fi while the match server is unreachable.
      if (online) retryTimer = setTimeout(() => setAttempt(n => n + 1), 5000);
    }

    const cleanup = () => {
      controller.abort();
      clearTimeout(retryTimer);
      stop?.();
    };
    if (!online) {
      void fallback();
      return cleanup;
    }
    setStatus("connecting");
    setWarning("");
    request(room + "/centre", { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      .then((snapshot) => {
        if (signal.aborted) return;
        // On return from offline mode keep the last applied cursor. Use the
        // fresh centre as a catch-up target and authoritative roster at that point.
        const previous = latest.current;
        let catchingUp = previous?.id === snapshot.id && previous.lastSeq < snapshot.lastSeq;
        if (!catchingUp) display(snapshot);
        let connection;
        stop = followMatch({
          baseUrl: location.origin,
          matchId: snapshot.id,
          since: catchingUp ? previous.lastSeq : snapshot.lastSeq,
          liveClock: snapshot.liveClock,
          lastCreatedAt: (catchingUp ? previous : snapshot).balls.at(-1)?.createdAt,
          onBall: (ball) => {
            if (catchingUp) {
              // followMatch verifies every sequence. Avoid rewriting IndexedDB
              // for each historical frame during a long catch-up.
              if (ball.seq < snapshot.lastSeq) return;
              catchingUp = false;
              display(snapshot);
              setStatus(connection);
            } else {
              display(applyBall(latest.current, ball));
            }
          },
          onCommentary: (patch) => {
            if (!catchingUp) display(applyCommentary(latest.current, patch));
          },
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
              connection = next;
              if (next === "connected") setWarning("");
              setStatus(next === "connected" && catchingUp ? "reconnecting" : next);
            }
          },
        });
      })
      .catch(() => { if (!signal.aborted) void fallback(); });
    return cleanup;
  }, [attempt, online]);

  const score = useMemo(() => state && scoreboard(state), [state]);
  function retry() {
    setOnline(true);
    setAttempt(n => n + 1);
  }
  return { score, chat, leaders, summaries, status: online ? status : "offline", warning, storageFailed, retry };
}

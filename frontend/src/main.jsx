import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Moon, Radio, Sun, Target, Trophy, UserRound, RotateCw } from "lucide-react";
import { Install, OfflineNotice } from "./Offline.jsx";
import { MatchPanel, ScoreBanner } from "./Match";
import { Auth, Dialog, FanChat, Ask, PickHistory, Predictor, Rankings, pickKey } from "./Fans";
import { request, room, useMatch } from "./useMatch";
import "./style.css";

const accountKey = "krikbuzz-token";
function App() {
  const { score, status, warning, storageFailed, retry, chat, summaries, leaders } = useMatch();
  const [session, setSession] = useState(null);
  const [picks, setPicks] = useState([]);
  const [tab, setTab] = useState("Live");
  const [modal, show] = useState("");
  const [issue, report] = useState("");
  const [dark, setDark] = useState(() => localStorage.getItem("theme") === "dark");
  const connected = status === "connected";
  const readOnly = !connected && (score !== null || status === "offline");
  useEffect(() => {
    if (readOnly) show("");
  }, [readOnly]);
  const signIn = () => show("Sign in");
  const key = score && pickKey(score.next);
  const leaderboard = () => show("Leaderboard");
  const nextStatus = connected
    ? warning && "Couldn’t load " + warning + "."
    : status === "connecting" ? "Connecting…" : "Live scores unavailable.";

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);

  function loggedIn(data) {
    sessionStorage.setItem(accountKey, data.token);
    setSession(data);
    show("");
    report("");
  }
  function clear() {
    sessionStorage.removeItem(accountKey);
    setSession(null);
    setPicks([]);
    show("");
  }
  useEffect(() => {
    if (!connected || session) return;
    const token = sessionStorage.getItem(accountKey);
    if (!token) return;
    request("/auth/me", { token })
      .then(({ user }) => {
        if (token === sessionStorage.getItem(accountKey)) setSession({ token, user });
      })
      .catch((e) => {
        if (e.status === 401) clear();
        else report("Couldn’t restore your session. Please sign in again.");
      });
  }, [connected, session]);

  async function authed(path, body) {
    try {
      return await request(path, { token: session.token, body });
    } catch (e) {
      if (e.status === 401) {
        clear();
        signIn();
      }
      throw e;
    }
  }

  const token = session?.token;
  const [reload, refresh] = useState(0);
  // Refresh private history when a pick may have settled or a tab reconnects.
  useEffect(() => {
    if (!token || !connected) return;
    let cancelled = false;
    request(room + "/predictions", { token })
      .then((data) => {
        if (!cancelled) setPicks(data.predictions);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e.status === 401) clear();
        else report("Couldn’t load your picks. Reopen Predictions to retry.");
      });
    return () => {
      cancelled = true;
    };
  }, [token, connected, key, leaders, reload]);

  async function save(pick) {
    try {
      const { prediction } = await authed(room + "/predictions", pick);
      setPicks((old) => [prediction, ...old.filter((p) => pickKey(p) !== pickKey(prediction))].slice(0, 40));
      refresh((n) => n + 1);
    } catch (e) {
      if (e.status === 409) refresh((n) => n + 1);
      throw e;
    }
  }

  const controls = { session, signIn, connected };
  const predictor = score && <Predictor key={key} {...controls} score={score} picks={picks} save={save} />;
  return (
    <>
      <a className="skip" href="#main">
        Skip to live match
      </a>
      <header>
        <div className="wrap header-inner">
          <a href="/" className="brand" aria-label="Krikbuzz Live home">
            <img src="/mark.svg" alt="" />
            Krikbuzz<span>Live</span>
          </a>
          <nav aria-label="Main">
            <button
              className="active"
              aria-current="page"
              onClick={() => {
                setTab("Live");
                window.scrollTo(0, 0);
              }}
            >
              <Radio />
              Match centre
            </button>
            <button
              disabled={!connected}
              onClick={() => {
                show("Predictions");
                refresh((n) => n + 1);
              }}
            >
              <Target />
              Predictions
            </button>
            <button disabled={!connected} onClick={leaderboard}>
              <Trophy />
              Leaderboard
            </button>
          </nav>
          <div className="tools">
            <Install />
            <button
              className="icon"
              aria-label={dark ? "Light theme" : "Dark theme"}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <button
              className="sign"
              disabled={!connected}
              aria-label={session?.user.name ?? "Sign in"}
              onClick={() => (session ? show("My account") : signIn())}
            >
              <UserRound size={17} />
              <span>{session?.user.name ?? "Sign in"}</span>
            </button>
          </div>
        </div>
      </header>
      <main className="wrap" id="main">
        <h1 className="sr-only">India vs Australia live T20 match centre</h1>
        {readOnly ? (
          <OfflineNotice score={score} status={status} retry={retry} />
        ) : nextStatus && (
          <div className="notice" role="status">
            {nextStatus}
            {status !== "connecting" && (
              <button onClick={retry}>
                <RotateCw size={15} />
                Retry
              </button>
            )}
          </div>
        )}
        {connected && storageFailed && (
          <div className="notice" role="status">Live scores are available. This browser couldn’t save the offline scorecard.</div>
        )}
        {issue && connected && (
          <div className="notice" role="alert">
            {issue}
            <button onClick={() => report("")}>Dismiss</button>
          </div>
        )}
        {score ? (
          <>
            <ScoreBanner score={score} connected={connected} delayed={status === "stale"} />
            <div className={readOnly ? "layout read-only" : "layout"}>
              <MatchPanel
                {...{ score, setTab, summaries, readOnly }}
                tab={readOnly && (tab === "Live" || tab === "Fan chat") ? "Scorecard" : tab}
                chatPanel={
                  <FanChat {...controls} messages={chat} send={(text) => authed(room + "/chat", { text })} />
                }
              />
              {!readOnly && (
                <aside>
                  {predictor}
                  <Ask key={score.gameNumber} />
                  <Rankings preview open={leaderboard} rows={leaders} user={session?.user} />
                </aside>
              )}
            </div>
          </>
        ) : (
          status === "connecting" && <div className="skeleton" />
        )}
      </main>
      {modal && connected && (
        <Dialog title={modal} close={() => show("")}>
          {(modal === "Sign in" || modal === "Create account") && (
            <Auth
              signup={modal === "Create account"}
              toggle={() => show(modal === "Sign in" ? "Create account" : "Sign in")}
              onSuccess={loggedIn}
            />
          )}
          {modal === "My account" && session && (
            <>
              <p className="email">{session.user.email}</p>
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await authed("/auth/logout", {});
                    clear();
                  } catch (e) {
                    if (e.status !== 401) {
                      show("");
                      report("Couldn’t sign out. Try again when connected.");
                    }
                  }
                }}
              >
                Sign out
              </button>
            </>
          )}
          {modal === "Leaderboard" && <Rankings rows={leaders} user={session?.user} />}
          {modal === "Predictions" && (
            <>
              {predictor}
              <PickHistory {...controls} picks={picks} />
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
    .catch(error => console.warn("Offline app installation failed", error));
}

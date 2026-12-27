import { useEffect, useRef, useState, useId } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  CircleHelp,
  LockKeyhole,
  MessagesSquare,
  Mic,
  Square,
  Volume2,
  Send,
  Sparkles,
  Target,
  Trophy,
  X,
} from "lucide-react";
import { buckets } from "../../backend/src/predictions/window.ts";
import { request, room } from "./useMatch";
import { useVoice } from "./useVoice";

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-inner">
        <div className="section-row">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Auth({ signup, toggle, onSuccess }) {
  const [error, fail] = useState("");
  const [sending, busy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    busy(true);
    fail("");
    try {
      const data = await request(signup ? "/auth/signup" : "/auth/login", { body });
      onSuccess(data);
    } catch (e) {
      fail(e.message);
    } finally {
      busy(false);
    }
  }
  return (
    <form className="auth" onSubmit={submit}>
      {signup && (
        <label>
          Name
          <input autoComplete="name" name="name" required maxLength={80} />
        </label>
      )}
      <label>
        Email
        <input type="email" autoComplete="email" name="email" required />
      </label>
      <label>
        Password
        <input
          type="password"
          name="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete={signup ? "new-password" : "current-password"}
          placeholder="At least 8 characters"
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={sending}>
        {sending ? "Please wait…" : signup ? "Create account" : "Sign in"}
      </button>
      <button
        type="button"
        className="text-btn"
        disabled={sending}
        onClick={() => {
          fail("");
          toggle();
        }}
      >
        {signup ? "Already a fan? Sign in" : "New here? Create an account"}
      </button>
    </form>
  );
}

function CricketBall() {
  const id = useId();
  return (
    <svg viewBox="0 0 156 106" className="red-ball" aria-hidden="true">
      <defs>
        <radialGradient id={id + "leather"} cx=".3" cy=".22" r=".83">
          <stop stopColor="#ff9e8c" />
          <stop offset=".27" stopColor="#ef4636" />
          <stop offset=".68" stopColor="#cd2023" />
          <stop offset=".92" stopColor="#890d1d" />
          <stop offset="1" stopColor="#a32123" />
        </radialGradient>
        <linearGradient id={id + "flare"}>
          <stop stopColor="#00aa73" stopOpacity="0" />
          <stop offset="1" stopColor="#00aa73" stopOpacity=".26" />
        </linearGradient>
      </defs>
      <g transform="rotate(-23 100 50)" fill={"url(#" + id + "flare)"}>
        <path d="M20 20h110l-13 12H26zM-6 38h115l-7 19H0zm29 26h81L94 77H12z" />
        <path d="M3 33h65v2H3zm26 26h50v2H29zm-7 21h72v2H22z" />
      </g>
      <g transform="rotate(-33 107 48)">
        <circle cx="107" cy="48" r="33" fill={"url(#" + id + "leather)"} />
        <path d="M77 34Q107 73 137 34" stroke="#820a0d" fill="none" strokeWidth="3" />
        <path d="M77 33Q107 72 137 33" stroke="#f9caa2" fill="none" strokeWidth="1.5" />
        <path
          d="M79 30Q107 67 135 30M76 38Q107 78 138 38M75 42Q107 83 139 42"
          stroke="#ffe2be"
          fill="none"
          strokeWidth="1.3"
          strokeDasharray="3 2"
        />
      </g>
    </svg>
  );
}

export const pickKey = (p) => [p.gameNumber, p.innings, p.over].join("-");

export function Predictor({ score, session, signIn, picks, save, connected }) {
  const { next, current, gameNumber } = score;
  const [choice, select] = useState("");
  const [error, fail] = useState("");
  const [sending, busy] = useState(false);
  const [rules, toggle] = useState(false);
  const picked = picks.find((p) => pickKey(p) === pickKey(next));
  const context =
    next.gameNumber > gameNumber
      ? " of the next match"
      : next.innings !== current.innings
        ? " of the chase"
        : "";
  async function lock() {
    if (!choice) return fail("Choose a runs range first.");
    if (!session) return signIn();
    busy(true);
    try {
      await save({ ...next, bucket: choice });
    } catch (e) {
      fail(e.message);
    } finally {
      busy(false);
    }
  }
  return (
    <section className="panel side-card predict">
      <CricketBall />
      <h2>
        <Target size={21} />
        Predict the over
      </h2>
      <p>
        How many runs in over <b>{next.over}</b>
        {context}?
      </p>
      <div className="choices" role="group" aria-label="Predicted runs">
        {buckets.map((bucket) => (
          <button
            key={bucket}
            disabled={!!picked || sending || !connected}
            aria-pressed={(picked?.bucket ?? choice) === bucket}
            onClick={() => {
              select(bucket);
              fail("");
            }}
          >
            {bucket.replace("-", "–")}
          </button>
        ))}
      </div>
      <button className="primary" disabled={!!picked || sending || !connected} onClick={lock}>
        {picked ? (
          <>
            <Check size={18} />
            Prediction locked
          </>
        ) : (
          <>
            <LockKeyhole size={16} />
            {sending ? "Saving…" : "Lock prediction"}
          </>
        )}
      </button>
      {error && !picked && <p role="alert">{error}</p>}
      <button className="rules" aria-expanded={rules} onClick={() => toggle(!rules)}>
        <CircleHelp size={14} />
        How scoring works
      </button>
      {rules && (
        <small>
          Earn 10 points for the right range, 3 for a neighbouring range and 0 otherwise. Picks are final and
          close on the first delivery, including extras.
        </small>
      )}
    </section>
  );
}

export function PickHistory({ picks, session, signIn }) {
  if (!session)
    return (
      <button className="text-btn" onClick={signIn}>
        Sign in to see your prediction history
      </button>
    );
  return (
    <div className="history">
      <h3>Your recent picks</h3>
      {!picks.length && <p className="empty">No predictions yet. Pick a range before the over starts.</p>}
      {picks.map((p) => (
        <div key={pickKey(p)} className="rank">
          <span>
            Match {p.gameNumber} · Inn. {p.innings} · Over {p.over}
          </span>
          <b>{p.bucket}</b>
          <strong>{!p.settledSeq ? "Pending" : p.points == null ? "Void" : "+" + p.points + " pts"}</strong>
        </div>
      ))}
    </div>
  );
}

export function Rankings({ rows, preview, open, user }) {
  return (
    <section className={preview ? "panel side-card" : ""}>
      {preview && (
        <div className="section-row">
          <h2>
            <Trophy size={20} />
            Leaderboard
          </h2>
          <button className="text-btn" onClick={open}>
            Top 50 <ArrowUpRight size={15} />
          </button>
        </div>
      )}
      {rows === null ? (
        <p role="status" className="empty">
          Loading rankings…
        </p>
      ) : !rows.length ? (
        <p className="empty">The first scored prediction earns a spot here.</p>
      ) : (
        rows.slice(0, preview ? 3 : 50).map((row) => (
          <div key={row.userId} className="rank">
            <b className={"place pos" + row.rank}>{row.rank}</b>
            <span>
              {row.name}
              {row.userId === user?.id && " (you)"}
              {!preview && (
                <small>
                  {row.correct} exact · {row.predictions} scored
                </small>
              )}
            </span>
            <strong>{row.points} pts</strong>
          </div>
        ))
      )}
    </section>
  );
}

export function Ask() {
  const [question, type] = useState("");
  const [result, show] = useState(null);
  const [loading, busy] = useState(false);
  const voice = useVoice(text => ask(text, true));
  const listening = voice.mode === "starting" || voice.mode === "listening";
  const speaking = voice.mode === "speaking";
  const micLabel = listening ? "Cancel voice input" : "Ask by voice";
  const hint = useId();

  async function ask(text, spoken = false) {
    const q = text.trim();
    if (!q || loading) return;
    if (!spoken) voice.cancel();
    busy(true);
    show({ q });
    try {
      const { answer } = await request(room + "/ask", { body: { question: q } });
      show({ q, answer });
      if (!spoken) type("");
    } catch (e) {
      if (spoken && !question) type(q);
      show({ q, error: e.message });
    } finally {
      busy(false);
    }
  }
  return (
    <section className="panel side-card ask">
      <h2>
        <Sparkles size={21} />
        Ask the match
      </h2>
      {result && (
        <div className="answer" role="status">
          <div className="answer-heading">
            <b>{result.q}</b>
            {voice.canSpeak && result.answer && (
              <button
                className="icon"
                aria-label={speaking ? "Stop playback" : "Read answer aloud"}
                title={speaking ? "Stop playback" : "Read answer aloud"}
                disabled={listening}
                onClick={() => voice.read(result.answer)}
              >
                {speaking ? <Square size={16} fill="currentColor" /> : <Volume2 size={19} />}
              </button>
            )}
          </div>
          <p>{loading ? "Checking the scorecard…" : result.answer || result.error}</p>
        </div>
      )}
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!listening) ask(question);
        }}
      >
        <input
          aria-label="Ask the match"
          placeholder={listening ? "Speak now…" : "Ask the match…"}
          maxLength={300}
          value={listening ? voice.preview : question}
          disabled={loading || listening}
          onChange={(e) => {
            if (voice.message) voice.cancel();
            type(e.target.value);
          }}
        />
        {voice.canListen && (
          <button
            type="button"
            className="voice-mic"
            aria-label={micLabel}
            aria-describedby={hint}
            aria-pressed={listening}
            title={micLabel}
            disabled={loading}
            onClick={voice.listen}
          >
            {listening ? <Square size={15} fill="currentColor" /> : <Mic size={19} />}
          </button>
        )}
        <button aria-label="Ask question" disabled={loading || listening || !question.trim()}>
          <ArrowUp size={19} />
        </button>
      </form>
      <div className="voice-hint" id={hint} role="status">
        {voice.mode === "starting" ? "Waiting for microphone access…"
          : listening ? "Listening… Tap stop or press Esc to cancel."
          : voice.message || (voice.canListen && "Tap the mic to ask in English. Your browser may process audio online.")}
      </div>
      <div className="prompts">
        {["Top scorer?", "Run rate?", "Most sixes?"].map((q) => (
          <button
            key={q}
            disabled={loading || listening}
            onClick={() => ask(q === "Most sixes?" ? "Who has hit the most sixes?" : q)}
          >
            {q}
          </button>
        ))}
      </div>
    </section>
  );
}

export function FanChat({ messages, session, signIn, send, connected }) {
  const [text, type] = useState("");
  const [error, fail] = useState("");
  const [loading, busy] = useState(false);
  const log = useRef(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);
  async function post(e) {
    e.preventDefault();
    if (!text.trim() || loading) return;
    busy(true);
    fail("");
    try {
      follow.current = true;
      await send(text);
      type("");
    } catch (e) {
      fail(e.retryAfter ? "Try again in " + e.retryAfter + " seconds." : e.message);
    } finally {
      busy(false);
    }
  }
  return (
    <div className="chat">
      <div
        role="log"
        aria-label="Fan chat"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
        }}
      >
        {!messages ? (
          <p className="empty">Loading fan chat…</p>
        ) : messages.length === 0 ? (
          <p className="empty">
            <MessagesSquare />
            No messages yet. Start the conversation.
          </p>
        ) : (
          messages.map((m) => (
            <article key={m.id}>
              <b>
                {m.user.name}
                {m.user.id === session?.user.id && " (you)"}
              </b>
              <time>
                {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </time>
              <p>{m.text}</p>
            </article>
          ))
        )}
      </div>
      {session ? (
        <form className="inline" onSubmit={post}>
          <input
            value={text}
            maxLength={500}
            placeholder="Send a message…"
            aria-label="Message"
            readOnly={loading}
            onChange={(e) => type(e.target.value)}
          />
          <button aria-label="Send message" disabled={!connected || !text.trim() || loading}>
            <Send size={16} />
          </button>
        </form>
      ) : (
        <button className="primary" onClick={signIn}>
          Sign in to chat
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

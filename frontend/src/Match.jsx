import { useState } from "react";
import {
  Sparkles,
  Share2,
  Check,
  ChevronDown,
  MessagesSquare,
  Radio,
  Users,
  Table2,
  AlignLeft,
  SlidersHorizontal,
  ArrowDown,
} from "lucide-react";
import india from "flag-icons/flags/1x1/in.svg";
import australia from "flag-icons/flags/1x1/au.svg";
import { Dialog } from "./Fans";
import { WicketAlerts } from "./WicketAlerts";
import { label } from "./score.mjs";

function Bat() {
  return (
    <svg className="bat" viewBox="0 0 24 24" fill="currentColor" aria-label="Batting" role="img">
      <path d="m2 17 10-10 5 5L7 22Q6 23 5 22l-3-3q-1-1 0-2ZM14 7l5-6 3 3-6 5z" />
      <circle cx="18.5" cy="19" r="2.5" />
    </svg>
  );
}

function Team({ team, card, active }) {
  return (
    <div className={"team " + (active ? "batting" : "")}>
      <img className="flag" src={team.id === "IND" ? india : australia} alt="" />
      <div>
        <div className="team-name">
          {team.name} {active && <Bat />}
        </div>
        {card ? (
          <div className="runs">
            {card.runs}/{card.wickets} <span>({card.overs})</span>
          </div>
        ) : (
          <div className="waiting">Yet to bat</div>
        )}
      </div>
    </div>
  );
}

function Outcome({ ball }) {
  const value = label(ball);
  return (
    <span className={"outcome result-" + value} title={ball.commentary}>
      {value}
    </span>
  );
}

function situation({ current: c, sides }) {
  if (c.complete && c.innings === 2) {
    if (!c.winner) return "Match tied";
    const winner = sides.find((s) => s.id === c.winner);
    const chase = c.winner === c.team.id;
    const margin = chase ? 10 - c.wickets : c.target - 1 - c.runs;
    return winner.name + " won by " + margin + (chase ? " wicket" : " run") + (margin === 1 ? "" : "s");
  }
  if (c.complete) return sides[1].name + " need " + (c.runs + 1) + " runs to win";
  if (c.target)
    return (
      c.team.name +
      " need " +
      c.runsRequired +
      " run" +
      (c.runsRequired === 1 ? "" : "s") +
      " from " +
      c.ballsLeft +
      " ball" +
      (c.ballsLeft === 1 ? "" : "s")
    );
  return c.team.name + " are batting first";
}

export function ScoreBanner({ score, connected, delayed }) {
  const { current, over, sides, cards } = score;
  const [shared, setShared] = useState("");
  const count = over.reduce((n, b) => n + b.runs, 0);
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: document.title, url: location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        setShared("Link copied");
      }
    } catch (error) {
      if (error.name !== "AbortError") setShared("Couldn’t share");
    }
    setTimeout(() => setShared(""), 2500);
  }
  return (
    <section className="score-banner" aria-label={connected ? "Live score" : "Last known score"}>
      <div className="stadium">
        <div className="meta">
          <span className={"live-tag " + (!connected ? "offline" : "")}>
            <i />
            {connected ? "Live" : delayed ? "Delayed" : "Offline"}
          </span>
          T20I <span className="divider-dot" /> <span className="venue">Gold Coast</span>
          <span className="divider-dot venue" /> Simulation
        </div>
        <WicketAlerts connected={connected} last={score.last} />
        <button onClick={share} className="share" aria-label="Share match" title="Share match">
          {shared ? (
            <>
              <Check size={16} />
              {shared}
            </>
          ) : (
            <Share2 size={17} />
          )}
        </button>
        <div className="teams">
          <Team team={sides[0]} card={cards[0]} active={current.innings === 1 && !current.complete} />
          <span className="versus">VS</span>
          <Team team={sides[1]} card={cards[1]} active={current.innings === 2 && !current.complete} />
        </div>
        <div className="match-info">
          {situation(score)}
          {current.freeHit && <strong> · Free hit</strong>}
        </div>
        <span className="sr-only" role="status">
          {current.team.name} {current.runs} for {current.wickets} in {current.overs} overs
        </span>
      </div>
      <div className="score-footer">
        <div className="this-over">
          <span>This over</span>
          <div className="dots">
            {over.map((b) => (
              <Outcome key={b.seq} ball={b} />
            ))}
            {Array.from({ length: 6 - over.filter((b) => b.isLegal).length }, (_, i) => (
              <i key={"future" + i} />
            ))}
          </div>
          <b>
            {count} {count === 1 ? "run" : "runs"}
          </b>
        </div>
        <div className="rates">
          <span title="Current run rate">
            CRR <b>{current.runRate.toFixed(2)}</b>
          </span>
          {current.requiredRate !== null && (
            <span title="Required run rate">
              RRR <b>{current.requiredRate.toFixed(2)}</b>
            </span>
          )}
          {current.target && (
            <span>
              Target <b>{current.target}</b>
            </span>
          )}
          {!current.target && (
            <span>
              Overs{" "}
              <b>
                {current.overs} / {score.oversLimit}
              </b>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function Jersey({ team }) {
  return (
    <svg className={"jersey " + team.id} viewBox="0 0 36 36" aria-hidden="true">
      <path fill="currentColor" d="m12 3 2-1q4 4 8 0l2 1 9 5 2 8-7 3v14H8V19l-7-3 2-8Z" />
      <path fill="var(--trim)" d="M12 3 4 10l-1 4 10-8 5 5 5-5 10 8-1-4-8-7-6 5Z" />
      <path fill="white" opacity=".26" d="M9 15h2v16H9zM8 32h20v1H8zM13 2q5 4 10 0l-5 6Z" />
      <path fill="#00122b" opacity=".18" d="m8 19-3-1 3-6zm20 0 3-1-3-6zm-2 13h2V19l-2-5z" />
    </svg>
  );
}

function bowlingRows(card) {
  const maidens = new Map();
  const overs = new Map();
  for (const b of card.deliveries) {
    const tally = overs.get(b.over) ?? { runs: 0, balls: 0 };
    tally.runs += b.runs;
    if (b.isLegal) tally.balls++;
    if (tally.balls === 6 && tally.runs === 0) maidens.set(b.bowlerId, (maidens.get(b.bowlerId) ?? 0) + 1);
    overs.set(b.over, tally);
  }
  return card.bowling.map((p) => ({ ...p, maidens: maidens.get(p.id) ?? 0 }));
}

function PlayerName({ player }) {
  return (
    <>
      {player.name}
      {player.role && (
        <span className="role" title={player.role === "C" ? "Captain" : "Wicketkeeper"}>
          {" "}({player.role.toLowerCase()})
        </span>
      )}
    </>
  );
}

function PlayingXIs({ sides, close }) {
  const [selected, select] = useState(sides[0].id);
  const team = sides.find((side) => side.id === selected);
  const rate = (value) => value == null ? "–" : value.toFixed(2);
  return (
    <Dialog title="Playing XIs" close={close}>
      <div className="player-form">
        <p>Men’s T20Is · 1 Jan 2021 – 5 Nov 2025</p>
        <div className="innings-select">
          {sides.map((side) => (
            <button key={side.id} aria-pressed={side === team} onClick={() => select(side.id)}>
              <img src={side.id === "IND" ? india : australia} alt="" />
              {side.name}
            </button>
          ))}
        </div>
        <table aria-label={team.name + " historical T20I performance"}>
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col" title="Batting average">Avg</th>
              <th scope="col" title="Batting strike rate">SR</th>
              <th scope="col" title="Bowling wickets">Wkts</th>
              <th scope="col" title="Runs conceded per over">Econ</th>
            </tr>
          </thead>
          <tbody>
            {team.players.map((p) => (
              <tr key={p.id}>
                <th scope="row">
                  <PlayerName player={p} />
                  <small>{p.form.games} matches · {p.form.runs} {p.form.runs === 1 ? "run" : "runs"}</small>
                </th>
                <td>{rate(p.form.average)}</td>
                <td>{rate(p.form.strikeRate)}</td>
                <td>{p.form.economy === null ? "–" : p.form.wickets}</td>
                <td>{rate(p.form.economy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          This simulation uses batting and bowling patterns from available matches in this period.
          {" "}Data from <a href="https://cricsheet.org/" target="_blank" rel="noreferrer">Cricsheet</a>
          {" "}under <a href="https://opendatacommons.org/licenses/by/1-0/" target="_blank" rel="noreferrer">ODC-By 1.0</a>.
        </p>
      </div>
    </Dialog>
  );
}

function MatchContext({ score }) {
  const [open, setOpen] = useState(false);
  const { current, sides } = score;
  const lastWicket = current.deliveries.findLast((ball) => ball.isWicket);
  const runs = current.runs - (lastWicket?.totalRuns ?? 0);
  const balls = current.legalBalls - (lastWicket?.legalBalls ?? 0);
  const phase = current.legalBalls < 36 ? "Powerplay" : current.legalBalls < 90 ? "Middle overs" : "Death overs";
  return (
    <div className="match-context">
      <span>
        {current.complete ? (current.innings === 1 ? "Innings break" : "Match complete") : phase}
      </span>
      {!current.complete && <span>Partnership <b>{runs} ({balls})</b></span>}
      {sides[0].players[0].form && (
        <button aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Users size={15} /> Playing XIs
        </button>
      )}
      {open && <PlayingXIs sides={sides} close={() => setOpen(false)} />}
    </div>
  );
}

function dismissalText(card, player) {
  const wicket = card.deliveries.find((ball) => ball.isWicket && ball.strikerId === player.id);
  const kind = { bowled: "Bowled", caught: "Caught", lbw: "LBW", stumped: "Stumped" }[player.dismissal];
  return kind + " · " + wicket.bowler;
}

function PlayerTable({ card, bowling = false, full = false }) {
  const names = bowling ? ["Bowler", "O", "M", "R", "W", "Econ"] : ["Batter", "R", "B", "4s", "6s", "SR"];
  const team = bowling ? card.opposition : card.team;
  const rows = bowling ? bowlingRows(card) : card.batting;
  const last = card.deliveries.at(-1);
  const active = bowling
    ? [card.bowlerId ?? last?.bowlerId]
    : [card.strikerId ?? last?.strikerId, card.nonStrikerId ?? last?.nonStrikerId];
  const players = full
    ? rows.filter((p) => !bowling || p.balls || p.runs || active.includes(p.id))
    : active.map((id) => rows.find((p) => p.id === id)).filter(Boolean);
  return (
    <table className="players">
      <thead>
        <tr>
          {names.map((n) => (
            <th scope="col" key={n}>
              {n}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {players.map((p) => (
          <tr key={p.id}>
            <th scope="row">
              <span className="person">
                <Jersey team={team} />
                <span>
                  <PlayerName player={team.players.find((player) => player.id === p.id)} />
                  {full && !bowling && (
                    <small>
                      {p.out ? dismissalText(card, p) : active.includes(p.id) || p.balls ? "Not out" : "Yet to bat"}
                    </small>
                  )}
                </span>
                {!bowling && p.id === card.strikerId && <Bat />}
              </span>
            </th>
            {(bowling
              ? [p.overs, p.maidens, p.runs, p.wickets, p.economy.toFixed(2)]
              : [p.runs, p.balls, p.fours, p.sixes, p.strikeRate.toFixed(2)]
            ).map((stat, i) => (
              <td className={i === (bowling ? 3 : 0) ? "bold" : ""} key={i}>
                {stat}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FullCard({ score }) {
  const [selected, select] = useState(null);
  const card = score.cards.find((c) => c.innings === selected) ?? score.current;
  const extras = card.runs - card.batting.reduce((n, b) => n + b.runs, 0);
  return (
    <>
      <div className="innings-select">
        {score.cards.map((c) => (
          <button key={c.innings} aria-pressed={card === c} onClick={() => select(c.innings)}>
            {c.team.name} · {c.runs}/{c.wickets}
          </button>
        ))}
      </div>
      <PlayerTable card={card} full />
      <div className="totals">
        Extras {extras}{" "}
        <b>
          Total {card.runs}/{card.wickets} ({card.overs} overs)
        </b>
      </div>
      <PlayerTable card={card} full bowling />
    </>
  );
}

function Feed({ card, full }) {
  const [filter, choose] = useState("All balls");
  const [limit, more] = useState(full ? 24 : 8);
  const balls = card.deliveries
    .filter((b) => (filter === "Wickets" ? b.isWicket : filter === "Boundaries" ? b.batRuns >= 4 : true))
    .reverse();
  return (
    <section className="feed">
      <div className="section-row">
        <h2>Ball by ball</h2>
        <label className="filter">
          <SlidersHorizontal size={14} />
          {filter}
          <ChevronDown size={14} />
          <select aria-label="Filter deliveries" value={filter} onChange={(e) => choose(e.target.value)}>
            {["All balls", "Boundaries", "Wickets"].map((text) => (
              <option key={text}>{text}</option>
            ))}
          </select>
        </label>
      </div>
      {!balls.length && (
        <p className="empty">
          No {filter === "All balls" ? "deliveries" : filter.toLowerCase()} yet this innings.
        </p>
      )}
      {balls.slice(0, limit).map((ball) => (
        <article className="delivery" key={ball.seq}>
          <b>
            {ball.over - 1}.{ball.ball}
          </b>
          <Outcome ball={ball} />
          <span>{ball.commentary}</span>
        </article>
      ))}
      {limit < balls.length && (
        <button className="show-more" onClick={() => more((n) => n + 24)}>
          Earlier balls <ArrowDown size={15} />
        </button>
      )}
    </section>
  );
}

export function MatchPanel({ score, summaries, chatPanel, tab, setTab, readOnly }) {
  const [selected, select] = useState(null);
  const which = selected?.game === score.gameNumber ? selected.innings : null;
  const current = score.current;
  const tabs = [
    ["Live", Radio],
    ["Scorecard", Table2],
    ["Commentary", AlignLeft],
    ["Fan chat", MessagesSquare],
  ];
  const recaps = summaries.filter((s) => tab === "Commentary" || s.gameNumber === score.gameNumber);
  return (
    <div className="panel match-panel" id="match-panel">
      <nav className="tabs" aria-label="Match views">
        {tabs.filter(([name]) => !readOnly || name === "Scorecard" || name === "Commentary").map(([name, Icon]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            <Icon size={18} />
            {name}
          </button>
        ))}
        {!readOnly && <button
          className="ask-shortcut"
          aria-label="Ask the match"
          title="Ask the match"
          onClick={() => document.querySelector(".ask input")?.focus()}
        >
          <Sparkles size={18} />
        </button>}
      </nav>
      {(tab === "Live" || tab === "Scorecard") && <MatchContext score={score} />}
      {tab === "Live" && (
        <>
          <PlayerTable card={current} />
          <PlayerTable card={current} bowling />
        </>
      )}
      {tab === "Scorecard" && <FullCard key={score.gameNumber} score={score} />}
      {tab === "Fan chat" && chatPanel}
      {tab === "Commentary" && score.cards.length > 1 && (
        <div className="innings-select">
          {score.cards.map((c) => (
            <button
              key={c.innings}
              aria-pressed={(which ?? current.innings) === c.innings}
              onClick={() => select({ game: score.gameNumber, innings: c.innings })}
            >
              {c.team.name}
            </button>
          ))}
        </div>
      )}
      {(tab === "Commentary" || tab === "Live") && (
        <>
          {recaps.map((recap) => (
            <details key={recap.ballSeq} className="recap">
              <summary>
                {recap.gameNumber !== score.gameNumber && "Match " + recap.gameNumber + " · "}
                {recap.summary} <b>Highlights</b>
              </summary>
              <ul>
                {recap.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </details>
          ))}
          <Feed
            full={tab === "Commentary"}
            key={tab}
            card={tab === "Live" ? current : (score.cards[which - 1] ?? current)}
          />
        </>
      )}
    </div>
  );
}

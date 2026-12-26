import type { Player } from "../generated/prisma/client.ts";
import { runsFor, type Outcome } from "./delivery.ts";

type PlayerInfo = Pick<Player, "id" | "name"> & { bowlingOvers?: number[] };

export function overs(balls: number) {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

export function perOver(runs: number, balls: number) {
  return balls ? Number((runs * 6 / balls).toFixed(2)) : 0;
}

// One instance per innings. Replaying stored outcomes reconstructs the same state.
export class InningsState {
  readonly batting;
  readonly bowling;
  readonly limit: number;
  readonly target: number | null;
  runs = 0;
  wickets = 0;
  legalBalls = 0;
  freeHit = false;
  private readonly spells: number[];
  private striker = 0;
  private partner = 1;

  constructor(batters: PlayerInfo[], fielders: PlayerInfo[], oversLimit: number, target: number | null) {
    if (batters.length !== 11 || fielders.length !== 11) throw new Error("Expected two playing XIs");
    this.limit = oversLimit * 6;
    this.target = target;
    this.batting = batters.map(({ id, name }) => ({
      id, name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null as string | null,
    }));
    const scheduled = fielders.filter(p => p.bowlingOvers?.length)
      .sort((a, b) => a.bowlingOvers![0] - b.bowlingOvers![0]);
    // Keep the original five-bowler rotation for archived games.
    const attack = scheduled.length ? scheduled : fielders.slice(6);
    this.spells = Array.from({ length: oversLimit }, (_, i) => {
      if (!scheduled.length) return i % attack.length;
      const index = attack.findIndex(p => p.bowlingOvers?.includes(i + 1));
      if (index < 0) throw new Error("Missing bowling assignment");
      return index;
    });
    this.bowling = attack.map(({ id, name }) => ({
      id, name, runs: 0, balls: 0, wickets: 0,
    }));
  }

  get complete() {
    return this.wickets === 10 || this.legalBalls === this.limit ||
      (this.target !== null && this.runs >= this.target);
  }

  get strikerId() {
    return this.batting[this.striker].id;
  }

  get bowler() {
    return this.bowling[this.spells[Math.floor(this.legalBalls / 6)]];
  }

  play(outcome: Outcome) {
    if (this.complete) throw new Error("Innings already complete");
    const { batRuns, extra, isWicket } = outcome;
    const legal = extra === "none";
    const dismissal = isWicket ? outcome.dismissal ?? "bowled" : null;
    if (isWicket && (!legal || this.freeHit || batRuns !== 0)) throw new Error("Invalid dismissal");
    if (extra === "wide" && batRuns !== 0) throw new Error("Wide cannot score off the bat");

    // Capture the participants and slot before a wicket, strike change or over.
    const batter = this.batting[this.striker];
    const bowler = this.bowler;
    const before = {
      strikerId: batter.id, nonStrikerId: this.batting[this.partner].id, bowlerId: bowler.id,
      over: Math.floor(this.legalBalls / 6) + 1, ball: this.legalBalls % 6 + 1,
    };
    const runs = runsFor(outcome);
    this.runs += runs;
    bowler.runs += runs;
    if (legal) {
      this.legalBalls++;
      bowler.balls++;
    }
    if (extra !== "wide") batter.balls++;
    batter.runs += batRuns;
    if (batRuns === 4) batter.fours++;
    if (batRuns === 6) batter.sixes++;
    if (isWicket) {
      batter.out = true;
      batter.dismissal = dismissal;
      bowler.wickets++;
      this.wickets++;
      if (this.wickets < 10) this.striker = this.wickets + 1;
    }
    // A no-ball penalty adds to the score without changing ends.
    if (batRuns % 2) this.swap();
    if (legal && this.legalBalls % 6 === 0) this.swap();
    this.freeHit = extra === "noBall" || (this.freeHit && extra === "wide");

    return { ...before, batRuns, extra, isWicket, dismissal, totalRuns: this.runs,
      totalWickets: this.wickets, legalBalls: this.legalBalls };
  }

  private swap() {
    [this.striker, this.partner] = [this.partner, this.striker];
  }

  scorecard() {
    const ballsLeft = this.limit - this.legalBalls;
    const required = this.target === null ? null : Math.max(0, this.target - this.runs);
    return {
      runs: this.runs, wickets: this.wickets, legalBalls: this.legalBalls,
      overs: overs(this.legalBalls), runRate: perOver(this.runs, this.legalBalls),
      target: this.target, runsRequired: required, ballsLeft,
      requiredRate: required === null || this.complete ? null : perOver(required, ballsLeft),
      complete: this.complete, freeHit: !this.complete && this.freeHit,
      strikerId: this.complete ? null : this.batting[this.striker].id,
      nonStrikerId: this.complete ? null : this.batting[this.partner].id,
      bowlerId: this.complete ? null : this.bowler.id,
      batting: this.batting.map(b => ({
        ...b, strikeRate: b.balls ? Number((100 * b.runs / b.balls).toFixed(2)) : 0,
      })),
      bowling: this.bowling.map(b => ({
        ...b, overs: overs(b.balls), economy: perOver(b.runs, b.balls),
      })),
    };
  }
}

export function result(second: InningsState, firstTeamId: string, chasingId: string) {
  if (!second.complete || second.target === null) throw new Error("Chase still pending");
  if (second.runs >= second.target) return chasingId;
  return second.runs === second.target - 1 ? null : firstTeamId;
}

export interface BallRecord {
  id?: number;
  match_id: string;
  seq: number;
  innings: number;
  over_num: number;
  ball_in_over: number;
  runs: number;
  extras: number;
  extra_type: string | null;
  is_legal: boolean | number;
  is_wicket: boolean | number;
  wicket_type: string | null;
  batter: string;
  non_striker: string;
  bowler: string;
  commentary: string | null;
  created_at?: string;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsScoreboard {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  currentOverNum: number;
  currentOverLegalBalls: number;
}

export interface MatchScoreboard {
  matchId: string;
  currentInnings: number;
  innings: InningsScoreboard[];
  activeInnings: InningsScoreboard | null;
  target: number | null;
  requiredRuns: number | null;
  requiredRate: number | null;
  latestBall: BallRecord | null;
}

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function computeScoreboard(
  match: { id: string; team_a: string; team_b: string; overs_limit: number; current_innings: number; target: number | null },
  allBalls: BallRecord[]
): MatchScoreboard {
  // Group balls by innings, and only consider balls from the latest match cycle
  // (in case demo match looped, we find the latest innings 1 reset if needed, or we track seq)
  const inningsMap = new Map<number, BallRecord[]>();
  for (const b of allBalls) {
    const list = inningsMap.get(b.innings) || [];
    list.push(b);
    inningsMap.set(b.innings, list);
  }

  const inningsList: InningsScoreboard[] = [];
  const sortedInningsNums = Array.from(inningsMap.keys()).sort((a, b) => a - b);

  for (const innNum of sortedInningsNums) {
    const balls = inningsMap.get(innNum) || [];
    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    let totalExtras = 0;

    const batterMap = new Map<string, BatterStat>();
    const bowlerMap = new Map<string, BowlerStat>();

    const ensureBatter = (name: string): BatterStat => {
      let st = batterMap.get(name);
      if (!st) {
        st = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false, dismissal: null };
        batterMap.set(name, st);
      }
      return st;
    };

    const ensureBowler = (name: string): BowlerStat => {
      let st = bowlerMap.get(name);
      if (!st) {
        st = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
        bowlerMap.set(name, st);
      }
      return st;
    };

    for (const b of balls) {
      const legal = Boolean(b.is_legal);
      const wicket = Boolean(b.is_wicket);
      runs += b.runs + b.extras;
      totalExtras += b.extras;
      if (legal) legalBalls += 1;
      if (wicket) wickets += 1;

      const bat = ensureBatter(b.batter);
      ensureBatter(b.non_striker);
      if (legal || b.extra_type === 'noball') {
        bat.runs += b.runs;
        if (b.runs === 4) bat.fours += 1;
        if (b.runs === 6) bat.sixes += 1;
      }
      if (legal) {
        bat.balls += 1;
      }
      if (wicket) {
        bat.isOut = true;
        bat.dismissal = b.wicket_type || `b ${b.bowler}`;
      }

      const bowl = ensureBowler(b.bowler);
      if (legal) bowl.legalBalls += 1;
      bowl.runs += b.runs + b.extras;
      if (wicket && b.wicket_type !== 'run out') {
        bowl.wickets += 1;
      }
    }

    for (const bat of batterMap.values()) {
      bat.strikeRate = bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0;
    }
    for (const bowl of bowlerMap.values()) {
      bowl.overs = formatOvers(bowl.legalBalls);
      bowl.economy = bowl.legalBalls > 0 ? Number(((bowl.runs / bowl.legalBalls) * 6).toFixed(2)) : 0;
    }

    const runRate = legalBalls > 0 ? Number(((runs / legalBalls) * 6).toFixed(2)) : 0;
    const battingTeam = innNum % 2 === 1 ? match.team_a : match.team_b;
    const bowlingTeam = innNum % 2 === 1 ? match.team_b : match.team_a;
    const currentOverNum = Math.floor(legalBalls / 6) + 1;
    const currentOverLegalBalls = legalBalls % 6;

    inningsList.push({
      innings: innNum,
      battingTeam,
      bowlingTeam,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate,
      extras: totalExtras,
      batters: Array.from(batterMap.values()),
      bowlers: Array.from(bowlerMap.values()),
      currentOverNum,
      currentOverLegalBalls,
    });
  }

  const activeInnings =
    inningsList.find((i) => i.innings === match.current_innings) ||
    inningsList[inningsList.length - 1] ||
    null;

  let requiredRuns: number | null = null;
  let requiredRate: number | null = null;
  if (match.target && activeInnings && activeInnings.innings === 2) {
    requiredRuns = Math.max(0, match.target - activeInnings.runs);
    const ballsRemaining = Math.max(0, match.overs_limit * 6 - activeInnings.legalBalls);
    requiredRate = ballsRemaining > 0 ? Number(((requiredRuns / ballsRemaining) * 6).toFixed(2)) : null;
  }

  return {
    matchId: match.id,
    currentInnings: match.current_innings,
    innings: inningsList,
    activeInnings,
    target: match.target,
    requiredRuns,
    requiredRate,
    latestBall: allBalls.length > 0 ? allBalls[allBalls.length - 1] : null,
  };
}

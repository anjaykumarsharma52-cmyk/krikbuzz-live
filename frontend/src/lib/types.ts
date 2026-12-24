export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface BallRecord {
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

export interface MatchData {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  team_a_short: string;
  team_b_short: string;
  format: string;
  overs_limit: number;
  venue: string;
  status: string;
  current_innings: number;
  batting_team: string;
  bowling_team: string;
  target: number | null;
  winner: string | null;
}

export interface LeaderboardEntry {
  userId: number;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
}

export interface ChatMessage {
  id: number;
  match_id: string;
  user_id: number;
  user_name: string;
  text: string;
  created_at: string;
}

export interface InningsSummary {
  innings: number;
  headline: string;
  highlights: string[];
}

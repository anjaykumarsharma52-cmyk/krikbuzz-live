import { db } from '../db';
import { config } from '../config';
import { BallRecord, computeScoreboard } from './cricketEngine';
import { buildFallbackCommentary, generateBallCommentary, generateInningsSummary } from './aiService';
import { scoreCompletedOver } from './predictionSvc';
import { wsHub } from './wsHub';

const TEAM_A_BATTERS = ['Rohit', 'Gill', 'Kohli', 'Suryakumar', 'Hardik', 'Pant', 'Jadeja', 'Axar', 'Bumrah', 'Arshdeep', 'Kuldeep'];
const TEAM_B_BATTERS = ['Head', 'Marsh', 'Smith', 'Maxwell', 'Stoinis', 'Inglis', 'David', 'Cummins', 'Starc', 'Zampa', 'Hazlewood'];
const TEAM_A_BOWLERS = ['Bumrah', 'Arshdeep', 'Hardik', 'Kuldeep', 'Jadeja'];
const TEAM_B_BOWLERS = ['Starc', 'Cummins', 'Hazlewood', 'Zampa', 'Maxwell'];

interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  overs_limit: number;
  status: string;
  current_innings: number;
  batting_team: string;
  bowling_team: string;
  target: number | null;
  winner: string | null;
  cycle: number;
}

class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isStepping = new Map<string, boolean>();

  startDemoLoop(): void {
    if (this.timer) return;
    // Generate an initial ball quickly if demo has none, then tick every SIMULATOR_INTERVAL_MS
    setTimeout(() => {
      this.stepMatch('demo').catch(() => {});
    }, 500);

    this.timer = setInterval(() => {
      this.stepMatch('demo').catch(() => {});
    }, config.simulatorIntervalMs);
  }

  stopDemoLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async stepMatch(matchId: string, forceReset = false): Promise<{ ball: BallRecord | null; reset?: boolean }> {
    if (this.isStepping.get(matchId)) {
      return { ball: null };
    }
    this.isStepping.set(matchId, true);

    try {
      const matchRes = await db.query<MatchRow>('SELECT * FROM matches WHERE id = $1', [matchId]);
      if (matchRes.rowCount === 0) {
        return { ball: null };
      }
      let match = matchRes.rows[0];

      if (forceReset || match.status === 'completed') {
        const nextCycle = (match.cycle || 1) + 1;
        await db.query(
          `UPDATE matches
           SET status = 'live', current_innings = 1, batting_team = team_a, bowling_team = team_b, target = NULL, winner = NULL, cycle = $1
           WHERE id = $2`,
          [nextCycle, matchId]
        );
        // Clear pending predictions for fresh cycle on demo
        await db.query('DELETE FROM predictions WHERE match_id = $1', [matchId]);
        match = {
          ...match,
          status: 'live',
          current_innings: 1,
          batting_team: match.team_a,
          bowling_team: match.team_b,
          target: null,
          winner: null,
          cycle: nextCycle,
        };
        wsHub.broadcast(matchId, { type: 'match_reset', matchId, cycle: nextCycle });
        if (forceReset) {
          return { ball: null, reset: true };
        }
      }

      const maxSeqRes = await db.query<{ max_seq: number | null }>(
        'SELECT MAX(seq) AS max_seq FROM balls WHERE match_id = $1',
        [matchId]
      );
      const nextSeq = Number(maxSeqRes.rows[0]?.max_seq || 0) + 1;

      const cycleBallsRes = await db.query<BallRecord>(
        'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
        [matchId, match.cycle]
      );
      const cycleBalls = cycleBallsRes.rows;
      const scoreboard = computeScoreboard(match, cycleBalls);
      const activeInn = scoreboard.activeInnings;

      const inningsBalls = cycleBalls.filter((b) => b.innings === match.current_innings);
      const legalBallsCount = activeInn ? activeInn.legalBalls : 0;
      const wicketsCount = activeInn ? activeInn.wickets : 0;

      const overNum = Math.floor(legalBallsCount / 6) + 1;
      const currentLegalInOver = legalBallsCount % 6;

      const battersPool = match.current_innings === 1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
      const bowlersPool = match.current_innings === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

      const batter = battersPool[Math.min(wicketsCount, battersPool.length - 1)];
      const nonStriker = battersPool[Math.min(wicketsCount + 1, battersPool.length - 1)];
      const bowler = bowlersPool[(overNum - 1) % bowlersPool.length];

      // Weighted realistic T20 outcome
      const roll = Math.random();
      let runs = 0;
      let extras = 0;
      let extraType: string | null = null;
      let isLegal = true;
      let isWicket = false;
      let wicketType: string | null = null;

      if (roll < 0.05) {
        isLegal = false;
        extraType = 'wide';
        extras = 1;
      } else if (roll < 0.07) {
        isLegal = false;
        extraType = 'noball';
        extras = 1;
        runs = Math.random() < 0.4 ? 4 : 1;
      } else if (roll < 0.13 && wicketsCount < 9) {
        isWicket = true;
        const wTypes = ['caught', 'bowled', 'lbw', 'caught behind'];
        wicketType = wTypes[Math.floor(Math.random() * wTypes.length)];
      } else if (roll < 0.36) {
        runs = 0;
      } else if (roll < 0.68) {
        runs = 1;
      } else if (roll < 0.80) {
        runs = 2;
      } else if (roll < 0.92) {
        runs = 4;
      } else {
        runs = 6;
      }

      const ballInOver = isLegal ? currentLegalInOver + 1 : currentLegalInOver;

      const draftBall: BallRecord = {
        match_id: matchId,
        seq: nextSeq,
        innings: match.current_innings,
        over_num: overNum,
        ball_in_over: ballInOver,
        runs,
        extras,
        extra_type: extraType,
        is_legal: isLegal,
        is_wicket: isWicket,
        wicket_type: wicketType,
        batter,
        non_striker: nonStriker,
        bowler,
        commentary: '',
      };
      draftBall.commentary = buildFallbackCommentary(draftBall);

      await db.query(
        `INSERT INTO balls (match_id, cycle, seq, innings, over_num, ball_in_over, runs, extras, extra_type, is_legal, is_wicket, wicket_type, batter, non_striker, bowler, commentary)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          matchId,
          match.cycle,
          nextSeq,
          draftBall.innings,
          draftBall.over_num,
          draftBall.ball_in_over,
          draftBall.runs,
          draftBall.extras,
          draftBall.extra_type,
          isLegal,
          isWicket,
          draftBall.wicket_type,
          draftBall.batter,
          draftBall.non_striker,
          draftBall.bowler,
          draftBall.commentary,
        ]
      );

      const updatedBalls = [...cycleBalls, draftBall];
      const updatedScoreboard = computeScoreboard(match, updatedBalls);

      // Broadcast immediately (< 20ms) — never blocked by LLM!
      wsHub.broadcast(matchId, {
        type: 'ball',
        ...draftBall,
        scoreboard: updatedScoreboard,
      });

      // Non-blocking AI commentary enrichment if an LLM key is configured
      if (config.groqApiKey || config.geminiApiKey || config.openRouterApiKey) {
        generateBallCommentary(draftBall)
          .then(async (aiText) => {
            if (aiText && aiText !== draftBall.commentary) {
              await db.query('UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3', [
                aiText,
                matchId,
                nextSeq,
              ]);
              wsHub.broadcast(matchId, {
                type: 'commentary_update',
                matchId,
                seq: nextSeq,
                commentary: aiText,
              });
            }
          })
          .catch(() => {});
      }

      // Check if an over just completed (6th legal ball)
      const newLegalBalls = isLegal ? legalBallsCount + 1 : legalBallsCount;
      if (isLegal && newLegalBalls % 6 === 0) {
        const overBalls = [...inningsBalls, draftBall].filter((b) => b.over_num === overNum);
        const overRuns = overBalls.reduce((sum, b) => sum + b.runs + b.extras, 0);
        await scoreCompletedOver(matchId, match.current_innings, overNum, overRuns);
      }

      // Check innings/match transition
      const newWickets = isWicket ? wicketsCount + 1 : wicketsCount;
      const innScore = updatedScoreboard.activeInnings;
      const maxLegal = match.overs_limit * 6;

      if (match.current_innings === 1 && (newLegalBalls >= maxLegal || newWickets >= 10)) {
        const target = (innScore?.runs || 0) + 1;
        await db.query(
          `UPDATE matches SET current_innings = 2, batting_team = team_b, bowling_team = team_a, target = $1 WHERE id = $2`,
          [target, matchId]
        );
        wsHub.broadcast(matchId, {
          type: 'innings_break',
          matchId,
          target,
          innings: 1,
        });

        // G2: Non-blocking AI Innings Summary
        if (innScore) {
          generateInningsSummary(innScore)
            .then(async (summary) => {
              await db.query(
                `INSERT INTO innings_summaries (match_id, innings, summary_json)
                 VALUES ($1, $2, $3)
                 ON CONFLICT(match_id, innings) DO UPDATE SET summary_json = $3`,
                [matchId, 1, JSON.stringify(summary)]
              ).catch(() => {});
              wsHub.broadcast(matchId, { type: 'innings_summary', matchId, innings: 1, summary });
            })
            .catch(() => {});
        }
      } else if (
        match.current_innings === 2 &&
        ((match.target && (innScore?.runs || 0) >= match.target) || newLegalBalls >= maxLegal || newWickets >= 10)
      ) {
        const chased = match.target && (innScore?.runs || 0) >= match.target;
        const winner = chased
          ? match.team_b
          : innScore?.runs === (match.target || 0) - 1
          ? 'Tie'
          : match.team_a;

        await db.query(`UPDATE matches SET status = 'completed', winner = $1 WHERE id = $2`, [winner, matchId]);
        wsHub.broadcast(matchId, {
          type: 'match_completed',
          matchId,
          winner,
        });
      }

      return { ball: draftBall };
    } finally {
      this.isStepping.set(matchId, false);
    }
  }
}

export const matchSimulator = new MatchSimulator();

import { db } from '../db';
import { wsHub } from './wsHub';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export const VALID_BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(predicted: PredictionBucket, actual: PredictionBucket): number {
  if (predicted === actual) return 10;
  const order: PredictionBucket[] = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predicted) - order.indexOf(actual));
  return diff === 1 ? 3 : 0;
}

export async function scoreCompletedOver(
  matchId: string,
  innings: number,
  overNum: number,
  overRuns: number
): Promise<void> {
  const actualBucket = getBucketForRuns(overRuns);
  const pending = await db.query<{ id: number; bucket: PredictionBucket }>(
    'SELECT id, bucket FROM predictions WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND points_awarded IS NULL',
    [matchId, innings, overNum]
  );

  if (pending.rowCount === 0) return;

  for (const pred of pending.rows) {
    const pts = calculatePredictionPoints(pred.bucket, actualBucket);
    await db.query('UPDATE predictions SET points_awarded = $1 WHERE id = $2', [pts, pred.id]);
  }

  const leaderboard = await getLeaderboard(matchId);
  wsHub.broadcast(matchId, {
    type: 'leaderboard',
    matchId,
    innings,
    over: overNum,
    actualBucket,
    overRuns,
    leaderboard,
  });
}

export interface LeaderboardEntry {
  userId: number;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const res = await db.query<{
    user_id: number;
    name: string;
    points: number;
    predictions_count: number;
    exact_hits: number;
  }>(
    `SELECT
       u.id AS user_id,
       u.name AS name,
       COALESCE(SUM(p.points_awarded), 0) AS points,
       COUNT(p.id) AS predictions_count,
       COALESCE(SUM(CASE WHEN p.points_awarded = 10 THEN 1 ELSE 0 END), 0) AS exact_hits
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact_hits DESC, u.id ASC`,
    [matchId]
  );

  return res.rows.map((r) => ({
    userId: Number(r.user_id),
    name: r.name,
    points: Number(r.points),
    predictionsCount: Number(r.predictions_count),
    exactHits: Number(r.exact_hits),
  }));
}

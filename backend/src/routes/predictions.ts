import { Router } from 'express';
import { db } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { getLeaderboard, PredictionBucket, VALID_BUCKETS } from '../services/predictionSvc';

const router = Router();

router.post('/:id/predictions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { id: matchId } = req.params;
    const { innings, over, bucket } = req.body || {};

    const innNum = parseInt(String(innings), 10);
    const overNum = parseInt(String(over), 10);

    if (!innNum || innNum < 1 || !overNum || overNum < 1) {
      res.status(400).json({ error: 'Valid positive integers for innings and over are required' });
      return;
    }

    if (!VALID_BUCKETS.includes(bucket as PredictionBucket)) {
      res.status(400).json({ error: 'bucket must be one of: 0-5, 6-10, 11+' });
      return;
    }

    const matchRes = await db.query<{ id: string; current_innings: number; overs_limit: number; cycle: number; status: string }>(
      'SELECT id, current_innings, overs_limit, cycle, status FROM matches WHERE id = $1',
      [matchId]
    );
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const match = matchRes.rows[0];

    if (match.status === 'completed' || innNum < match.current_innings || overNum > match.overs_limit) {
      res.status(400).json({ error: 'Predictions for this over are closed' });
      return;
    }

    // Lock if the over has already started (at least one ball bowled in that innings+over of current cycle)
    if (innNum === match.current_innings) {
      const startedRes = await db.query(
        'SELECT id FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 LIMIT 1',
        [matchId, match.cycle || 1, innNum, overNum]
      );
      if (startedRes.rowCount > 0) {
        res.status(400).json({ error: `Over ${overNum} has already started; predictions are locked` });
        return;
      }
    }

    const userId = req.user!.id;
    const dupRes = await db.query(
      'SELECT id FROM predictions WHERE match_id = $1 AND user_id = $2 AND innings = $3 AND over_num = $4',
      [matchId, userId, innNum, overNum]
    );
    if (dupRes.rowCount > 0) {
      res.status(409).json({ error: 'You have already submitted a prediction for this over' });
      return;
    }

    await db.query(
      'INSERT INTO predictions (match_id, user_id, innings, over_num, bucket) VALUES ($1, $2, $3, $4, $5)',
      [matchId, userId, innNum, overNum, bucket]
    );

    res.status(201).json({
      prediction: { matchId, userId, innings: innNum, over: overNum, bucket, pointsAwarded: null },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Prediction failed' });
  }
});

router.get('/:id/predictions/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { id: matchId } = req.params;
    const resRows = await db.query(
      'SELECT innings, over_num AS over, bucket, points_awarded AS pointsAwarded FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY innings ASC, over_num ASC',
      [matchId, req.user!.id]
    );
    res.json({ predictions: resRows.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to fetch predictions' });
  }
});

router.get('/:id/leaderboard', async (req, res) => {
  try {
    const { id: matchId } = req.params;
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const leaderboard = await getLeaderboard(matchId);
    res.json({ leaderboard });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load leaderboard' });
  }
});

export default router;

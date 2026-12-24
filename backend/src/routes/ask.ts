import { Router } from 'express';
import { db } from '../db';
import { answerMatchQuestion } from '../services/aiService';
import { BallRecord, computeScoreboard } from '../services/cricketEngine';

const router = Router();

router.post('/:id/ask', async (req, res) => {
  try {
    const { id: matchId } = req.params;
    const { question } = req.body || {};

    if (!question || typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'question is required' });
      return;
    }

    const matchRes = await db.query<any>('SELECT * FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const match = matchRes.rows[0];

    const ballsRes = await db.query<BallRecord>(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [matchId, match.cycle || 1]
    );
    const scoreboard = computeScoreboard(match, ballsRes.rows);
    const answer = await answerMatchQuestion(question.trim(), match, scoreboard, ballsRes.rows);

    res.json({ answer });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Ask the match failed' });
  }
});

export default router;

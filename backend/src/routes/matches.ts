import { Router } from 'express';
import { db } from '../db';
import { requireAuth, requireRole } from '../middleware/auth';
import { BallRecord, computeScoreboard } from '../services/cricketEngine';
import { matchSimulator } from '../services/simulator';

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const matchesRes = await db.query<any>('SELECT * FROM matches ORDER BY id ASC');
    const enriched = await Promise.all(
      matchesRes.rows.map(async (m) => {
        const ballsRes = await db.query<BallRecord>(
          'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
          [m.id, m.cycle || 1]
        );
        const scoreboard = computeScoreboard(m, ballsRes.rows);
        return { ...m, scoreboard };
      })
    );
    res.json({ matches: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load matches' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const matchRes = await db.query<any>('SELECT * FROM matches WHERE id = $1', [id]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const match = matchRes.rows[0];
    const ballsRes = await db.query<BallRecord>(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [id, match.cycle || 1]
    );
    const summariesRes = await db.query<{ innings: number; summary_json: string }>(
      'SELECT innings, summary_json FROM innings_summaries WHERE match_id = $1 ORDER BY innings ASC',
      [id]
    );
    const scoreboard = computeScoreboard(match, ballsRes.rows);
    res.json({
      match,
      scoreboard,
      inningsSummaries: summariesRes.rows.map((s) => ({
        innings: s.innings,
        ...JSON.parse(s.summary_json),
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load match' });
  }
});

router.get('/:id/balls', async (req, res) => {
  try {
    const { id } = req.params;
    const sinceParam = req.query.since;
    const since = sinceParam !== undefined && !Number.isNaN(Number(sinceParam)) ? parseInt(String(sinceParam), 10) : 0;

    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [id]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const ballsRes = await db.query<BallRecord>(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [id, since]
    );
    res.json({ balls: ballsRes.rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load balls' });
  }
});

router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const id = String(req.params.id);
    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [id]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const { reset, count } = req.body || {};
    if (reset) {
      const result = await matchSimulator.stepMatch(id, true);
      res.json({ reset: true, ...result });
      return;
    }

    const steps = Math.min(Math.max(parseInt(String(count || 1), 10) || 1, 1), 12);
    const generated: BallRecord[] = [];
    for (let i = 0; i < steps; i++) {
      const { ball } = await matchSimulator.stepMatch(id, false);
      if (ball) generated.push(ball);
    }

    res.json({ balls: generated });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Simulation failed' });
  }
});

export default router;

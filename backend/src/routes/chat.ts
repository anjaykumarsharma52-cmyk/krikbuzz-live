import { Router } from 'express';
import { db } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { moderateChatMessage } from '../services/aiService';
import { chatRateLimiter } from '../services/rateLimiter';
import { wsHub } from '../services/wsHub';

const router = Router();

router.get('/:id/chat', async (req, res) => {
  try {
    const { id: matchId } = req.params;
    const messagesRes = await db.query(
      'SELECT id, match_id, user_id, user_name, text, created_at FROM chat_messages WHERE match_id = $1 ORDER BY id DESC LIMIT 50',
      [matchId]
    );
    res.json({ messages: messagesRes.rows.reverse() });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load chat' });
  }
});

router.post('/:id/chat', requireAuth, async (req: AuthRequest, res) => {
  try {
    const matchId = String(req.params.id);
    const { text } = req.body || {};

    if (!text || typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'text is required' });
      return;
    }

    const matchRes = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rowCount === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const user = req.user!;
    const rl = await chatRateLimiter.checkAndConsume(`${matchId}:${user.id}`);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${rl.retryAfterSec}s.`,
      });
      return;
    }

    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      res.status(422).json({ error: mod.reason || 'Message blocked by moderation' });
      return;
    }

    const cleanText = text.trim().slice(0, 400);
    await db.query(
      'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES ($1, $2, $3, $4)',
      [matchId, user.id, user.name, cleanText]
    );

    const inserted = await db.query(
      'SELECT id, match_id, user_id, user_name, text, created_at FROM chat_messages WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1',
      [matchId, user.id]
    );
    const message = inserted.rows[0];

    wsHub.broadcast(matchId, { type: 'chat', message });
    res.status(201).json({ message });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Chat failed' });
  }
});

export default router;

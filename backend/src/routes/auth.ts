import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db';
import { AuthRequest, requireAuth, signToken } from '../middleware/auth';

const router = Router();

router.post('/signup', async (req, res) => {
  try {
    const { email, password, name } = req.body || {};
    if (!email || !password || !name) {
      res.status(400).json({ error: 'email, password, and name are required' });
      return;
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    if (String(password).length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters' });
      return;
    }

    const existing = await db.query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existing.rowCount > 0) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    await db.query(
      'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)',
      [normalizedEmail, passwordHash, String(name).trim(), 'fan']
    );

    const created = await db.query<{ id: number; email: string; name: string; role: 'fan' | 'admin' }>(
      'SELECT id, email, name, role FROM users WHERE email = $1',
      [normalizedEmail]
    );
    const user = created.rows[0];
    const token = signToken(user);

    res.status(201).json({ token, user });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Signup failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: 'email and password are required' });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const result = await db.query<{
      id: number;
      email: string;
      name: string;
      role: 'fan' | 'admin';
      password_hash: string;
    }>('SELECT id, email, name, role, password_hash FROM users WHERE email = $1', [normalizedEmail]);

    if (result.rowCount === 0) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const row = result.rows[0];
    const valid = await bcrypt.compare(String(password), row.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const user = { id: Number(row.id), email: row.email, name: row.name, role: row.role };
    const token = signToken(user);

    res.json({ token, user });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Login failed' });
  }
});

router.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

export default router;

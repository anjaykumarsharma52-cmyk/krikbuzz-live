import bcrypt from 'bcryptjs';
import { db } from './index';

export async function initSchema(): Promise<void> {
  const autoInc = db.isPostgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const boolType = db.isPostgres ? 'BOOLEAN' : 'INTEGER';
  const tsDefault = db.isPostgres ? 'TIMESTAMPTZ DEFAULT NOW()' : "TEXT DEFAULT (datetime('now'))";

  await db.execRaw(`
    CREATE TABLE IF NOT EXISTS users (
      id ${autoInc},
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan',
      created_at ${tsDefault}
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      team_a_short TEXT NOT NULL,
      team_b_short TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T20',
      overs_limit INTEGER NOT NULL DEFAULT 5,
      venue TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_innings INTEGER NOT NULL DEFAULT 1,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      target INTEGER,
      winner TEXT,
      cycle INTEGER NOT NULL DEFAULT 1,
      created_at ${tsDefault}
    );

    CREATE TABLE IF NOT EXISTS balls (
      id ${autoInc},
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      runs INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_legal ${boolType} NOT NULL DEFAULT 1,
      is_wicket ${boolType} NOT NULL DEFAULT 0,
      wicket_type TEXT,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      commentary TEXT,
      created_at ${tsDefault},
      UNIQUE(match_id, seq)
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id ${autoInc},
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL,
      points_awarded INTEGER,
      created_at ${tsDefault},
      UNIQUE(match_id, user_id, innings, over_num)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id ${autoInc},
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at ${tsDefault}
    );

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id ${autoInc},
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      summary_json TEXT NOT NULL,
      created_at ${tsDefault},
      UNIQUE(match_id, innings)
    );
  `);

  // Seed default admin and demo fan accounts if not present
  const adminEmail = 'admin@krikbuzz.live';
  const existingAdmin = await db.query('SELECT id FROM users WHERE email = $1', [adminEmail]);
  if (existingAdmin.rowCount === 0) {
    const hash = await bcrypt.hash('admin123', 10);
    await db.query(
      'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)',
      [adminEmail, hash, 'Match Admin', 'admin']
    );
  }

  // Seed always-live 'demo' match
  const existingDemo = await db.query('SELECT id FROM matches WHERE id = $1', ['demo']);
  if (existingDemo.rowCount === 0) {
    await db.query(
      `INSERT INTO matches (id, title, team_a, team_b, team_a_short, team_b_short, format, overs_limit, venue, status, current_innings, batting_team, bowling_team)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        'demo',
        'India vs Australia · Live T20 Showdown',
        'India',
        'Australia',
        'IND',
        'AUS',
        'T20',
        5,
        'Wankhede Stadium, Mumbai',
        'live',
        1,
        'India',
        'Australia',
      ]
    );
  }
}

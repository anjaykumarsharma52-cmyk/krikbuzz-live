# Krikbuzz Live — Real-Time AI Cricket Match Centre

Built for **India AI Open Round 2**. A mobile-first, sub-second live cricket match centre featuring a real-time WebSocket hub with ordered reconnect replay, over predictions & live leaderboard, AI-moderated fan chat, non-blocking AI ball commentary, grounded "Ask the Match" Q&A, PWA offline scorecard, wicket notifications, and voice Q&A.

---

## Architecture

- **Backend (`backend/`)**: Node.js, Express, TypeScript, native `ws` WebSocket hub, `pg` (PostgreSQL in production via `DATABASE_URL`) with automatic `node:sqlite` (`krikbuzz.db`) fallback for zero-setup local runs, and optional `ioredis` Pub/Sub (multi-instance WebSocket scaling).
- **Frontend (`frontend/`)**: Next.js 15 (App Router), React 19, Tailwind CSS, PWA Service Worker (`/sw.js` + `manifest.json`), and Web Speech API voice input.
- **Always-Live `demo` Simulator**: Automatically generates deliveries every 2.5 seconds on match `demo`, calculates legal-ball overs, run rates, scores over predictions, triggers G2 AI innings summaries, and loops cleanly across match cycles with monotonically increasing `seq`.

---

## API & WebSocket Contract

| Endpoint | Method | Description |
| --- | --- | --- |
| `/api/health` | `GET` | Health check → `{ "status": "ok" }` |
| `/api/auth/signup` | `POST` | `{ email, password, name }` → `{ token, user }` (role: `fan`) |
| `/api/auth/login` | `POST` | `{ email, password }` → `{ token, user }` |
| `/api/matches` | `GET` | List matches with live scoreboard summary |
| `/api/matches/:id/balls?since=<seq>` | `GET` | Ordered deliveries after `seq` |
| `/ws?matchId=<id>&since=<seq>` | `WS` | Replays missed balls in order before streaming live `{ type: "ball", seq, ... }` |
| `/api/matches/:id/predictions` | `POST` | Auth required. `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` |
| `/api/matches/:id/leaderboard` | `GET` | Live prediction leaderboard |
| `/api/matches/:id/chat` | `POST` | Auth required. 5 msgs/10s rate limit (`429`), AI moderation (`422`) |
| `/api/matches/:id/ask` | `POST` | `{ question }` → `{ answer }` strictly grounded in stored match data |
| `/api/matches/:id/simulate` | `POST` | Admin only (`403` for fans). Triggers ball(s) or resets match |

Default seeded admin account: `admin@krikbuzz.live` / `admin123`.

---

## Quick Start (Local)

### 1. Start Backend + WebSocket Hub + Simulator
```bash
cd backend
npm install
npm run dev
```
Runs on `http://localhost:4000` (`ws://localhost:4000/ws`).

### 2. Start Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`.

### 3. Run Automated Contract & 50-Client Load Tests
```bash
cd backend
npm test
```
Tests health, auth/roles, `simulate`, `balls?since=`, **50 concurrent WebSocket clients (< 1s fan-out)**, **disconnect/reconnect replay**, prediction locking/deduping, chat rate limit (`429`) & moderation (`422`), and grounded Q&A + refusal.

---

## Key Design Decisions (Walkthrough Reference)

1. **Reconnect Replay without Gaps or Duplicates**: Clients track `lastSeq`. On reconnect to `/ws?matchId=<id>&since=<seq>`, the server buffers any live broadcasts into a per-connection `pendingLiveQueue` while querying `balls WHERE seq > since ORDER BY seq ASC`. Once replay finishes, the queue is flushed with `seq <= lastSentSeq` deduplication before switching to live delivery.
2. **Preventing AI Hallucinations**: `POST /api/matches/:id/ask` never lets the LLM guess stats. The backend computes deterministic aggregates (scores, overs, top scorer, best bowler, last 6 balls) from the database into a JSON fact-sheet and instructs the LLM to answer *only* from that JSON or explicitly refuse.
3. **What Breaks First at 100,000 Fans?**: Single-node WebSocket memory/socket limits and per-ball DB reads. Solved via **Redis Pub/Sub** (`REDIS_URL` already integrated in `wsHub.ts`) to fan out across horizontal WebSocket instances, plus caching the computed scoreboard in Redis.

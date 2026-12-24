import assert from 'assert';
import http from 'http';
import WebSocket from 'ws';
import { createApp } from '../index';
import { initSchema } from '../db/schema';
import { wsHub } from '../services/wsHub';
import { db } from '../db';

async function runTests() {
  await initSchema();
  const app = createApp();
  const server = http.createServer(app);
  wsHub.init(server);

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${address.port}`;

  console.log(`Running contract tests against ${baseUrl}`);

  try {
    // 1. Health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.deepStrictEqual(healthJson, { status: 'ok' });
    console.log('✓ GET /api/health');

    // 2. Auth signup + login + role enforcement
    const fanEmail = `fan_${Date.now()}@krikbuzz.live`;
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fanEmail, password: 'password123', name: 'Test Fan' }),
    });
    assert.strictEqual(signupRes.status, 201);
    const signupData = (await signupRes.json()) as any;
    assert.ok(signupData.token);
    assert.strictEqual(signupData.user.role, 'fan');

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'admin123' }),
    });
    assert.strictEqual(adminLoginRes.status, 200);
    const adminData = (await adminLoginRes.json()) as any;
    assert.strictEqual(adminData.user.role, 'admin');

    // Fan blocked from /simulate
    const forbiddenSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 1 }),
    });
    assert.strictEqual(forbiddenSim.status, 403);
    console.log('✓ Auth signup, login, and role enforcement');

    // Reset demo match cleanly for deterministic test
    const resetRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    });
    assert.strictEqual(resetRes.status, 200);

    // 3. Simulate 1 ball and verify GET /api/matches & GET /api/matches/demo/balls
    const sim1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 1 }),
    });
    assert.strictEqual(sim1.status, 200);
    const sim1Json = (await sim1.json()) as any;
    assert.strictEqual(sim1Json.balls.length, 1);
    const firstSeq = sim1Json.balls[0].seq;

    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.strictEqual(matchesRes.status, 200);
    const matchesJson = (await matchesRes.json()) as any;
    assert.ok(matchesJson.matches.some((m: any) => m.id === 'demo'));

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${firstSeq - 1}`);
    assert.strictEqual(ballsRes.status, 200);
    const ballsJson = (await ballsRes.json()) as any;
    assert.ok(ballsJson.balls.some((b: any) => b.seq === firstSeq));
    console.log('✓ Matches, simulate (admin), and balls?since=<seq>');

    // 4. 50-client WebSocket fan-out within 1 second
    const clients: WebSocket[] = [];
    const openPromises: Promise<void>[] = [];
    const receivedPromises: Promise<{ seq: number; time: number }>[] = [];

    for (let i = 0; i < 50; i++) {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${firstSeq}`);
      clients.push(ws);
      openPromises.push(new Promise<void>((resolve) => ws.once('open', () => resolve())));
      const p = new Promise<{ seq: number; time: number }>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Client ${i} timed out`)), 5000);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball' && msg.seq > firstSeq && !msg.replayed) {
            clearTimeout(timeout);
            resolve({ seq: msg.seq, time: Date.now() });
          }
        });
      });
      receivedPromises.push(p);
    }

    await Promise.all(openPromises);
    await new Promise((r) => setTimeout(r, 150));
    const triggerStart = Date.now();
    const sim2Res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 1 }),
    });
    const sim2Json = (await sim2Res.json()) as any;
    const targetSeq = sim2Json.balls[0].seq;
    const received = await Promise.all(receivedPromises);
    const maxLatency = Math.max(...received.map((r) => r.time)) - triggerStart;
    assert.ok(maxLatency < 1000, `Expected <1000ms fan-out, got ${maxLatency}ms`);
    clients.forEach((c) => c.close());
    console.log(`✓ 50-client WebSocket fan-out passed (max latency: ${maxLatency}ms)`);

    // 5. Reconnect replay test
    const lastKnownSeq = targetSeq;
    const sim3Res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: 3 }),
    });
    const sim3Json = (await sim3Res.json()) as any;
    const expectedSeqs = sim3Json.balls.map((b: any) => b.seq);
    const reconnectedSeqs: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${lastKnownSeq}`);
      const timer = setTimeout(() => reject(new Error('Reconnect replay timed out')), 3000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball' && expectedSeqs.includes(msg.seq)) {
          reconnectedSeqs.push(msg.seq);
          if (reconnectedSeqs.length === 3) {
            clearTimeout(timer);
            ws.close();
            resolve();
          }
        }
      });
    });
    assert.deepStrictEqual(reconnectedSeqs, expectedSeqs);
    console.log('✓ WebSocket reconnect replay (exact order, no gaps/dupes)');

    // 6. Predictions: future over allowed, duplicate blocked, started over locked
    const predOk = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
    });
    assert.strictEqual(predOk.status, 201);

    const predDup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '0-5' }),
    });
    assert.strictEqual(predDup.status, 409);

    const predLocked = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    assert.strictEqual(predLocked.status, 400);

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.strictEqual(lbRes.status, 200);
    console.log('✓ Predictions locking, duplicate prevention & leaderboard');

    // 7. Fan chat: clean message, 422 abuse moderation, 429 rate limit
    const abuseRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'you are a stupid asshole' }),
    });
    assert.strictEqual(abuseRes.status, 422);

    // Send 4 more allowed messages (total 5 including the 422 attempt), 6th should 429
    for (let i = 0; i < 4; i++) {
      const okChat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `Go India! Shot #${i + 1}` }),
      });
      assert.strictEqual(okChat.status, 201);
    }
    const rlRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupData.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '6th message too fast' }),
    });
    assert.strictEqual(rlRes.status, 429);
    console.log('✓ Fan chat moderation (422) & rate limit (5/10s -> 429)');

    // 8. Ask the match (grounded Q&A + refusal)
    const askTop = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.strictEqual(askTop.status, 200);
    const askTopJson = (await askTop.json()) as any;
    assert.ok(askTopJson.answer && askTopJson.answer.length > 5);

    const askWeather = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather forecast for tomorrow in London?' }),
    });
    assert.strictEqual(askWeather.status, 200);
    const askWeatherJson = (await askWeather.json()) as any;
    assert.ok(askWeatherJson.answer.toLowerCase().includes('cannot answer'));
    console.log('✓ Ask the match grounded answer & unanswerable refusal');

    console.log('\nALL CONTRACT & LOAD TESTS PASSED!');
  } finally {
    server.close();
    await db.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import Redis from 'ioredis';
import { config } from '../config';
import { db } from '../db';
import { BallRecord } from './cricketEngine';

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  ready: boolean;
  lastSentSeq: number;
  pendingLiveQueue: any[];
}

class WebSocketHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<TrackedClient>();
  private redisPub: Redis | null = null;
  private redisSub: Redis | null = null;

  init(server: http.Server): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    if (config.redisUrl) {
      this.setupRedisPubSub();
    }

    this.wss.on('connection', async (ws, req) => {
      const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const matchId = url.searchParams.get('matchId') || 'demo';
      const sinceParam = url.searchParams.get('since');
      const since = sinceParam !== null && !Number.isNaN(Number(sinceParam)) ? parseInt(sinceParam, 10) : 0;

      const client: TrackedClient = {
        ws,
        matchId,
        ready: false,
        lastSentSeq: since,
        pendingLiveQueue: [],
      };
      this.clients.add(client);

      ws.on('close', () => {
        this.clients.delete(client);
      });
      ws.on('error', () => {
        this.clients.delete(client);
      });

      // Replay missed balls in strict ascending seq order BEFORE live events
      try {
        const res = await db.query<BallRecord>(
          'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
          [matchId, since]
        );

        for (const ball of res.rows) {
          if (ws.readyState !== WebSocket.OPEN) break;
          ws.send(JSON.stringify({ type: 'ball', ...ball, replayed: true }));
          if (ball.seq > client.lastSentSeq) {
            client.lastSentSeq = ball.seq;
          }
        }

        // Flush any live events buffered during the DB replay, deduplicating by seq
        for (const queued of client.pendingLiveQueue) {
          if (ws.readyState !== WebSocket.OPEN) break;
          if (queued.type === 'ball' && typeof queued.seq === 'number') {
            if (queued.seq <= client.lastSentSeq) continue;
            client.lastSentSeq = queued.seq;
          }
          ws.send(JSON.stringify(queued));
        }
        client.pendingLiveQueue = [];
        client.ready = true;
      } catch {
        client.ready = true;
      }
    });
  }

  private setupRedisPubSub(): void {
    try {
      this.redisPub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });
      this.redisSub = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });

      this.redisPub.connect().catch(() => {
        this.redisPub = null;
      });
      this.redisSub.connect().then(() => {
        this.redisSub?.psubscribe('krikbuzz:match:*');
        this.redisSub?.on('pmessage', (_pattern, channel, message) => {
          try {
            const parsed = JSON.parse(message);
            if (parsed.originInstance === config.instanceId) return;
            const matchId = channel.replace('krikbuzz:match:', '');
            this.deliverToLocalClients(matchId, parsed.payload);
          } catch {
            // Ignore malformed pubsub payload
          }
        });
      }).catch(() => {
        this.redisSub = null;
      });
    } catch {
      this.redisPub = null;
      this.redisSub = null;
    }
  }

  broadcast(matchId: string, payload: Record<string, any>): void {
    this.deliverToLocalClients(matchId, payload);

    if (this.redisPub && this.redisPub.status === 'ready') {
      this.redisPub
        .publish(
          `krikbuzz:match:${matchId}`,
          JSON.stringify({ originInstance: config.instanceId, payload })
        )
        .catch(() => {});
    }
  }

  private deliverToLocalClients(matchId: string, payload: Record<string, any>): void {
    const serialized = JSON.stringify(payload);
    for (const client of this.clients) {
      if (client.matchId !== matchId) continue;
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (!client.ready) {
        client.pendingLiveQueue.push(payload);
        continue;
      }

      if (payload.type === 'ball' && typeof payload.seq === 'number') {
        if (payload.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = payload.seq;
      }

      client.ws.send(serialized);
    }
  }

  getConnectedCount(matchId?: string): number {
    if (!matchId) return this.clients.size;
    let count = 0;
    for (const c of this.clients) {
      if (c.matchId === matchId) count++;
    }
    return count;
  }
}

export const wsHub = new WebSocketHub();

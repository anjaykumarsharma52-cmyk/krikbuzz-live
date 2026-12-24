import Redis from 'ioredis';
import { config } from '../config';

const WINDOW_MS = 10_000;
const MAX_MESSAGES = 5;

class ChatRateLimiter {
  private memoryBuckets = new Map<string, number[]>();
  private redis: Redis | null = null;

  constructor() {
    if (config.redisUrl) {
      this.redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });
      this.redis.connect().catch(() => {
        this.redis = null;
      });
    }
  }

  async checkAndConsume(key: string): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const now = Date.now();
    if (this.redis && this.redis.status === 'ready') {
      try {
        const redisKey = `rl:chat:${key}`;
        const minScore = now - WINDOW_MS;
        await this.redis.zremrangebyscore(redisKey, 0, minScore);
        const count = await this.redis.zcard(redisKey);
        if (count >= MAX_MESSAGES) {
          const oldest = await this.redis.zrange(redisKey, 0, 0, 'WITHSCORES');
          const oldestTs = oldest.length >= 2 ? parseInt(oldest[1], 10) : now;
          const retryAfterSec = Math.max(1, Math.ceil((oldestTs + WINDOW_MS - now) / 1000));
          return { allowed: false, retryAfterSec };
        }
        await this.redis.zadd(redisKey, now, `${now}-${Math.random()}`);
        await this.redis.pexpire(redisKey, WINDOW_MS);
        return { allowed: true, retryAfterSec: 0 };
      } catch {
        // Fallback to memory
      }
    }

    const timestamps = (this.memoryBuckets.get(key) || []).filter((ts) => now - ts < WINDOW_MS);
    if (timestamps.length >= MAX_MESSAGES) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
      this.memoryBuckets.set(key, timestamps);
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(now);
    this.memoryBuckets.set(key, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export const chatRateLimiter = new ChatRateLimiter();

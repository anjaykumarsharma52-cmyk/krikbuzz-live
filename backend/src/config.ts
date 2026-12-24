import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-live-dev-secret-2026',
  databaseUrl: process.env.DATABASE_URL || '',
  redisUrl: process.env.REDIS_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  simulatorIntervalMs: parseInt(process.env.SIMULATOR_INTERVAL_MS || '2500', 10),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  instanceId: `inst-${Math.random().toString(36).slice(2, 8)}`,
};

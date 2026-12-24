import http from 'http';
import path from 'path';
import fs from 'fs';
import express from 'express';
import cors from 'cors';
import { config } from './config';
import { initSchema } from './db/schema';
import { wsHub } from './services/wsHub';
import { matchSimulator } from './services/simulator';
import healthRoutes from './routes/health';
import authRoutes from './routes/auth';
import matchesRoutes from './routes/matches';
import predictionsRoutes from './routes/predictions';
import chatRoutes from './routes/chat';
import askRoutes from './routes/ask';

export function createApp() {
  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/matches', matchesRoutes);
  app.use('/api/matches', predictionsRoutes);
  app.use('/api/matches', chatRoutes);
  app.use('/api/matches', askRoutes);

  // Serve static Next.js export in single-URL production deployments
  const frontendOutDir = path.resolve(__dirname, '../../frontend/out');
  if (fs.existsSync(frontendOutDir)) {
    app.use(express.static(frontendOutDir));
    app.get(/^\/(?!api|ws).*/, (_req, res) => {
      res.sendFile(path.join(frontendOutDir, 'index.html'));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  return app;
}

async function bootstrap() {
  await initSchema();
  const app = createApp();
  const server = http.createServer(app);

  wsHub.init(server);
  matchSimulator.startDemoLoop();

  server.listen(config.port, () => {
    console.log(`Krikbuzz Live backend listening on http://localhost:${config.port}`);
    console.log(`WebSocket endpoint ready at ws://localhost:${config.port}/ws?matchId=demo&since=0`);
  });
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

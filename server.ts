import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiRouter } from './server/api/routes.ts';
import { getConfig, loadConfig } from './server/config.ts';
import { createLogger } from './server/logger.ts';

const log = createLogger('server');
const isProduction = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();

async function startServer() {
  loadConfig();
  const cfg = getConfig();
  const port = Number(process.env.PORT ?? cfg.server.port ?? 3000);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', createApiRouter());

  // Mirror top-level /health endpoint specified in Phase 0 blueprint
  app.get('/health', (_req, res) => {
    const current = getConfig();
    res.json({
      status: 'ok',
      app: current.app.name,
      phase_active: current.app.phase_active,
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  if (isProduction) {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    log.info('HybridRAG server listening', {
      port,
      mode: isProduction ? 'production' : 'development',
      embedding_model: cfg.embeddings.model,
      vector_store: cfg.vector_store.backend,
    });
  });
}

startServer().catch((err) => {
  log.error('Fatal server startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});

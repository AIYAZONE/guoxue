import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getAiConfig,
  getCrossIndex,
  handleSocraticRequest,
} from './lib/api-handlers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '1mb' }));

const BLOCKED_PATHS = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/vercel.json',
  '/.env',
  '/.env.example',
]);

app.use((req, res, next) => {
  const reqPath = req.path;
  if (
    BLOCKED_PATHS.has(reqPath) ||
    reqPath.startsWith('/.git') ||
    reqPath.startsWith('/node_modules') ||
    reqPath.startsWith('/scripts') ||
    reqPath.startsWith('/lib')
  ) {
    return res.status(404).end();
  }
  if (reqPath.startsWith('/api/') && reqPath.endsWith('.js')) {
    return res.status(404).end();
  }
  next();
});

app.get('/api/cross-index', (req, res) => {
  try {
    const index = getCrossIndex();
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.json(index);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to build cross-book index' });
  }
});

app.get('/api/ai-config', (req, res) => {
  const cfg = getAiConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    enabled: cfg.enabled,
    reason: cfg.reason || null,
    providerName: cfg.providerName,
    model: cfg.model,
  });
});

app.post('/api/socratic', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Connection', 'keep-alive');

  const writeSse = (obj) => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    const result = await handleSocraticRequest(req.body || {}, writeSse);
    if (result.error) {
      writeSse({ error: result.error });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    writeSse({ error: err.message || 'AI 请求失败' });
    res.write('data: [DONE]\n\n');
    res.end();
  }
});

app.get('/sw.js', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  next();
});

app.get('/manifest.webmanifest', (req, res, next) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  next();
});

app.use('/icons', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, max-age=604800');
  next();
});

app.use('/shared', (req, res, next) => {
  res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
  next();
});

app.use(
  express.static(__dirname, {
    extensions: ['html'],
    index: 'index.html',
    redirect: true,
    dotfiles: 'ignore',
  })
);

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});

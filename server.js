import express from 'express';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertAdminRequestAllowed,
  assertAiRequestAllowed,
  createAdminRedemptionCodes,
  deleteSupabaseAccount,
  extractBearerToken,
  getAdminStatus,
  getAiConfig,
  getCrossIndex,
  getPublicUserEntitlements,
  getSupabaseConfig,
  handleSocraticRequest,
  listAdminRedemptionCodes,
  loginAdminWithPasscode,
  normalizeAiError,
  proxySupabaseRequest,
  redeemEntitlementCode,
  resolveSupabaseSubpath,
} from './lib/api-handlers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOG_METHODS = { INFO: 'log', WARN: 'warn', ERROR: 'error' };
function log(level, message) {
  console[LOG_METHODS[level] || 'log'](
    `[${new Date().toISOString()}] [${level}] ${message}`
  );
}

function lanAddresses() {
  const found = [];
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach((name) => {
    (ifaces[name] || []).forEach((info) => {
      if (!info || info.internal) return;
      if (info.family !== 'IPv4' && info.family !== 4) return;
      if (found.indexOf(info.address) === -1) found.push(info.address);
    });
  });
  return found;
}

function printBanner(port) {
  const elapsed = Math.round(process.uptime() * 1000);
  const lines = ['', `  国学经典共读  ready in ${elapsed} ms`, ''];
  lines.push(`  ➜  Local:   http://localhost:${port}/`);
  if (!LOCAL_ONLY) {
    const addrs = lanAddresses();
    if (addrs.length) {
      addrs.forEach((ip) => lines.push(`  ➜  Network: http://${ip}:${port}/`));
    } else {
      lines.push('  ➜  Network: 未检测到局域网地址');
    }
  }
  lines.push('');
  lines.push('  ➜  按 Ctrl+C 停止');
  lines.push('');
  console.log(lines.join('\n'));
}

try {
  process.loadEnvFile?.('.env');
} catch (err) {
  log('WARN', `.env 加载失败：${err.message}`);
}

function parsePort(value) {
  if (value === undefined || value === null || String(value).trim() === '') return 3000;
  const raw = String(value).trim();
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT 必须是 1-65535 的整数，收到：${raw}`);
  }
  return port;
}

let START_PORT;
try {
  START_PORT = parsePort(process.env.PORT);
} catch (err) {
  log('ERROR', err.message);
  process.exit(1);
}

const app = express();
// 默认监听所有网卡（与 Vite 的 host: '0.0.0.0' 行为一致），启动横幅会打印局域网地址；
// 需要仅本机访问时设 HOST=127.0.0.1。
const HOST = String(process.env.HOST || '0.0.0.0').trim();
const LOCAL_ONLY = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const MAX_PORT_ATTEMPTS = 21;

// Supabase 反代需保留原始请求体；先于 json() 注册，body-parser 会置 req._body，
// 后续 json() 自动跳过，避免请求流被消费两次。
app.use('/api/sb', express.raw({ type: '*/*', limit: '2mb' }));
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
  const guard = assertAiRequestAllowed(req);
  if (!guard.ok) {
    res.status(guard.status).json({ error: guard.error });
    return;
  }

  const cfg = getAiConfig();
  if (!cfg.enabled) {
    res.status(503).json({
      error:
        cfg.reason === 'disabled'
          ? 'AI 思辨伴读已关闭'
          : '服务端尚未配置 AI_API_KEY',
      reason: cfg.reason || null,
      providerName: cfg.providerName,
      model: cfg.model,
    });
    return;
  }

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort({ code: 'AI_CLIENT_ABORT' });
  });

  let headersSent = false;
  const ensureSseHeaders = () => {
    if (headersSent) return;
    headersSent = true;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
  };
  const writeSse = (obj) => {
    if (res.destroyed || res.writableEnded) return;
    ensureSseHeaders();
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
  const finish = () => {
    if (res.destroyed || res.writableEnded) return;
    ensureSseHeaders();
    res.write('data: [DONE]\n\n');
    res.end();
  };

  try {
    const accessToken = extractBearerToken(req);
    const result = await handleSocraticRequest(req.body || {}, writeSse, {
      signal: controller.signal,
      req,
      accessToken,
    });
    if (result.error && !headersSent) {
      res.status(result.status || 502).json({
        code: result.code || 'AI_REQUEST_FAILED',
        error: result.error,
        ...(result.quota ? { quota: result.quota } : {}),
      });
      return;
    }
    if (result.error) {
      writeSse({ code: result.code || 'AI_REQUEST_FAILED', error: result.error });
    }
    finish();
  } catch (err) {
    const failure = normalizeAiError(err, controller.signal);
    if (!failure) {
      finish();
      return;
    }
    log('ERROR', `AI 伴读请求失败：${err?.stack || err}`);
    if (!headersSent) {
      res.status(failure.status).json({ code: failure.code, error: failure.error });
      return;
    }
    writeSse({ code: failure.code, error: failure.error });
    finish();
  }
});

app.get('/api/supabase-config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getSupabaseConfig());
});

app.get('/api/entitlements', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const accessToken = extractBearerToken(req);
    const data = await getPublicUserEntitlements({ accessToken, req });
    res.status(200).json(data);
  } catch (err) {
    res.status(502).json({ error: err?.message || '权益信息读取失败' });
  }
});

app.post('/api/redeem', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const guard = assertAiRequestAllowed(req);
  if (!guard.ok) {
    res.status(guard.status).json({ error: guard.error });
    return;
  }
  const accessToken = extractBearerToken(req);
  const code = req.body && typeof req.body === 'object' ? req.body.code : '';
  try {
    const result = await redeemEntitlementCode({ accessToken, code });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '兑换服务请求失败' });
  }
});

// 注销账号：需要服务端权限（service_role），先校验调用者的 access token
app.post('/api/account/delete', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = extractBearerToken(req);
  try {
    const result = await deleteSupabaseAccount({ accessToken: token });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '云端服务请求失败' });
  }
});

// 站长兑换码管理后台 API（口令鉴权 + 内存签名令牌）
app.get('/api/admin/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(getAdminStatus());
});

app.post('/api/admin/login', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const guard = assertAdminRequestAllowed(req, { isLogin: true, mutating: true });
  if (!guard.ok) {
    res.status(guard.status).json({ error: guard.error });
    return;
  }
  const passcode = req.body && typeof req.body === 'object' ? req.body.passcode : '';
  const result = loginAdminWithPasscode({ passcode });
  res.status(result.status).json(result.json);
});

app.get('/api/admin/codes', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const guard = assertAdminRequestAllowed(req, { mutating: false });
  if (!guard.ok) {
    res.status(guard.status).json({ error: guard.error });
    return;
  }
  const adminToken = extractBearerToken(req);
  try {
    const result = await listAdminRedemptionCodes({ adminToken });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '兑换码列表读取失败' });
  }
});

app.post('/api/admin/codes', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const guard = assertAdminRequestAllowed(req, { mutating: true });
  if (!guard.ok) {
    res.status(guard.status).json({ error: guard.error });
    return;
  }
  const adminToken = extractBearerToken(req);
  try {
    const result = await createAdminRedemptionCodes({
      adminToken,
      payload: req.body && typeof req.body === 'object' ? req.body : {},
    });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '生成兑换码失败' });
  }
});

app.all('/api/sb/*', async (req, res) => {
  // Express 的 req.params[0] 只含路径，查询串需从 originalUrl 补回（如 /token?grant_type=password）
  const qIndex = String(req.originalUrl || '').indexOf('?');
  const query = qIndex === -1 ? '' : String(req.originalUrl).slice(qIndex);
  const subpath = (req.params[0] || '') + query;
  if (!resolveSupabaseSubpath(subpath)) {
    res.status(404).json({ error: 'Not Found' });
    return;
  }
  try {
    const body =
      req.body && Buffer.isBuffer(req.body) && req.body.length ? req.body : undefined;
    const result = await proxySupabaseRequest({
      method: req.method,
      subpath,
      headers: req.headers,
      body,
    });
    Object.keys(result.headers || {}).forEach((k) => res.setHeader(k, result.headers[k]));
    res.status(result.status).send(result.body);
  } catch (err) {
    res.status(502).json({ error: err?.message || '云端服务请求失败' });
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

function listenOnce(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, HOST);
    const onError = (error) => {
      server.off('listening', onListening);
      try { server.close(); } catch {}
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
  });
}

function registerShutdown(server) {
  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    log('INFO', `收到 ${signal}，正在关闭服务`);
    server.close(() => {
      log('INFO', '服务已关闭');
      process.exit(0);
    });
    setTimeout(() => {
      log('WARN', '关闭超时，强制退出');
      process.exit(1);
    }, 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

async function startServer() {
  for (let attempt = 0; attempt < MAX_PORT_ATTEMPTS; attempt += 1) {
    const port = START_PORT + attempt;
    try {
      const server = await listenOnce(port);
      if (attempt > 0) {
        log('WARN', `端口 ${START_PORT} 被占用，已切换到 ${port}`);
      }
      printBanner(port);
      registerShutdown(server);
      return server;
    } catch (error) {
      if (error.code === 'EADDRINUSE') continue;
      log('ERROR', `启动失败：${error.message}`);
      process.exit(1);
    }
  }

  const lastPort = START_PORT + MAX_PORT_ATTEMPTS - 1;
  log('ERROR', `端口 ${START_PORT}-${lastPort} 均被占用，请设置 PORT 指定其他起始端口`);
  process.exit(1);
}

startServer().catch((error) => {
  log('ERROR', `启动失败：${error.message || error}`);
  process.exit(1);
});

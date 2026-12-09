import {
  assertAiRequestAllowed,
  getAiConfig,
  handleSocraticRequest,
} from '../lib/api-handlers.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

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
    if (!res.writableEnded) controller.abort();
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
    const result = await handleSocraticRequest(req.body || {}, writeSse, {
      signal: controller.signal,
    });
    if (result.error && !headersSent) {
      res.status(result.status || 502).json({ error: result.error });
      return;
    }
    if (result.error) writeSse({ error: result.error });
    finish();
  } catch (err) {
    const message = err?.message || 'AI 请求失败';
    if (!headersSent) {
      res.status(502).json({ error: message });
      return;
    }
    writeSse({ error: message });
    finish();
  }
}

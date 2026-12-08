import { handleSocraticRequest } from '../lib/api-handlers.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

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
}

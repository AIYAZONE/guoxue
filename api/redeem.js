import {
  assertAiRequestAllowed,
  extractBearerToken,
  redeemEntitlementCode,
} from '../lib/api-handlers.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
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
}

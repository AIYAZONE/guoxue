import {
  assertAiRequestAllowed,
  extractBearerToken,
  grantTrialAiCredits,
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
  try {
    const result = await grantTrialAiCredits({ accessToken });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '体验额度发放服务请求失败' });
  }
}

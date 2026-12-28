import { getAiConfig, getPublicAiLimits } from '../lib/api-handlers.js';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  const cfg = getAiConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    enabled: cfg.enabled,
    reason: cfg.reason || null,
    providerName: cfg.providerName,
    model: cfg.model,
    limits: getPublicAiLimits(),
  });
}

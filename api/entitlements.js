import {
  extractBearerToken,
  getPublicUserEntitlements,
} from '../lib/api-handlers.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const accessToken = extractBearerToken(req);
    const data = await getPublicUserEntitlements({ accessToken, req });
    res.status(200).json(data);
  } catch (err) {
    res.status(502).json({ error: err?.message || '权益信息读取失败' });
  }
}

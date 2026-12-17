import {
  assertAdminRequestAllowed,
  createAdminRedemptionCodes,
  extractBearerToken,
  getAdminStatus,
  listAdminRedemptionCodes,
  loginAdminWithPasscode,
} from '../lib/api-handlers.js';

function resolveAction(req) {
  const qp = req?.query?.action;
  if (qp) return String(Array.isArray(qp) ? qp[0] : qp).trim().toLowerCase();
  const path = String(req?.url || '').split('?')[0].replace(/\/+$/, '');
  if (path.endsWith('/status')) return 'status';
  if (path.endsWith('/login')) return 'login';
  if (path.endsWith('/codes')) return 'codes';
  return '';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const action = resolveAction(req);

  if (action === 'status') {
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    res.status(200).json(getAdminStatus());
    return;
  }

  if (action === 'login') {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    const guard = assertAdminRequestAllowed(req, { isLogin: true, mutating: true });
    if (!guard.ok) {
      res.status(guard.status).json({ error: guard.error });
      return;
    }
    const passcode = req.body && typeof req.body === 'object' ? req.body.passcode : '';
    const result = loginAdminWithPasscode({ passcode });
    res.status(result.status).json(result.json);
    return;
  }

  if (action === 'codes') {
    const adminToken = extractBearerToken(req);
    if (req.method === 'GET') {
      const guard = assertAdminRequestAllowed(req, { mutating: false });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.error });
        return;
      }
      const result = await listAdminRedemptionCodes({ adminToken });
      res.status(result.status).json(result.json);
      return;
    }
    if (req.method === 'POST') {
      const guard = assertAdminRequestAllowed(req, { mutating: true });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.error });
        return;
      }
      const result = await createAdminRedemptionCodes({
        adminToken,
        payload: req.body && typeof req.body === 'object' ? req.body : {},
      });
      res.status(result.status).json(result.json);
      return;
    }
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  res.status(404).json({ error: 'Not Found' });
}

import { getSupabaseConfig } from '../lib/api-handlers.js';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(getSupabaseConfig());
}

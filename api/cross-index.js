import { getCrossIndex } from '../lib/api-handlers.js';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  try {
    const index = getCrossIndex();
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.status(200).json(index);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to build cross-book index' });
  }
}

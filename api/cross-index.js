import { getCrossIndex, getCrossPassages, getCrossRelated } from '../lib/api-handlers.js';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  try {
    const query = req.query || {};

    // 按需取段落正文：/api/cross-index?ids=book:ch:para,...
    if (query.ids) {
      const ids = String(query.ids)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
      res.status(200).json({ passages: getCrossPassages(ids) });
      return;
    }

    // 服务端计算跨书相关段落：/api/cross-index?related=book:ch:para&q=关键词
    if (query.related) {
      res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
      res.status(200).json({ related: getCrossRelated(String(query.related), query.q || '') });
      return;
    }

    // 轻量索引（books + concepts + pmeta）
    const index = getCrossIndex();
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.status(200).json(index);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to build cross-book index' });
  }
}

import { proxySupabaseRequest, resolveSupabaseSubpath } from '../../lib/api-handlers.js';

// 保留原始请求体，不做 JSON 解析（Supabase 需要原样透传）
export const config = { api: { bodyParser: false } };

function extractSubpath(req) {
  const url = String(req.url || '');
  const queryIndex = url.indexOf('?');
  const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : url.slice(queryIndex);

  // Vercel 的 req.query.path 只含路径段，查询串需原样补回（如 /token?grant_type=password）
  const qp = req.query?.path;
  if (qp) {
    return '/' + (Array.isArray(qp) ? qp.join('/') : String(qp)) + query;
  }

  const marker = '/api/sb/';
  const i = pathname.indexOf(marker);
  if (i === -1) return '/' + query.replace(/^\?/, '');
  return '/' + pathname.slice(i + marker.length) + query;
}

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const subpath = extractSubpath(req);
  if (!resolveSupabaseSubpath(subpath)) {
    res.status(404).json({ error: 'Not Found' });
    return;
  }

  try {
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      body = await readRawBody(req);
    }
    const result = await proxySupabaseRequest({
      method: req.method,
      subpath,
      headers: req.headers,
      body,
    });
    Object.keys(result.headers || {}).forEach((k) => res.setHeader(k, result.headers[k]));
    res.status(result.status);
    res.send(result.body);
  } catch (err) {
    res.status(502).json({ error: err?.message || '云端服务请求失败' });
  }
}

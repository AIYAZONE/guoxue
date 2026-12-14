import { proxySupabaseRequest, resolveSupabaseSubpath } from '../lib/api-handlers.js';

// 保留原始请求体，不做 JSON 解析（Supabase 需要原样透传）
export const config = { api: { bodyParser: false } };

// 为什么放在根级 api/ 而不是 api/sb/[...path].js：
// 无框架项目里 Vercel 只把「根目录 api/」下的文件注册为函数，
// 子目录 catch-all 不会生成路由，线上所有 /api/sb/** 会直接 404。
// 因此改用根级函数 api/sb.js + vercel.json rewrite：
//   { "source": "/api/sb/:path*/", "destination": "/api/sb" }
// 注意：站点开了 trailingSlash，catch-all 的 source 必须带尾斜杠，
// 否则请求被归一成 `/api/sb/xxx/` 后永远匹配不上（线上直接 404）。
// rewrite 会把 :path* 注入查询参数（?path=auth/v1/health），原始查询串保持不变。
function extractSubpath(req) {
  const query = req.query || {};

  // 1) 经 Vercel rewrite：子路径由 :path* 注入到 query.path，
  //    并可能被 trailingSlash 归一为 `/api/sb/`，故优先取 query.path 以免误判。
  const qp = query.path;
  if (qp != null && qp !== '') {
    const sub = Array.isArray(qp) ? qp.join('/') : String(qp);
    const params = new URLSearchParams();
    Object.keys(query).forEach((k) => {
      if (k === 'path') return;
      const v = query[k];
      if (Array.isArray(v)) v.forEach((item) => params.append(k, String(item)));
      else if (v != null) params.append(k, String(v));
    });
    const qs = params.toString();
    return '/' + sub + (qs ? '?' + qs : '');
  }

  // 2) 未改写（URL 原样透传）：从 /api/sb/ 截取，查询串一并带回
  const url = String(req.url || '');
  const marker = '/api/sb/';
  const i = url.indexOf(marker);
  if (i !== -1) return '/' + url.slice(i + marker.length);

  return null;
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

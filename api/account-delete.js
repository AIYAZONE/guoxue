import { deleteSupabaseAccount } from '../lib/api-handlers.js';

// 注销账号：需要服务端权限（service_role）。
// 与 api/sb.js 同理，无框架项目里 Vercel 只注册「根目录 api/」下的函数，
// 故用根级函数 + vercel.json rewrite：
//   { "source": "/api/account/delete[/]", "destination": "/api/account-delete" }
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  try {
    const result = await deleteSupabaseAccount({ accessToken: token });
    res.status(result.status).json(result.json);
  } catch (err) {
    res.status(502).json({ error: err?.message || '云端服务请求失败' });
  }
}

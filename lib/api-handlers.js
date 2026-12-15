import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_LIMIT = 10;
const aiRateBuckets = new Map();

const AI_TIMEOUT_MESSAGES = {
  AI_CONNECT_TIMEOUT: 'AI 服务连接超时，请稍后重试',
  AI_FIRST_TOKEN_TIMEOUT: 'AI 服务迟迟未返回内容，请稍后重试',
  AI_STREAM_IDLE_TIMEOUT: 'AI 生成中断，请重试',
  AI_TOTAL_TIMEOUT: 'AI 服务响应超时，请稍后重试',
};

function readTimeoutMs(name, fallback) {
  const value = Number(String(process.env[name] ?? '').trim());
  if (!Number.isFinite(value) || value < 1000) return fallback;
  return Math.floor(value);
}

function timeoutError(code) {
  const err = new Error(AI_TIMEOUT_MESSAGES[code]);
  err.name = 'TimeoutError';
  err.code = code;
  return err;
}

export function normalizeAiError(err, signal) {
  const reason = signal?.reason || err?.reason || err;
  const code = reason?.code;

  if (code === 'AI_CLIENT_ABORT') return null;
  if (code && AI_TIMEOUT_MESSAGES[code]) {
    return { status: 504, code, error: AI_TIMEOUT_MESSAGES[code] };
  }
  if (reason?.name === 'TimeoutError' || err?.name === 'TimeoutError') {
    return {
      status: 504,
      code: 'AI_TIMEOUT',
      error: 'AI 服务响应超时，请稍后重试',
    };
  }
  return {
    status: 502,
    code: 'AI_REQUEST_FAILED',
    error: 'AI 服务暂时不可用，请稍后重试',
  };
}

export function assertAiRequestAllowed(req) {
  const host = String(req.headers?.host || '').toLowerCase();
  const originHeader = req.headers?.origin;
  const isProduction = String(process.env.NODE_ENV || '').toLowerCase() === 'production';

  if (originHeader) {
    let originHost = '';
    try {
      originHost = new URL(String(originHeader)).host.toLowerCase();
    } catch {
      return { ok: false, status: 403, error: 'Origin 头无效' };
    }
    if (!host || originHost !== host) {
      return { ok: false, status: 403, error: '跨域请求被拒绝' };
    }
  } else if (isProduction) {
    return { ok: false, status: 403, error: '缺少 Origin 头' };
  }

  const forwarded = String(req.headers?.['x-forwarded-for'] || '');
  const ip = forwarded.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (aiRateBuckets.get(ip) || []).filter((t) => now - t < AI_RATE_WINDOW_MS);

  if (aiRateBuckets.size > 1000) {
    for (const [key, times] of aiRateBuckets) {
      if (!times.some((t) => now - t < AI_RATE_WINDOW_MS)) aiRateBuckets.delete(key);
    }
  }

  if (recent.length >= AI_RATE_LIMIT) {
    aiRateBuckets.set(ip, recent);
    return { ok: false, status: 429, error: '请求过于频繁，请稍后再试' };
  }

  recent.push(now);
  aiRateBuckets.set(ip, recent);
  return { ok: true };
}

const THEMES = [
  {
    id: 'zhizhi',
    name: '知止与分寸',
    category: '立身进退',
    desc: '明白何处当止、何处当行，在取舍进退之间守住自己的目标与边界。',
    keywords: ['知止', '止于', '止', '至善', '适可', '所止', '知足'],
  },
  {
    id: 'xiushen',
    name: '修身反求',
    category: '立身之本',
    desc: '凡事从自身找原因，把修养品行当作处世与成事的根本起点。',
    keywords: ['修身', '修己', '克己', '德之不修', '服人者德', '反求诸己', '正己'],
  },
  {
    id: 'chengyi',
    name: '诚意与慎独',
    category: '心性修养',
    desc: '不自欺欺人，在无人看见、无人监督之处依然守住真实与坦荡。',
    keywords: ['诚意', '毋自欺', '慎独', '慎其独', '至诚', '诚者', '诚之', '明诚'],
  },
  {
    id: 'zhonghe',
    name: '中和与定静',
    category: '情绪心境',
    desc: '喜怒哀乐发而中节、不走极端；心安定下来，才能看清事情的本末。',
    keywords: ['中和', '中庸', '未发', '已发', '定而后能静', '心不在焉', '正心', '平淡', '静'],
  },
  {
    id: 'gewu',
    name: '格物与明理',
    category: '求知辨析',
    desc: '从具体事物和细微征兆入手，博学、审问、慎思、明辨，看透事物规律。',
    keywords: ['格物', '致知', '博学', '审问', '明辨', '察', '鉴', '神骨', '气色'],
  },
  {
    id: 'yili',
    name: '义利与取舍',
    category: '价值尺度',
    desc: '在利益、欲望和长远道义之间做出抉择，重道义而不为眼前私利所困。',
    keywords: ['以义为利', '重义轻利', '德者本', '财者末', '见利', '嗜利', '义利', '廉', '寡欲'],
  },
  {
    id: 'yongshi',
    name: '审势与知机',
    category: '处世智略',
    desc: '看清时局变化与所处位置，顺势而为却不倚势傲物，常怀居安思危之心。',
    keywords: ['用势', '势无常', '势略', '时宜', '机', '权势', '居安思危', '持盈'],
  },
  {
    id: 'gangrou',
    name: '刚柔与权变',
    category: '处世智略',
    desc: '原则常道与灵活变通相辅相成，懂得刚柔并济、以柔克刚的处事分寸。',
    keywords: ['刚柔', '反经', '经权', '变通', '强哉矫', '奇正', '以正化奇', '柔弱'],
  },
  {
    id: 'zhiren',
    name: '知人与识微',
    category: '识人用人',
    desc: '通过言行、神情与细微之处观察一个人，用人先察其品行与心术。',
    keywords: ['识人', '知人', '神骨', '情态', '气色', '任贤', '求人之志', '察其德'],
  },
  {
    id: 'qiantui',
    name: '谦退与不争',
    category: '处世境界',
    desc: '盛满招损、虚怀能容，功成不自居，以谦逊沉稳长保平顺。',
    keywords: ['辞让', '好誉', '谦', '不居', '满', '素位', '不矜', '示愚', '不争'],
  },
  {
    id: 'neyan',
    name: '谨言与敏行',
    category: '言行修养',
    desc: '少说空话、慎出锋芒，把功夫下在实干与言行一致上。',
    keywords: ['讷言', '言', '辩', '声音', '慎言', '沉默', '辞尽锋出', '敏于行'],
  },
  {
    id: 'shiyuan',
    name: '处逆与释怨',
    category: '逆境心态',
    desc: '把困境当作磨砺，不沉溺旧怨，以平稳心态应对顺逆起伏。',
    keywords: ['蹇', '患难', '释怨', '旧恶', '怨', '忍辱', '和而弗争'],
  },
  {
    id: 'daode',
    name: '道德仁义',
    category: '核心义理',
    desc: '关于道、德、仁、义、礼与自然规律的根本讨论，贯穿诸家经典。',
    keywords: ['道', '德', '仁', '义', '礼', '五伦', '达道', '明德', '自然'],
  },
];

let cachedIndex = null;
let cachedBooksMtime = 0;

function stripRubyAndHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<rt>[\s\S]*?<\/rt>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePara(chapter, idx) {
  const r = chapter.reading || {};
  const rp = (r.paragraphs && r.paragraphs[idx]) || {};
  const tr = rp.translation || (r.translations && r.translations[idx]) || '';
  const notes = rp.notes || (r.notes && r.notes[idx]) || '';
  const insight = rp.insight || '';
  const question = rp.question || '';
  return { tr, notes, insight, question };
}

function matchThemes(haystack) {
  const hits = [];
  for (const c of THEMES) {
    let score = 0;
    for (const kw of c.keywords) {
      if (!kw) continue;
      if (haystack.includes(kw)) {
        score += kw.length >= 2 ? 3 : 1;
      }
    }
    if (score >= 2) {
      hits.push({ id: c.id, score });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 4).map((h) => h.id);
}

export function getCrossIndex() {
  const booksPath = path.join(ROOT_DIR, 'books.json');
  const mtime = fs.existsSync(booksPath) ? fs.statSync(booksPath).mtimeMs : 0;
  if (cachedIndex && cachedBooksMtime === mtime) return cachedIndex;

  const booksRaw = fs.readFileSync(booksPath, 'utf8');
  const books = JSON.parse(booksRaw);

  const passages = [];
  const themeStats = {};
  for (const c of THEMES) {
    themeStats[c.id] = {
      id: c.id,
      name: c.name,
      category: c.category,
      desc: c.desc,
      keywords: c.keywords,
      bookKeys: new Set(),
      passageIds: [],
    };
  }

  for (const b of books) {
    const dataPath = path.join(ROOT_DIR, b.key, 'data.json');
    if (!fs.existsSync(dataPath)) continue;
    const bookData = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const chapters = bookData.chapters || [];

    for (const ch of chapters) {
      const paras = ch.paras || [];
      for (let i = 0; i < paras.length; i++) {
        const text = stripRubyAndHtml(paras[i]);
        if (!text) continue;
        const { tr, notes, insight, question } = normalizePara(ch, i);
        const haystack = `${ch.label || ''} ${text} ${tr} ${insight}`;
        const matched = matchThemes(haystack);

        const pid = `${b.key}:${ch.n}:${i}`;
        passages.push({
          id: pid,
          bookKey: b.key,
          bookName: b.book,
          cat: b.cat || '',
          chapterN: ch.n,
          chapterLabel: ch.label || ch.title || `第${ch.n}章`,
          paraIndex: i,
          text,
          translation: tr || '',
          notes: notes || '',
          insight: insight || '',
          question: question || '',
          concepts: matched,
        });

        for (const cid of matched) {
          const st = themeStats[cid];
          if (st) {
            st.bookKeys.add(b.key);
            if (st.passageIds.length < 40) st.passageIds.push(pid);
          }
        }
      }
    }
  }

  const concepts = THEMES.map((c) => {
    const st = themeStats[c.id];
    return {
      id: st.id,
      name: st.name,
      category: st.category,
      desc: st.desc,
      keywords: st.keywords.slice(0, 6),
      books: Array.from(st.bookKeys),
      passageIds: st.passageIds,
    };
  }).filter((c) => c.passageIds.length > 0);

  cachedIndex = {
    generatedAt: new Date().toISOString(),
    books: books.map((b) => ({
      key: b.key,
      book: b.book,
      cat: b.cat,
      total: b.total,
      subtitle: b.subtitle,
    })),
    concepts,
    passages,
  };
  cachedBooksMtime = mtime;

  return cachedIndex;
}

export function getAiConfig() {
  const envEnabled = String(process.env.AI_ENABLED ?? 'false').trim().toLowerCase();
  const enabled = ['true', '1', 'yes', 'on'].includes(envEnabled);
  const apiKey = String(process.env.AI_API_KEY || '').trim();
  const baseUrl = String(
    process.env.AI_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4'
  ).trim();
  const model = String(process.env.AI_MODEL || 'deepseek-flash').trim();
  const providerName = String(
    process.env.AI_PROVIDER_NAME ||
      (baseUrl.includes('bigmodel.cn')
        ? '智谱清言'
        : baseUrl.includes('siliconflow')
          ? '硅基流动'
          : baseUrl.includes('deepseek')
            ? 'DeepSeek'
            : baseUrl.includes('dashscope')
              ? '通义千问'
              : 'AI 伴读')
  ).trim();

  if (!enabled) {
    return {
      enabled: false,
      reason: 'disabled',
      providerName,
      model,
    };
  }

  if (!apiKey) {
    return {
      enabled: false,
      reason: 'unconfigured',
      providerName,
      model,
    };
  }

  return {
    enabled: true,
    providerName,
    model,
    baseUrl,
  };
}

function buildSocraticSystemPrompt(payload) {
  const mode = payload.mode || 'probe';
  const related = Array.isArray(payload.relatedPassages) ? payload.relatedPassages : [];
  const bookNames = getCrossIndex().books.map((b) => `《${b.book}》`).join('');
  const relatedText = related.length
    ? related
        .slice(0, 4)
        .map(
          (r, idx) =>
            `${idx + 1}. 《${r.bookName}·${r.chapterLabel}》：「${r.text}」${r.translation ? `（译：${r.translation.slice(0, 80)}）` : ''}`
        )
        .join('\n')
    : `（暂无指定他书摘录，可结合${bookNames || '站内典籍'}展开对照）`;

  const modeRules = {
    probe:
      '【当前模式：启发提问】不要直接给出结论或重复原文翻译，提出 1-2 个贴近现实的追问帮助读者想透。',
    cross:
      '【当前模式：跨书对照】结合他书相关句段对比异同，点出相通之处并留一个思考题。',
    quiz:
      '【当前模式：情境自测】设计一个贴近现实的两难问题请读者思考，先不直接公布唯一答案。',
    apply:
      '【当前模式：生活印证】指出日常场景中的常见误区，给出一个可试行的小方法。',
  };

  return [
    `你是「国学经典共读」的伴读助手，熟悉站内收录的${bookNames || '经典著作'}。`,
    '你的职责是辅助思考与跨书对照，语言简洁平实，每次回复控制在 160–300 字左右。',
    modeRules[mode] || modeRules.probe,
    '',
    `【当前章节】《${payload.bookName || ''}》${payload.chapterLabel || ''}`,
    `【当前经文】${payload.paraText || ''}`,
    payload.translation ? `【白话译文】${payload.translation}` : '',
    payload.insight ? `【本段要义】${payload.insight}` : '',
    '【站内相关原文】',
    relatedText,
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------- supabase ----
// 同源反代：浏览器只访问本站 /api/sb/*，由服务端转发到 Supabase，
// 规避 supabase.co 在大陆的域名阻断。浏览器侧不感知真实上游地址。
export const SUPABASE_PROXY_PREFIXES = ['/auth/v1/', '/rest/v1/'];

const SUPABASE_FORWARD_HEADERS = [
  'accept',
  'content-type',
  'apikey',
  'authorization',
  'prefer',
  'x-client-info',
  'accept-profile',
  'content-profile',
  'range',
  'x-supabase-api-version',
];

// fetch 已自动解压，长度由运行时重算，这些头必须剔除，否则响应体会损坏
const SUPABASE_STRIP_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
]);

export function getSupabaseOrigin() {
  return String(process.env.SUPABASE_ORIGIN || '').trim().replace(/\/+$/, '');
}

export function getSupabaseConfig() {
  return {
    url: '/api/sb',
    anonKey: String(process.env.SUPABASE_ANON_KEY || '').trim(),
  };
}

// 服务端最高权限密钥：仅在「注销账号」删除 auth.users 时使用，绝不下发到浏览器
export function getSupabaseServiceKey() {
  return String(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || ''
  ).trim();
}

// 注销账号：先用调用者的 access token 校验身份，再用 service_role 删除该用户。
// sync_records 外键为 on delete cascade，会随 auth.users 一并删除。
export async function deleteSupabaseAccount({ accessToken }) {
  const origin = getSupabaseOrigin();
  if (!origin) {
    return { status: 503, json: { error: '云端同步未配置' } };
  }

  const token = String(accessToken || '').trim();
  if (!token) return { status: 401, json: { error: '请先登录' } };

  const serviceKey = getSupabaseServiceKey();
  if (!serviceKey) {
    return {
      status: 503,
      json: { error: '服务端未配置 SUPABASE_SERVICE_ROLE_KEY，暂不支持注销账号' },
    };
  }

  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();

  // 1) 校验调用者身份，拿到 user id（service_role 不会替调用者鉴权，必须先自查）
  let userId = '';
  try {
    const who = await fetch(origin + '/auth/v1/user', {
      headers: { apikey: anonKey, authorization: `Bearer ${token}` },
    });
    if (!who.ok) return { status: 401, json: { error: '登录状态已失效，请重新登录' } };
    const user = await who.json().catch(() => null);
    userId = user && user.id ? String(user.id) : '';
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }
  if (!userId) return { status: 401, json: { error: '登录状态已失效，请重新登录' } };

  // 2) 以 service_role 删除该用户
  try {
    const del = await fetch(origin + '/auth/v1/admin/users/' + encodeURIComponent(userId), {
      method: 'DELETE',
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    });
    if (del.status === 404) return { status: 200, json: { ok: true } }; // 已不存在，视为成功
    if (!del.ok) {
      const detail = await del.json().catch(() => null);
      return {
        status: del.status,
        json: { error: (detail && (detail.msg || detail.message)) || '注销失败，请稍后重试' },
      };
    }
    return { status: 200, json: { ok: true } };
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }
}

// 归一化并白名单校验子路径，返回 `/auth/v1/...`（含 query）或 null
export function resolveSupabaseSubpath(raw) {
  let value = String(raw == null ? '' : raw).trim();
  if (!value) return null;
  if (value[0] !== '/') value = '/' + value;

  const qIndex = value.indexOf('?');
  const pathPart = qIndex === -1 ? value : value.slice(0, qIndex);
  const queryPart = qIndex === -1 ? '' : value.slice(qIndex);

  const normalized = pathPart.replace(/\/{2,}/g, '/');
  if (normalized.includes('/../') || normalized.endsWith('/..')) return null;

  const allowed = SUPABASE_PROXY_PREFIXES.some((p) => normalized.startsWith(p));
  return allowed ? normalized + queryPart : null;
}

export async function proxySupabaseRequest({ method, subpath, headers, body }) {
  const normalized = resolveSupabaseSubpath(subpath);
  const jsonHeader = { 'content-type': 'application/json; charset=utf-8' };
  if (!normalized) {
    return { status: 404, headers: jsonHeader, body: Buffer.from(JSON.stringify({ error: 'Not Found' })) };
  }

  const origin = getSupabaseOrigin();
  if (!origin) {
    return {
      status: 503,
      headers: jsonHeader,
      body: Buffer.from(JSON.stringify({ error: '云端同步未配置' })),
    };
  }

  const fwd = new Headers();
  for (const name of SUPABASE_FORWARD_HEADERS) {
    const v = headers?.[name];
    if (v != null && v !== '') fwd.set(name, Array.isArray(v) ? v.join(', ') : String(v));
  }

  const upperMethod = String(method || 'GET').toUpperCase();
  const init = { method: upperMethod, headers: fwd, redirect: 'manual' };
  if (body && body.length && upperMethod !== 'GET' && upperMethod !== 'HEAD') {
    init.body = body;
  }

  let upstream;
  try {
    upstream = await fetch(origin + normalized, init);
  } catch (err) {
    return {
      status: 502,
      headers: jsonHeader,
      body: Buffer.from(JSON.stringify({ error: `云端服务不可达：${err?.message || err}` })),
    };
  }

  const outHeaders = {};
  upstream.headers.forEach((value, name) => {
    if (SUPABASE_STRIP_RESPONSE_HEADERS.has(name.toLowerCase())) return;
    outHeaders[name] = value;
  });

  const outBody = Buffer.from(await upstream.arrayBuffer());
  return { status: upstream.status, headers: outHeaders, body: outBody };
}

export async function handleSocraticRequest(payload, writeSse, options = {}) {
  const { signal } = options;
  const cfg = getAiConfig();
  if (!cfg.enabled) {
    return {
      status: 503,
      error:
        cfg.reason === 'disabled'
          ? 'AI 思辨伴读已通过环境变量关闭（当前为纯本地深读模式）'
          : '服务端尚未配置 AI_API_KEY，请在 Vercel 或环境变量中配置后启用',
    };
  }

  const apiKey = String(process.env.AI_API_KEY || '').trim();
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const systemPrompt = buildSocraticSystemPrompt(payload || {});
  const history = Array.isArray(payload?.history) ? payload.history.slice(-8) : [];
  const userMessage = String(payload?.userMessage || '').trim() || '请就这一段对我做一次启发式追问。';

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 1500) })),
    { role: 'user', content: userMessage.slice(0, 1500) },
  ];

  const totalMs = readTimeoutMs('AI_TOTAL_TIMEOUT_MS', 120_000);
  const connectMs = Math.min(readTimeoutMs('AI_CONNECT_TIMEOUT_MS', 30_000), totalMs);
  const firstTokenMs = Math.min(readTimeoutMs('AI_FIRST_TOKEN_TIMEOUT_MS', 60_000), totalMs);
  const idleMs = Math.min(readTimeoutMs('AI_STREAM_IDLE_TIMEOUT_MS', 20_000), totalMs);

  const controller = new AbortController();
  let activityTimer = null;
  const totalTimer = setTimeout(() => controller.abort(timeoutError('AI_TOTAL_TIMEOUT')), totalMs);
  const clearTimers = () => {
    if (activityTimer) clearTimeout(activityTimer);
    clearTimeout(totalTimer);
  };
  const armActivityTimer = (ms, code) => {
    if (activityTimer) clearTimeout(activityTimer);
    if (ms <= 0) return;
    activityTimer = setTimeout(() => controller.abort(timeoutError(code)), ms);
  };

  const onClientAbort = () => controller.abort({ code: 'AI_CLIENT_ABORT' });
  if (signal) {
    if (signal.aborted) onClientAbort();
    else signal.addEventListener('abort', onClientAbort, { once: true });
  }

  let upstream;
  try {
    armActivityTimer(connectMs, 'AI_CONNECT_TIMEOUT');

    const requestBody = {
      model: cfg.model,
      messages,
      stream: true,
      temperature: 0.7,
    };

    upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      console.warn(`[socratic] upstream HTTP ${upstream.status}: ${errText.slice(0, 180)}`);
      const status = upstream.status;
      return {
        status,
        code: 'AI_UPSTREAM_ERROR',
        error:
          status === 429
            ? 'AI 服务请求过于频繁，请稍后再试'
            : status === 401 || status === 403
              ? 'AI 服务鉴权失败，请联系管理员'
              : status >= 500
                ? 'AI 服务暂时不可用，请稍后重试'
                : 'AI 服务拒绝了本次请求，请稍后重试',
      };
    }

    const contentType = upstream.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !upstream.body) {
      const json = await upstream.json().catch(() => null);
      const fullText = json?.choices?.[0]?.message?.content || '';
      if (fullText) writeSse({ delta: fullText });
      return { status: 200, streamed: true };
    }

    armActivityTimer(firstTokenMs, 'AI_FIRST_TOKEN_TIMEOUT');

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        armActivityTimer(idleMs, 'AI_STREAM_IDLE_TIMEOUT');
        try {
          const parsed = JSON.parse(dataStr);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            writeSse({ delta });
          }
        } catch {
          // ignore partial keepalive chunks
        }
      }
    }

    return { status: 200, streamed: true };
  } catch (err) {
    const normalized = normalizeAiError(err, controller.signal);
    return normalized || { status: 200, clientAborted: true };
  } finally {
    clearTimers();
    if (signal) signal.removeEventListener('abort', onClientAbort);
  }
}

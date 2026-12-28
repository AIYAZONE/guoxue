import crypto from 'node:crypto';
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

// 每个母题每本书最多收录的段落数（按书配额，保证长短经等大书不被先扫描的书挤占）
const CONCEPT_BOOK_QUOTA = 8;

// 「相关原文」义理词共现兜底（与前端原逻辑一致）
const RELATED_KEYWORDS = [
  '知止', '修身', '诚意', '慎独', '中和', '正心', '格物', '致知', '义利',
  '刚柔', '用势', '识人', '神骨', '气色', '谦', '讷言', '释怨', '道德',
  '仁义', '知足', '无为', '自然',
];

let cachedCorpus = null;
let cachedCorpusMtime = 0;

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

// 全量语料（含段落正文）仅在服务端缓存，用于按需取正文与「相关原文」计算
function buildCrossCorpus() {
  const booksPath = path.join(ROOT_DIR, 'books.json');
  const mtime = fs.existsSync(booksPath) ? fs.statSync(booksPath).mtimeMs : 0;
  if (cachedCorpus && cachedCorpusMtime === mtime) return cachedCorpus;

  const booksRaw = fs.readFileSync(booksPath, 'utf8');
  const books = JSON.parse(booksRaw);

  const passages = [];
  const pmeta = {};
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
      bookCounts: {},
      count: 0,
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
        const { tr, insight, question } = normalizePara(ch, i);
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
          insight: insight || '',
          question: question || '',
          concepts: matched,
        });

        if (matched.length) pmeta[pid] = matched;

        for (const cid of matched) {
          const st = themeStats[cid];
          if (!st) continue;
          st.bookKeys.add(b.key);
          st.count += 1;
          // 按书配额：每本书各取前 N 条，保证各书公平出现
          const used = st.bookCounts[b.key] || 0;
          if (used < CONCEPT_BOOK_QUOTA) {
            st.passageIds.push(pid);
            st.bookCounts[b.key] = used + 1;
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
      count: st.count,
      passageIds: st.passageIds,
    };
  }).filter((c) => c.passageIds.length > 0);

  cachedCorpus = {
    generatedAt: new Date().toISOString(),
    books: books.map((b) => ({
      key: b.key,
      book: b.book,
      cat: b.cat,
      total: b.total,
      subtitle: b.subtitle,
    })),
    concepts,
    pmeta,
    passages,
  };
  cachedCorpusMtime = mtime;

  return cachedCorpus;
}

// 轻量索引：只含 books + concepts + pmeta（不含段落正文），首屏载荷从 ~1MB 降到几十 KB
export function getCrossIndex() {
  const corpus = buildCrossCorpus();
  return {
    generatedAt: corpus.generatedAt,
    books: corpus.books,
    concepts: corpus.concepts,
    pmeta: corpus.pmeta,
  };
}

// 按需取段落正文（专题页清单、「相关原文」跳读等）
export function getCrossPassages(ids) {
  const corpus = buildCrossCorpus();
  const set = new Set(ids || []);
  if (!set.size) return [];
  return corpus.passages.filter((p) => set.has(p.id));
}

// 服务端计算跨书相关段落（替代前端全量扫描），返回带正文的段落
export function getCrossRelated(pid, query) {
  const corpus = buildCrossCorpus();
  const passages = corpus.passages;
  const targetId = String(pid || '');
  const bookKey = targetId.split(':')[0];
  let cur = null;
  for (const p of passages) {
    if (p.id === targetId) { cur = p; break; }
  }
  const concepts = cur ? cur.concepts : [];
  const curText = cur ? `${cur.text} ${cur.insight}` : (query || '');
  const q = String(query || '').trim();

  const scored = [];
  for (const p of passages) {
    if (p.id === targetId) continue;

    if (q) {
      const hay = `${p.text} ${p.translation} ${p.insight} ${p.bookName} ${p.chapterLabel}`;
      if (!hay.includes(q)) continue;
      scored.push({ p, score: p.bookKey !== bookKey ? 10 : 6, shared: p.concepts });
      continue;
    }

    const shared = concepts.filter((cid) => p.concepts.includes(cid));
    let termScore = 0;
    const pText = `${p.text} ${p.insight}`;
    for (const kw of RELATED_KEYWORDS) {
      if (curText.includes(kw) && pText.includes(kw)) termScore += 3;
    }
    if (!shared.length && termScore === 0) continue;

    let score = shared.length * 4 + termScore;
    if (p.bookKey !== bookKey) score += 5;
    if (p.insight) score += 1;
    scored.push({ p, score, shared });
  }

  scored.sort((a, b) => b.score - a.score);

  const out = [];
  const perBook = {};
  for (let m = 0; m < scored.length && out.length < 10; m++) {
    const item = scored[m];
    if (!q) {
      perBook[item.p.bookKey] = (perBook[item.p.bookKey] || 0) + 1;
      if (perBook[item.p.bookKey] > 2) continue;
    }
    out.push({ ...item.p, score: item.score, shared: item.shared });
  }
  return out;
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
    scenario:
      '【当前模式：职场推演】面向职场与团队管理语境，拆解这段经文在识人用人、决策分寸或带队协同中的实战启发，指出 1 个常见误区与 1 条可执行做法，并留 1 个自省问题。',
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

  // 已打开的旧版标签页不会随发布刷新。仅丢弃其推断的 AI 墓碑，
  // 不拒绝同批普通笔记，也不改变其他 Supabase 接口。
  if (upperMethod === 'POST' && /^\/rest\/v1\/sync_records\/?(?:\?|$)/.test(normalized) && init.body) {
    let parsed;
    try { parsed = JSON.parse(Buffer.from(init.body).toString('utf8')); }
    catch { return { status: 400, headers: jsonHeader, body: Buffer.from(JSON.stringify({ error: 'Invalid sync JSON' })) }; }
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const safe = rows.filter((row) => !(row?.kind === 'ai_chat' && row.deleted === true &&
      row.payload?.deleteIntent !== 'explicit-ai-delete-v1'));
    if (!safe.length && rows.length) return { status: 201, headers: {}, body: Buffer.alloc(0) };
    if (safe.length !== rows.length) init.body = JSON.stringify(Array.isArray(parsed) ? safe : safe[0]);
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

// ---------------------------------------------------------- entitlements & quota ----
const PLAN_LABELS = {
  free: '基础共读版（永久免费）',
  pro: '修身智囊 Pro',
  lifetime: '修身智囊 终身版',
};

const aiUsageMemory = new Map();

function readIntEnv(name, fallback, min = 0) {
  const raw = String(process.env[name] ?? '').trim();
  if (!raw) return fallback;
  const val = Number(raw);
  if (!Number.isFinite(val) || val < min) return fallback;
  return Math.floor(val);
}

function getBeijingDateKey() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function extractBearerToken(req) {
  const raw = String(req?.headers?.authorization || '');
  return raw.replace(/^Bearer\s+/i, '').trim();
}

function getClientIp(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '');
  return forwarded.split(',')[0].trim() || req?.socket?.remoteAddress || 'unknown';
}

function getDailyAiLimit(plan) {
  if (plan === 'pro' || plan === 'lifetime') {
    return readIntEnv('AI_DAILY_PRO_LIMIT', 100, 0);
  }
  return readIntEnv('AI_DAILY_FREE_LIMIT', 5, 0);
}

// 免费档一次性 Pro 体验额度：每个账号仅可领取一次（默认 3 次；设为 0 关闭该功能）
function getTrialGrantLimit() {
  return readIntEnv('AI_TRIAL_GRANT_LIMIT', 3, 0);
}

// 供前端「权益清单」动态展示各档每日 AI 额度（0 表示不限次），与系统环境变量同步
export function getPublicAiLimits() {
  return {
    free: getDailyAiLimit('free'),
    pro: getDailyAiLimit('pro'),
    trial: getTrialGrantLimit(),
  };
}

function isMissingRelation(status, bodyText) {
  if (status === 404) return true;
  const s = String(bodyText || '');
  return s.includes('PGRST205') || s.includes('42P01') || s.includes('does not exist');
}

async function resolveSupabaseUser(accessToken) {
  const origin = getSupabaseOrigin();
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const token = String(accessToken || '').trim();
  if (!origin || !anonKey) return { ok: false, configured: false, reason: 'unconfigured' };
  if (!token) return { ok: false, configured: true, reason: 'anonymous' };

  try {
    const resp = await fetch(origin + '/auth/v1/user', {
      headers: { apikey: anonKey, authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return { ok: false, configured: true, reason: 'invalid_token' };
    const user = await resp.json().catch(() => null);
    const userId = user && user.id ? String(user.id) : '';
    if (!userId) return { ok: false, configured: true, reason: 'invalid_token' };
    return { ok: true, configured: true, userId, email: String(user.email || '') };
  } catch (err) {
    return { ok: false, configured: true, reason: 'network_error', error: err?.message || String(err) };
  }
}

async function fetchEntitlementRow({ origin, userId, accessToken, serviceKey, anonKey }) {
  const authKey = serviceKey || anonKey;
  const authBearer = serviceKey || accessToken;
  if (!origin || !authKey || !authBearer || !userId) return { row: null, tableMissing: false };

  const runQuery = (select) =>
    fetch(
      `${origin}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(userId)}&select=${select}`,
      {
        headers: {
          apikey: authKey,
          authorization: `Bearer ${authBearer}`,
          accept: 'application/json',
        },
      }
    );

  try {
    // 优先读取含 trial_granted（0003 迁移）；若该列不存在则回退到基础列，避免误判为「表不存在」
    let resp = await runQuery('plan,ai_credits,expires_at,source,updated_at,trial_granted');
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      const columnMissing = /trial_granted/.test(txt) || /column\b.*does not exist/i.test(txt);
      if (!columnMissing) return { row: null, tableMissing: isMissingRelation(resp.status, txt) };
      resp = await runQuery('plan,ai_credits,expires_at,source,updated_at');
      if (!resp.ok) {
        const txt2 = await resp.text().catch(() => '');
        return { row: null, tableMissing: isMissingRelation(resp.status, txt2) };
      }
    }
    const rows = await resp.json().catch(() => []);
    return { row: Array.isArray(rows) && rows[0] ? rows[0] : null, tableMissing: false };
  } catch {
    return { row: null, tableMissing: false };
  }
}

function normalizeEntitlementRow(row) {
  if (!row) return { plan: 'free', aiCredits: 0, expiresAt: null, expired: false, trialGranted: false };
  const rawPlan = ['free', 'pro', 'lifetime'].includes(row.plan) ? row.plan : 'free';
  const aiCredits = Math.max(0, Number(row.ai_credits) || 0);
  const expiresAt = row.expires_at ? String(row.expires_at) : null;
  const trialGranted = Boolean(row.trial_granted);
  let plan = rawPlan;
  let expired = false;
  if (rawPlan === 'pro' && expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      plan = 'free';
      expired = true;
    }
  }
  return { plan, aiCredits, expiresAt, expired, trialGranted };
}

function readMemoryUsage(userKey, dateKey) {
  if (aiUsageMemory.size > 4000) {
    for (const [k] of aiUsageMemory) {
      if (!k.endsWith(`:${dateKey}`)) aiUsageMemory.delete(k);
    }
  }
  return aiUsageMemory.get(`${userKey}:${dateKey}`) || 0;
}

function writeMemoryUsage(userKey, dateKey, count) {
  aiUsageMemory.set(`${userKey}:${dateKey}`, count);
}

async function fetchDailyUsage({ origin, serviceKey, userKey, dateKey }) {
  if (!origin || !serviceKey) {
    return { usedToday: readMemoryUsage(userKey, dateKey), persistent: false };
  }
  try {
    const resp = await fetch(
      `${origin}/rest/v1/ai_usage_daily?user_key=eq.${encodeURIComponent(userKey)}&usage_date=eq.${encodeURIComponent(dateKey)}&select=used_count`,
      {
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          accept: 'application/json',
        },
      }
    );
    if (!resp.ok) {
      return { usedToday: readMemoryUsage(userKey, dateKey), persistent: false };
    }
    const rows = await resp.json().catch(() => []);
    const count = Array.isArray(rows) && rows[0] ? Math.max(0, Number(rows[0].used_count) || 0) : 0;
    return { usedToday: count, persistent: true };
  } catch {
    return { usedToday: readMemoryUsage(userKey, dateKey), persistent: false };
  }
}

async function persistDailyUsage({ origin, serviceKey, userKey, dateKey, nextCount }) {
  writeMemoryUsage(userKey, dateKey, nextCount);
  if (!origin || !serviceKey) return;
  try {
    await fetch(`${origin}/rest/v1/ai_usage_daily?on_conflict=user_key,usage_date`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        user_key: userKey,
        usage_date: dateKey,
        used_count: nextCount,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch {
    // 降级留在内存计数，不阻断用户伴读
  }
}

async function decrementAiCredit({ origin, serviceKey, userId, currentCredits }) {
  if (!origin || !serviceKey || !userId || currentCredits <= 0) return false;
  try {
    const resp = await fetch(
      `${origin}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(userId)}&ai_credits=eq.${currentCredits}`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          'content-type': 'application/json',
          prefer: 'return=representation',
        },
        body: JSON.stringify({
          ai_credits: currentCredits - 1,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!resp.ok) return false;
    const rows = await resp.json().catch(() => []);
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

function formatEntitlementPayload({
  plan,
  aiCredits,
  expiresAt,
  expired,
  usedToday,
  authenticated,
  configured,
  redeemAvailable,
  trialGranted,
}) {
  const dailyLimit = getDailyAiLimit(plan);
  const unlimited = dailyLimit === 0;
  const remainingToday = unlimited ? null : Math.max(0, dailyLimit - usedToday);
  const remainingTotal = unlimited ? null : remainingToday + aiCredits;
  const isPro = plan === 'pro' || plan === 'lifetime';
  return {
    plan,
    planLabel: PLAN_LABELS[plan] || PLAN_LABELS.free,
    isPro,
    canUseProFeatures: isPro,
    aiCredits,
    expiresAt,
    expired: Boolean(expired),
    dailyLimit,
    unlimited,
    usedToday,
    remainingToday,
    remainingTotal,
    authenticated,
    configured,
    redeemAvailable,
    trialGranted: Boolean(trialGranted),
  };
}

export async function getUserEntitlements({ accessToken, req } = {}) {
  const origin = getSupabaseOrigin();
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = getSupabaseServiceKey();
  const configured = Boolean(origin && anonKey);
  const redeemAvailable = Boolean(origin && anonKey && serviceKey);
  const dateKey = getBeijingDateKey();

  const auth = await resolveSupabaseUser(accessToken);
  const authenticated = Boolean(auth.ok && auth.userId);
  const userKey = authenticated ? `user:${auth.userId}` : `ip:${getClientIp(req)}`;

  const { row } = authenticated
    ? await fetchEntitlementRow({
        origin,
        userId: auth.userId,
        accessToken,
        serviceKey,
        anonKey,
      })
    : { row: null };

  const normalized = normalizeEntitlementRow(row);
  const usage = await fetchDailyUsage({ origin, serviceKey, userKey, dateKey });

  return {
    ...formatEntitlementPayload({
      plan: normalized.plan,
      aiCredits: normalized.aiCredits,
      expiresAt: normalized.expiresAt,
      expired: normalized.expired,
      usedToday: usage.usedToday,
      authenticated,
      configured,
      redeemAvailable,
      trialGranted: normalized.trialGranted,
    }),
    _internal: {
      origin,
      serviceKey,
      userId: auth.userId || '',
      userKey,
      dateKey,
    },
  };
}

function buildPublicQuota(ent) {
  const { _internal, ...pub } = ent;
  return pub;
}

export async function getPublicUserEntitlements(options = {}) {
  const ent = await getUserEntitlements(options);
  return buildPublicQuota(ent);
}

async function consumeAiQuotaFromState(ent) {
  const { _internal } = ent;
  if (ent.unlimited) return buildPublicQuota(ent);

  if (ent.remainingToday > 0) {
    const nextUsed = ent.usedToday + 1;
    await persistDailyUsage({
      origin: _internal.origin,
      serviceKey: _internal.serviceKey,
      userKey: _internal.userKey,
      dateKey: _internal.dateKey,
      nextCount: nextUsed,
    });
    return formatEntitlementPayload({
      plan: ent.plan,
      aiCredits: ent.aiCredits,
      expiresAt: ent.expiresAt,
      expired: ent.expired,
      usedToday: nextUsed,
      authenticated: ent.authenticated,
      configured: ent.configured,
      redeemAvailable: ent.redeemAvailable,
      trialGranted: ent.trialGranted,
    });
  }

  if (ent.authenticated && ent.aiCredits > 0) {
    const ok = await decrementAiCredit({
      origin: _internal.origin,
      serviceKey: _internal.serviceKey,
      userId: _internal.userId,
      currentCredits: ent.aiCredits,
    });
    if (ok) {
      return formatEntitlementPayload({
        plan: ent.plan,
        aiCredits: ent.aiCredits - 1,
        expiresAt: ent.expiresAt,
        expired: ent.expired,
        usedToday: ent.usedToday,
        authenticated: ent.authenticated,
        configured: ent.configured,
        redeemAvailable: ent.redeemAvailable,
        trialGranted: ent.trialGranted,
      });
    }
  }

  return buildPublicQuota(ent);
}

export async function redeemEntitlementCode({ accessToken, code }) {
  const origin = getSupabaseOrigin();
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = getSupabaseServiceKey();
  if (!origin || !anonKey) {
    return { status: 503, json: { error: '云端账号服务尚未配置，暂无法核销兑换码' } };
  }
  if (!serviceKey) {
    return {
      status: 503,
      json: { error: '服务端未配置 SUPABASE_SERVICE_ROLE_KEY，暂无法核销兑换码' },
    };
  }

  const auth = await resolveSupabaseUser(accessToken);
  if (!auth.ok || !auth.userId) {
    return { status: 401, json: { error: '请先登录账号后再兑换权益' } };
  }

  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode || !/^[A-Z0-9_-]{4,40}$/.test(cleanCode)) {
    return { status: 400, json: { error: '请输入有效的兑换码（4–40 位字母、数字或短横线）' } };
  }

  let codeRow = null;
  try {
    const lookup = await fetch(
      `${origin}/rest/v1/redemption_codes?code=eq.${encodeURIComponent(cleanCode)}&select=code,plan,duration_days,ai_credits,max_uses,used_count,note,expires_at`,
      {
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          accept: 'application/json',
        },
      }
    );
    if (!lookup.ok) {
      const errTxt = await lookup.text().catch(() => '');
      if (isMissingRelation(lookup.status, errTxt)) {
        return {
          status: 503,
          json: { error: '数据库尚未执行 0002_entitlements.sql 迁移，请先在 Supabase 建表' },
        };
      }
      return { status: 502, json: { error: '兑换码校验失败，请稍后重试' } };
    }
    const rows = await lookup.json().catch(() => []);
    codeRow = Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }

  if (!codeRow) {
    return { status: 404, json: { error: '兑换码无效或不存在，请检查拼写' } };
  }
  if (codeRow.expires_at && Date.parse(codeRow.expires_at) <= Date.now()) {
    return { status: 400, json: { error: '该兑换码已过期' } };
  }
  if ((Number(codeRow.used_count) || 0) >= (Number(codeRow.max_uses) || 1)) {
    return { status: 409, json: { error: '该兑换码已被使用完' } };
  }

  // 乐观锁扣减兑换次数，避免并发重复兑换
  try {
    const currentUsed = Number(codeRow.used_count) || 0;
    const patch = await fetch(
      `${origin}/rest/v1/redemption_codes?code=eq.${encodeURIComponent(cleanCode)}&used_count=eq.${currentUsed}`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          'content-type': 'application/json',
          prefer: 'return=representation',
        },
        body: JSON.stringify({ used_count: currentUsed + 1 }),
      }
    );
    if (!patch.ok) {
      return { status: 502, json: { error: '核销兑换码失败，请重试' } };
    }
    const patched = await patch.json().catch(() => []);
    if (!Array.isArray(patched) || patched.length === 0) {
      return { status: 409, json: { error: '兑换请求冲突或兑换码已被抢兑，请重试' } };
    }
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }

  // 计算并写入新权益
  const { row: prevRow } = await fetchEntitlementRow({
    origin,
    userId: auth.userId,
    accessToken,
    serviceKey,
    anonKey,
  });
  const prev = normalizeEntitlementRow(prevRow);
  const addCredits = Math.max(0, Number(codeRow.ai_credits) || 0);
  const nextCredits = prev.aiCredits + addCredits;
  let nextPlan = prev.plan;
  let nextExpiresAt = prev.expiresAt;

  if (codeRow.plan === 'lifetime') {
    nextPlan = 'lifetime';
    nextExpiresAt = null;
  } else if (codeRow.plan === 'pro') {
    if (prev.plan === 'lifetime') {
      nextPlan = 'lifetime';
      nextExpiresAt = null;
    } else {
      nextPlan = 'pro';
      const days = Math.max(0, Number(codeRow.duration_days) || 0);
      if (days > 0) {
        const baseMs =
          prev.plan === 'pro' && prev.expiresAt && Date.parse(prev.expiresAt) > Date.now()
            ? Date.parse(prev.expiresAt)
            : Date.now();
        nextExpiresAt = new Date(baseMs + days * 86_400_000).toISOString();
      } else {
        nextExpiresAt = null;
      }
    }
  }

  try {
    const upsert = await fetch(`${origin}/rest/v1/user_entitlements?on_conflict=user_id`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
        prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify({
        user_id: auth.userId,
        plan: nextPlan,
        ai_credits: nextCredits,
        expires_at: nextExpiresAt,
        source: `redeem:${cleanCode}`,
        updated_at: new Date().toISOString(),
      }),
    });
    if (!upsert.ok) {
      return { status: 502, json: { error: '权益写入失败，请联系管理员补发' } };
    }
  } catch (err) {
    return { status: 502, json: { error: `权益写入失败：${err?.message || err}` } };
  }

  const fresh = await getUserEntitlements({ accessToken });
  const publicEnt = buildPublicQuota(fresh);
  const rewardParts = [];
  if (codeRow.plan === 'lifetime') rewardParts.push('终身版权限');
  else if (codeRow.plan === 'pro') {
    rewardParts.push(
      Number(codeRow.duration_days) > 0
        ? `修身智囊 Pro（${Number(codeRow.duration_days)} 天）`
        : '修身智囊 Pro'
    );
  }
  if (addCredits > 0) rewardParts.push(`AI 加油包 +${addCredits} 次`);

  return {
    status: 200,
    json: {
      ok: true,
      message: `兑换成功：已激活 ${rewardParts.join(' · ') || '阅读权益'}`,
      entitlement: publicEnt,
    },
  };
}

// 免费档「渐进式摩擦」：一次性发放 Pro 体验额度（写入永久 aiCredits），每个账号仅一次。
// 幂等依赖 user_entitlements.trial_granted（0003 迁移）：行不存在则插入；已存在则仅在未发放时原子更新。
export async function grantTrialAiCredits({ accessToken }) {
  const origin = getSupabaseOrigin();
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceKey = getSupabaseServiceKey();
  if (!origin || !anonKey) {
    return { status: 503, json: { error: '云端账号服务尚未配置，暂无法领取体验额度' } };
  }
  if (!serviceKey) {
    return { status: 503, json: { error: '服务端未配置 SUPABASE_SERVICE_ROLE_KEY，暂无法发放体验额度' } };
  }

  const limit = getTrialGrantLimit();
  if (limit <= 0) {
    return { status: 403, json: { error: '体验额度暂未开放，可前往用户中心兑换 Pro' } };
  }

  const auth = await resolveSupabaseUser(accessToken);
  if (!auth.ok || !auth.userId) {
    return { status: 401, json: { error: '请先登录账号后再领取 Pro 体验额度' } };
  }

  // 读取当前权益行（含 trial_granted），并区分「表缺失 / 列缺失」给出可执行提示
  let row = null;
  try {
    const resp = await fetch(
      `${origin}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(auth.userId)}&select=plan,ai_credits,expires_at,trial_granted`,
      {
        headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, accept: 'application/json' },
      }
    );
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      if (/trial_granted/.test(txt) || /column\b.*does not exist/i.test(txt)) {
        return { status: 503, json: { error: '数据库尚未执行 0003_trial_grant.sql 迁移，请先升级数据库' } };
      }
      if (isMissingRelation(resp.status, txt)) {
        return { status: 503, json: { error: '数据库尚未执行 0002_entitlements.sql 迁移，请先建表' } };
      }
      return { status: 502, json: { error: '权益读取失败，请稍后重试' } };
    }
    const rows = await resp.json().catch(() => []);
    row = Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }

  const normalized = normalizeEntitlementRow(row);
  if (normalized.plan !== 'free') {
    const ent = await getUserEntitlements({ accessToken });
    return {
      status: 200,
      json: { ok: true, already: true, message: '当前版本额度充足，无需领取体验额度', entitlement: buildPublicQuota(ent) },
    };
  }
  if (row && row.trial_granted) {
    const ent = await getUserEntitlements({ accessToken });
    return {
      status: 200,
      json: { ok: true, already: true, message: '体验额度已领取过了，可直接继续伴读', entitlement: buildPublicQuota(ent) },
    };
  }

  const writeBody = {
    user_id: auth.userId,
    plan: normalized.plan,
    ai_credits: normalized.aiCredits + limit,
    expires_at: normalized.expiresAt,
    source: 'trial',
    trial_granted: true,
    updated_at: new Date().toISOString(),
  };

  // 原子写入 + 重复领取防护：不存在则忽略冲突插入；已存在则仅在 trial_granted=false 时更新
  try {
    let wrote = false;
    if (!row) {
      const ins = await fetch(`${origin}/rest/v1/user_entitlements?on_conflict=user_id`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          'content-type': 'application/json',
          prefer: 'resolution=ignore-duplicates,return=representation',
        },
        body: JSON.stringify(writeBody),
      });
      if (!ins.ok) return { status: 502, json: { error: '体验额度发放失败，请稍后重试' } };
      const inserted = await ins.json().catch(() => []);
      wrote = Array.isArray(inserted) && inserted.length > 0;
    } else {
      const patch = await fetch(
        `${origin}/rest/v1/user_entitlements?user_id=eq.${encodeURIComponent(auth.userId)}&trial_granted=eq.false`,
        {
          method: 'PATCH',
          headers: {
            apikey: serviceKey,
            authorization: `Bearer ${serviceKey}`,
            'content-type': 'application/json',
            prefer: 'return=representation',
          },
          body: JSON.stringify(writeBody),
        }
      );
      if (!patch.ok) return { status: 502, json: { error: '体验额度发放失败，请稍后重试' } };
      const patched = await patch.json().catch(() => []);
      wrote = Array.isArray(patched) && patched.length > 0;
    }
    if (!wrote) {
      const ent = await getUserEntitlements({ accessToken });
      return {
        status: 200,
        json: { ok: true, already: true, message: '体验额度已领取过了，可直接继续伴读', entitlement: buildPublicQuota(ent) },
      };
    }
  } catch (err) {
    return { status: 502, json: { error: `体验额度发放失败：${err?.message || err}` } };
  }

  const fresh = await getUserEntitlements({ accessToken });
  return {
    status: 200,
    json: {
      ok: true,
      granted: limit,
      message: `已到账 Pro 体验额度 +${limit} 次，可继续伴读`,
      entitlement: buildPublicQuota(fresh),
    },
  };
}

// 把上游（智谱等）的错误码翻译成更具体、可排查的提示，避免一律显示“请求过于频繁”
function describeUpstreamError(status, upstreamCode) {
  if (upstreamCode === '1113') return 'AI 服务额度不足（账户余额或资源包已用尽），请联系管理员充值';
  if (upstreamCode === '1305') return 'AI 模型当前访问量过大，请稍后再试';
  if (['1210', '1211', '1212', '1213', '1214'].includes(upstreamCode)) {
    return 'AI 服务模型配置有误（模型不存在或未开通），请联系管理员';
  }
  if (status === 429) return 'AI 服务请求过于频繁，请稍后再试';
  if (status === 401 || status === 403) return 'AI 服务鉴权失败，请联系管理员';
  if (status >= 500) return 'AI 服务暂时不可用，请稍后重试';
  return 'AI 服务拒绝了本次请求，请稍后重试';
}

export async function handleSocraticRequest(payload, writeSse, options = {}) {
  const { signal, req, accessToken } = options;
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

  const entState = await getUserEntitlements({ accessToken, req });
  if (!entState.unlimited && (entState.remainingTotal ?? 0) <= 0) {
    return {
      status: 402,
      code: 'AI_QUOTA_EXCEEDED',
      quota: buildPublicQuota(entState),
      error: entState.authenticated
        ? '今日 AI 伴读额度已用完（基础经典阅读、本地笔记与导出仍永久免费）。可前往用户中心兑换 Pro 权益，或明日再试。'
        : '游客今日免费 AI 伴读次数已达上限（基础阅读与本地笔记永久免费）。登录后同步笔记或兑换 Pro 即可解锁更多额度。',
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
      let upstreamCode = '';
      try {
        const parsedErr = JSON.parse(errText);
        upstreamCode = String(parsedErr?.error?.code || parsedErr?.code || '').trim();
      } catch (e) {
        /* 上游返回非 JSON，保持空值走通用文案 */
      }
      return {
        status: upstream.status,
        code: 'AI_UPSTREAM_ERROR',
        error: describeUpstreamError(upstream.status, upstreamCode),
      };
    }

    const contentType = upstream.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !upstream.body) {
      const json = await upstream.json().catch(() => null);
      const fullText = json?.choices?.[0]?.message?.content || '';
      if (fullText) writeSse({ delta: fullText });
      const nextQuota = await consumeAiQuotaFromState(entState);
      writeSse({ quota: nextQuota });
      return { status: 200, streamed: true, quota: nextQuota };
    }

    armActivityTimer(firstTokenMs, 'AI_FIRST_TOKEN_TIMEOUT');

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let receivedAnyDelta = false;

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
            receivedAnyDelta = true;
            writeSse({ delta });
          }
        } catch {
          // ignore partial keepalive chunks
        }
      }
    }

    const nextQuota = receivedAnyDelta
      ? await consumeAiQuotaFromState(entState)
      : buildPublicQuota(entState);
    writeSse({ quota: nextQuota });
    return { status: 200, streamed: true, quota: nextQuota };
  } catch (err) {
    const normalized = normalizeAiError(err, controller.signal);
    return normalized || { status: 200, clientAborted: true };
  } finally {
    clearTimers();
    if (signal) signal.removeEventListener('abort', onClientAbort);
  }
}

// ---------------------------------------------------------- admin codes ----
const ADMIN_LOGIN_WINDOW_MS = 5 * 60_000;
const ADMIN_LOGIN_LIMIT = 12;
const ADMIN_API_WINDOW_MS = 60_000;
const ADMIN_API_LIMIT = 60;
const adminLoginBuckets = new Map();
const adminApiBuckets = new Map();
const FALLBACK_ADMIN_TOKEN_SECRET = crypto.randomBytes(32);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function checkBucketRate(map, ip, windowMs, maxCount) {
  const now = Date.now();
  const recent = (map.get(ip) || []).filter((t) => now - t < windowMs);
  if (map.size > 1000) {
    for (const [k, times] of map) {
      if (!times.some((t) => now - t < windowMs)) map.delete(k);
    }
  }
  if (recent.length >= maxCount) {
    map.set(ip, recent);
    return false;
  }
  recent.push(now);
  map.set(ip, recent);
  return true;
}

export function assertAdminRequestAllowed(req, options = {}) {
  const requireOriginInProd = Boolean(options.mutating);
  const host = String(req?.headers?.host || '').toLowerCase();
  const originHeader = req?.headers?.origin;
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
  } else if (isProduction && requireOriginInProd) {
    return { ok: false, status: 403, error: '缺少 Origin 头' };
  }

  const ip = getClientIp(req);
  if (options.isLogin) {
    if (!checkBucketRate(adminLoginBuckets, ip, ADMIN_LOGIN_WINDOW_MS, ADMIN_LOGIN_LIMIT)) {
      return { ok: false, status: 429, error: '口令尝试过于频繁，请 5 分钟后再试' };
    }
  } else if (!checkBucketRate(adminApiBuckets, ip, ADMIN_API_WINDOW_MS, ADMIN_API_LIMIT)) {
    return { ok: false, status: 429, error: '操作过于频繁，请稍后再试' };
  }
  return { ok: true };
}

function getAdminPasscode() {
  return String(process.env.ADMIN_PASSCODE || '').trim();
}

function getAdminTokenSigningKey() {
  const explicit = String(process.env.ADMIN_TOKEN_SECRET || '').trim();
  if (explicit) {
    return crypto.createHash('sha256').update(explicit).digest();
  }
  const serviceKey = getSupabaseServiceKey();
  if (serviceKey) {
    return crypto
      .createHmac('sha256', serviceKey)
      .update(`guoxue-admin-token-v1:${getAdminPasscode()}`)
      .digest();
  }
  return FALLBACK_ADMIN_TOKEN_SECRET;
}

function timingSafeEqualStrings(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signAdminToken(ttlMs = 4 * 3600_000) {
  const now = Date.now();
  const exp = now + ttlMs;
  const payload = {
    role: 'admin',
    iat: now,
    exp,
    n: crypto.randomBytes(8).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getAdminTokenSigningKey())
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sigB64}`, expiresAt: new Date(exp).toISOString() };
}

function verifyAdminToken(token) {
  const expectedPasscode = getAdminPasscode();
  if (!expectedPasscode) return { ok: false, status: 503, error: '服务端尚未配置 ADMIN_PASSCODE' };
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (!raw || dot <= 0 || dot === raw.length - 1) {
    return { ok: false, status: 401, error: '请先输入站长口令解锁后台' };
  }
  const payloadB64 = raw.slice(0, dot);
  const sigB64 = raw.slice(dot + 1);
  const expectedSig = crypto
    .createHmac('sha256', getAdminTokenSigningKey())
    .update(payloadB64)
    .digest('base64url');
  if (!timingSafeEqualStrings(sigB64, expectedSig)) {
    return { ok: false, status: 401, error: '管理会话无效，请重新输入口令' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed?.role !== 'admin' || !Number.isFinite(parsed?.exp) || Date.now() >= parsed.exp) {
      return { ok: false, status: 401, error: '管理会话已过期，请重新解锁' };
    }
    return { ok: true, exp: parsed.exp };
  } catch {
    return { ok: false, status: 401, error: '管理会话无效，请重新解锁' };
  }
}

export function getAdminStatus() {
  const passcodeConfigured = Boolean(getAdminPasscode());
  const originConfigured = Boolean(getSupabaseOrigin());
  const serviceConfigured = Boolean(getSupabaseServiceKey());
  return {
    configured: passcodeConfigured && originConfigured && serviceConfigured,
    passcodeConfigured,
    originConfigured,
    serviceConfigured,
  };
}

export function loginAdminWithPasscode({ passcode }) {
  const expected = getAdminPasscode();
  if (!expected) {
    return {
      status: 503,
      json: {
        error: '服务端尚未配置 ADMIN_PASSCODE，请在 .env 或 Vercel 环境变量中添加站长口令',
      },
    };
  }
  if (!getSupabaseOrigin() || !getSupabaseServiceKey()) {
    return {
      status: 503,
      json: {
        error: '服务端尚未配置 SUPABASE_ORIGIN 或 SUPABASE_SERVICE_ROLE_KEY，暂无法管理兑换码',
      },
    };
  }
  const candidate = String(passcode || '').trim();
  if (!candidate || !timingSafeEqualStrings(candidate, expected)) {
    return { status: 401, json: { error: '站长口令不正确' } };
  }
  const session = signAdminToken();
  return {
    status: 200,
    json: {
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
    },
  };
}

function classifyCodeRow(row, nowMs = Date.now()) {
  const maxUses = Math.max(1, Number(row.max_uses) || 1);
  const usedCount = Math.max(0, Number(row.used_count) || 0);
  const expiresAt = row.expires_at || null;
  const expired = Boolean(expiresAt && Date.parse(expiresAt) <= nowMs);
  const exhausted = usedCount >= maxUses;
  const status = expired ? 'expired' : exhausted ? 'exhausted' : 'active';
  return {
    code: String(row.code || ''),
    plan: String(row.plan || 'pro'),
    durationDays: Math.max(0, Number(row.duration_days) || 0),
    aiCredits: Math.max(0, Number(row.ai_credits) || 0),
    maxUses,
    usedCount,
    remainingUses: Math.max(0, maxUses - usedCount),
    note: String(row.note || ''),
    expiresAt,
    createdAt: row.created_at || null,
    status,
  };
}

export async function listAdminRedemptionCodes({ adminToken }) {
  const auth = verifyAdminToken(adminToken);
  if (!auth.ok) return { status: auth.status, json: { error: auth.error } };

  const origin = getSupabaseOrigin();
  const serviceKey = getSupabaseServiceKey();
  if (!origin || !serviceKey) {
    return { status: 503, json: { error: 'Supabase 服务端环境变量未配置完整' } };
  }

  try {
    const res = await fetch(
      `${origin}/rest/v1/redemption_codes?select=code,plan,duration_days,ai_credits,max_uses,used_count,note,expires_at,created_at&order=created_at.desc&limit=500`,
      {
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          accept: 'application/json',
        },
      }
    );
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      if (isMissingRelation(res.status, errTxt)) {
        return {
          status: 503,
          json: { error: '数据库尚未执行 0002_entitlements.sql 建表脚本，请先在 Supabase SQL Editor 运行' },
        };
      }
      return { status: 502, json: { error: '读取兑换码池失败，请稍后重试' } };
    }
    const raw = await res.json().catch(() => []);
    const nowMs = Date.now();
    const codes = Array.isArray(raw) ? raw.map((row) => classifyCodeRow(row, nowMs)) : [];
    const summary = {
      totalCodes: codes.length,
      activeCodes: codes.filter((c) => c.status === 'active').length,
      exhaustedCodes: codes.filter((c) => c.status === 'exhausted').length,
      expiredCodes: codes.filter((c) => c.status === 'expired').length,
      totalRedemptions: codes.reduce((sum, c) => sum + c.usedCount, 0),
    };
    return { status: 200, json: { ok: true, codes, summary } };
  } catch (err) {
    return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
  }
}

function generateSingleCode(prefix) {
  const seg = (len) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
    return out;
  };
  const body = `${seg(4)}-${seg(4)}`;
  return prefix ? `${prefix}-${body}` : body;
}

function parseAdminExpiryInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: true, value: null };
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59+08:00` : s;
  const ms = Date.parse(isoCandidate);
  if (!Number.isFinite(ms)) {
    return { ok: false, error: '过期日期格式无效，请使用 YYYY-MM-DD' };
  }
  return { ok: true, value: new Date(ms).toISOString() };
}

export async function createAdminRedemptionCodes({ adminToken, payload }) {
  const auth = verifyAdminToken(adminToken);
  if (!auth.ok) return { status: auth.status, json: { error: auth.error } };

  const origin = getSupabaseOrigin();
  const serviceKey = getSupabaseServiceKey();
  if (!origin || !serviceKey) {
    return { status: 503, json: { error: 'Supabase 服务端环境变量未配置完整' } };
  }

  const input = payload && typeof payload === 'object' ? payload : {};
  const plan = String(input.plan || 'pro').trim().toLowerCase();
  if (!['pro', 'lifetime', 'credits'].includes(plan)) {
    return { status: 400, json: { error: '权益类型仅支持 pro、lifetime 或 credits' } };
  }

  const count = Math.floor(Number(input.count));
  if (!Number.isFinite(count) || count < 1 || count > 200) {
    return { status: 400, json: { error: '单次生成数量须在 1 到 200 之间' } };
  }

  const maxUses = Math.floor(Number(input.maxUses ?? 1));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 100000) {
    return { status: 400, json: { error: '单码可用次数须在 1 到 100000 之间' } };
  }

  let durationDays = 0;
  if (plan === 'pro') {
    const rawDays = input.durationDays === undefined || input.durationDays === '' ? 365 : Number(input.durationDays);
    durationDays = Math.floor(rawDays);
    if (!Number.isFinite(durationDays) || durationDays < 0 || durationDays > 3650) {
      return { status: 400, json: { error: 'Pro 有效天数须在 0 到 3650 之间（0 表示不限期）' } };
    }
  }

  const aiCredits = Math.floor(Number(input.aiCredits ?? 0));
  if (!Number.isFinite(aiCredits) || aiCredits < 0 || aiCredits > 100000) {
    return { status: 400, json: { error: '附赠 AI 加油点数须在 0 到 100000 之间' } };
  }
  if (plan === 'credits' && aiCredits <= 0) {
    return { status: 400, json: { error: '纯 AI 加油包类型的点数必须大于 0' } };
  }

  const rawPrefix = String(input.prefix ?? 'GX').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const prefix = rawPrefix.replace(/^[-_]+|[-_]+$/g, '').slice(0, 12);

  const expParsed = parseAdminExpiryInput(input.expiresAt);
  if (!expParsed.ok) {
    return { status: 400, json: { error: expParsed.error } };
  }

  const note = String(input.note || '').trim().slice(0, 120);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = new Set();
    const rowsToInsert = [];
    while (rowsToInsert.length < count) {
      const code = generateSingleCode(prefix);
      if (seen.has(code)) continue;
      seen.add(code);
      rowsToInsert.push({
        code,
        plan,
        duration_days: durationDays,
        ai_credits: aiCredits,
        max_uses: maxUses,
        used_count: 0,
        note,
        expires_at: expParsed.value,
      });
    }

    try {
      const res = await fetch(`${origin}/rest/v1/redemption_codes`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          'content-type': 'application/json',
          prefer: 'return=representation',
        },
        body: JSON.stringify(rowsToInsert),
      });
      if (res.ok) {
        const inserted = await res.json().catch(() => []);
        const nowMs = Date.now();
        const created = Array.isArray(inserted) ? inserted.map((r) => classifyCodeRow(r, nowMs)) : [];
        return { status: 201, json: { ok: true, count: created.length, created } };
      }
      const errTxt = await res.text().catch(() => '');
      if (isMissingRelation(res.status, errTxt)) {
        return {
          status: 503,
          json: { error: '数据库尚未执行 0002_entitlements.sql 建表脚本，请先在 Supabase SQL Editor 运行' },
        };
      }
      if ((res.status === 409 || errTxt.includes('23505')) && attempt < 2) {
        continue;
      }
      return { status: 502, json: { error: '写入兑换码失败，请检查数据库状态后重试' } };
    } catch (err) {
      return { status: 502, json: { error: `云端服务不可达：${err?.message || err}` } };
    }
  }

  return { status: 500, json: { error: '兑换码生成发生碰撞冲突，请重试' } };
}


/* 国学经典共读 · 账号与多端同步
 * ------------------------------------------------------------------
 * 设计原则（本地优先）：
 *   - 站点不登录也能完整使用：阅读 / 写笔记 / 省察 / 阅读进度一律本地可用、零阻断；
 *     只有账号相关入口（登录按钮 / 云端同步 / 同步状态条）在未登录时提示登录。
 *   - 未配置或不可达 → 状态降级为 unconfigured / offline，仅提示，不影响任何功能。
 *   - 浏览器只与本站同源通信：/api/sb/* 由服务端反代到 Supabase，规避域名阻断。
 *   - 同步 = 记录级 LWW（按 updated_at，新者胜）+ 墓碑删除；设备相关偏好不同步。
 *
 * 对外 API（window.GuoxueAccount）：
 *   ready / state / isSignedIn() / getUser() / onChange(fn) / onStatus(fn)
 *   openAuth() / signUp(email,pw) / signIn(email,pw) / signOut()
 *   notifyDirty(lsKey) / syncNow() / mountSyncBar(el)
 */
(function () {
  'use strict';

  var CONFIG_URL = '/api/supabase-config';
  var HEALTH_URL = '/api/sb/auth/v1/health';
  var ENTITLEMENTS_URL = '/api/entitlements';
  var REDEEM_URL = '/api/redeem';
  var TRIAL_URL = '/api/trial';

  var LS_CARDS = 'guoxue_cards_v1';
  var LS_REFLECT = 'guoxue_reflect_v1';
  var LS_AI_CHATS = 'guoxue_ai_chats_v1';
  var LS_READING = 'guoxue_reading_v2'; // 阅读会话/完成/重读/目标等事件日志
  var LS_TS = 'guoxue_sync_ts_v1';     // 时间戳边车（无 updatedAt 的键）
  var LS_TOMB = 'guoxue_sync_tomb_v1'; // 待上传墓碑
  var LS_SNAP = 'guoxue_sync_snap_v1'; // 仅旧类型：AI 对话不从键消失推断删除
  var AI_DELETE_INTENT = 'explicit-ai-delete-v1';

  var STATIC_KEYS = {
    guoxue_cards_v1: 1, guoxue_reflect_v1: 1, guoxue_ai_chats_v1: 1, guoxue_theme: 1, guoxue_pal: 1,
    guoxue_reading_v2: 1
  };
  // 阅读器实际写 <book>_sheng_（来自 data.json.vars.SHENG_KEY）；_sheng_v1 为历史兼容。
  var BOOK_SUFFIX = ['_sheng_', '_sheng_v1', '_last_v1', '_start_v1', '_read_v1'];

  var state = {
    status: 'anonymous', // anonymous | signed-in | offline | unconfigured
    user: null,
    lastSyncAt: 0,
    syncing: false,
  };

  var defaultEntitlements = {
    plan: 'free',
    planLabel: '基础共读版（永久免费）',
    isPro: false,
    canUseProFeatures: false,
    aiCredits: 0,
    expiresAt: null,
    expired: false,
    dailyLimit: 5,
    unlimited: false,
    usedToday: 0,
    remainingToday: 5,
    remainingTotal: 5,
    authenticated: false,
    configured: false,
    redeemAvailable: false,
    trialGranted: false,
  };
  var LS_ENT_CACHE = 'guoxue_ent_cache_v1';
  var entitlements = Object.assign({}, defaultEntitlements);
  var entitlementsLoading = false;
  var currentAccessToken = '';

  function readEntCache(uid) {
    if (!uid) return null;
    try {
      var raw = localStorage.getItem(LS_ENT_CACHE);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.userId === uid && parsed.data && parsed.data.plan) {
        return parsed.data;
      }
    } catch (e) {}
    return null;
  }
  function writeEntCache(uid, data) {
    if (!uid || !data || !data.plan) return;
    try {
      localStorage.setItem(LS_ENT_CACHE, JSON.stringify({ userId: uid, data: data, savedAt: Date.now() }));
    } catch (e) {}
  }
  function clearEntCache() {
    try { localStorage.removeItem(LS_ENT_CACHE); } catch (e) {}
  }

  var client = null;
  var books = [];
  var syncTimer = null;
  var intervalTimer = null;
  var listeners = { change: [], status: [], entitlement: [] };
  var syncBars = [];
  var remoteDeletedKeys = {};
  var authModalRefs = null;
  var authMode = 'signin'; // 'signin' | 'signup'
  var authDraftEmail = '';
  var authPending = null; // 待邮箱确认：{ email, msg, resendAt }
  var authReset = null;   // 重置密码面板：{ email, sent }
  var recoveryMode = false; // 通过密码重置邮件回到 /account 时为 true
  var readingUi = { filter: 'all', sort: 'recent', query: '' };
  var rsRenderTm = null;

  // ------------------------------------------------------------ storage ---
  function lsGet(k) { try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSetRaw(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsGetJson(k, fb) {
    try { var raw = window.localStorage.getItem(k); return raw ? JSON.parse(raw) : fb; } catch (e) { return fb; }
  }
  function lsSetJson(k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function lsHas(k) { try { return window.localStorage.getItem(k) != null; } catch (e) { return false; } }

  // 省察 key 统一读取：当前写 _sheng_，历史数据可能在 _sheng_v1
  function shengStore(book) {
    var out = {};
    ['_sheng_v1', '_sheng_'].forEach(function (suf) {
      var m = lsGetJson(book + suf, {});
      if (!m || typeof m !== 'object') return;
      for (var ch in m) {
        if (Object.prototype.hasOwnProperty.call(m, ch) && m[ch] != null && m[ch] !== '') out[ch] = m[ch];
      }
    });
    return out;
  }
  function writeSheng(book, store) {
    lsSetJson(book + '_sheng_', store);
    if (lsHas(book + '_sheng_v1')) lsSetJson(book + '_sheng_v1', store);
  }

  // --------------------------------------------------------------- time ---
  function normTs(v) {
    if (!v) return '';
    var t = Date.parse(v);
    return isNaN(t) ? '' : new Date(t).toISOString();
  }
  function nowIso() { return new Date().toISOString(); }
  function relTime(ts) {
    if (!ts) return '';
    var d = Date.now() - ts; if (d < 0) d = 0;
    var s = Math.floor(d / 1000);
    if (s < 45) return '刚刚';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' 分钟前';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    return Math.floor(h / 24) + ' 天前';
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtDate(v) {
    if (!v) return '';
    var t = Date.parse(v);
    if (isNaN(t)) return '';
    var d = new Date(t);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function rkey(kind, itemKey) { return kind + '::' + itemKey; }
  function rkeyOf(r) { return rkey(r.kind, r.item_key); }
  function isAiKey(k) { return k.indexOf('ai_chat::') === 0; }
  function isExplicitAiDelete(payload) { return payload && payload.deleteIntent === AI_DELETE_INTENT; }

  // -------------------------------------------------- 时间戳边车 / 墓碑 ---
  function tsMap() { var m = lsGetJson(LS_TS, {}); return m && typeof m === 'object' ? m : {}; }
  function tsSet(key, iso) { var m = tsMap(); m[key] = iso; lsSetJson(LS_TS, m); }
  function tsGet(key) { return tsMap()[key] || ''; }

  // 判断某个 localStorage 键是否在同步白名单（其余如 _py/_paged/_focus 等设备偏好不入云）
  function isSyncableKey(k) {
    if (!k) return false;
    if (STATIC_KEYS[k]) return true;
    for (var i = 0; i < BOOK_SUFFIX.length; i++) {
      if (k.length > BOOK_SUFFIX[i].length && k.slice(-BOOK_SUFFIX[i].length) === BOOK_SUFFIX[i]) return true;
    }
    return false;
  }

  // 写入后打时间戳：无 updatedAt 的结构（省察/进度/设置）用边车记录改动时刻
  function stampDirty(key, iso) {
    var i, book;
    if (key === 'guoxue_theme') { tsSet(rkey('setting', 'theme'), iso); return; }
    if (key === 'guoxue_pal') { tsSet(rkey('setting', 'pal'), iso); return; }
    var shengLen = key.slice(-9) === '_sheng_v1' ? 9 : (key.slice(-7) === '_sheng_' ? 7 : 0);
    if (shengLen) {
      book = key.slice(0, -shengLen);
      var sh = shengStore(book);
      for (i in sh) { if (Object.prototype.hasOwnProperty.call(sh, i)) tsSet(rkey('sheng', book + ':' + i), iso); }
      return;
    }
    if (key.slice(-8) === '_last_v1') { tsSet(rkey('progress', key.slice(0, -8) + ':last'), iso); return; }
    if (key.slice(-9) === '_start_v1') { tsSet(rkey('progress', key.slice(0, -9) + ':start'), iso); return; }
    if (key.slice(-8) === '_read_v1') {
      book = key.slice(0, -8);
      var rd = lsGetJson(key, {});
      for (i in rd) { if (Object.prototype.hasOwnProperty.call(rd, i) && rd[i]) tsSet(rkey('progress', book + ':read:' + i), iso); }
    }
  }

  // ------------------------------------------------------------- books ---
  function loadBooks() {
    if (books.length) { emit(); return Promise.resolve(books); }
    var known = (window.GuoxueReader && window.GuoxueReader.getBooks && window.GuoxueReader.getBooks()) || window.BOOKS || [];
    if (known && known.length) { books = known; emit(); }
    return fetch('/books.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (list) { if (Array.isArray(list) && list.length) { books = list; emit(); } return books; })
      .catch(function () { return books; });
  }

  // ----------------------------------------------------------- records ---
  // 从 localStorage 汇总全部可同步记录
  function collectRecords() {
    var out = [];
    var notes = lsGetJson(LS_CARDS, []);
    (Array.isArray(notes) ? notes : []).forEach(function (n) {
      if (n && n.id) out.push({ kind: 'note', item_key: String(n.id), payload: n, updated_at: normTs(n.updatedAt) });
    });
    var refl = lsGetJson(LS_REFLECT, {});
    for (var k in (refl || {})) {
      if (!Object.prototype.hasOwnProperty.call(refl, k)) continue;
      var v = refl[k];
      if (v == null) continue;
      out.push({ kind: 'reflect', item_key: k, payload: v, updated_at: normTs(v && v.updatedAt) });
    }
    var aiChats = lsGetJson(LS_AI_CHATS, {});
    for (var ck in (aiChats || {})) {
      if (!Object.prototype.hasOwnProperty.call(aiChats, ck)) continue;
      var cv = aiChats[ck];
      if (!cv || !Array.isArray(cv.messages) || !cv.messages.length) continue;
      out.push({ kind: 'ai_chat', item_key: ck, payload: cv, updated_at: normTs(cv.updatedAt) });
    }
    var reading = lsGetJson(LS_READING, []);
    (Array.isArray(reading) ? reading : []).forEach(function (ev) {
      if (!ev || !ev.id || !ev.type) return;
      out.push({ kind: 'reading_event', item_key: String(ev.id), payload: ev, updated_at: normTs(ev.updatedAt) });
    });
    var theme = lsGet('guoxue_theme');
    if (theme) out.push({ kind: 'setting', item_key: 'theme', payload: { v: theme }, updated_at: normTs(tsGet(rkey('setting', 'theme'))) });
    var pal = lsGet('guoxue_pal');
    if (pal) out.push({ kind: 'setting', item_key: 'pal', payload: { v: pal }, updated_at: normTs(tsGet(rkey('setting', 'pal'))) });

    books.forEach(function (b) {
      var key = b && b.key; if (!key) return;
      var sh = shengStore(key);
      for (var ch in sh) {
        if (!Object.prototype.hasOwnProperty.call(sh, ch)) continue;
        var t = sh[ch];
        if (t == null || t === '') continue;
        out.push({ kind: 'sheng', item_key: key + ':' + ch, payload: { text: t }, updated_at: normTs(tsGet(rkey('sheng', key + ':' + ch))) });
      }
      var last = lsGet(key + '_last_v1');
      if (last) out.push({ kind: 'progress', item_key: key + ':last', payload: { n: parseInt(last, 10) || 0 }, updated_at: normTs(tsGet(rkey('progress', key + ':last'))) });
      var start = lsGet(key + '_start_v1');
      if (start) out.push({ kind: 'progress', item_key: key + ':start', payload: { date: start }, updated_at: normTs(tsGet(rkey('progress', key + ':start'))) });
      var rd = lsGetJson(key + '_read_v1', {});
      for (var n in (rd || {})) {
        if (!Object.prototype.hasOwnProperty.call(rd, n) || !rd[n]) continue;
        out.push({ kind: 'progress', item_key: key + ':read:' + n, payload: { done: true }, updated_at: normTs(tsGet(rkey('progress', key + ':read:' + n))) });
      }
    });
    return out;
  }

  // --------------------------------------------------- 下行合并（LWW） ---
  function applyProgress(book, rest, payload) {
    if (rest === 'last') { if (payload && payload.n != null) lsSetRaw(book + '_last_v1', String(payload.n)); return; }
    if (rest === 'start') { if (payload && payload.date) lsSetRaw(book + '_start_v1', String(payload.date)); return; }
    if (rest.indexOf('read:') === 0) {
      var ch = rest.slice(5);
      var store = lsGetJson(book + '_read_v1', {}) || {};
      store[ch] = 1;
      lsSetJson(book + '_read_v1', store);
    }
  }
  function removeProgress(book, rest) {
    if (rest === 'last') { try { localStorage.removeItem(book + '_last_v1'); } catch (e) {} return; }
    if (rest === 'start') { try { localStorage.removeItem(book + '_start_v1'); } catch (e) {} return; }
    if (rest.indexOf('read:') === 0) {
      var ch = rest.slice(5);
      var store = lsGetJson(book + '_read_v1', {}) || {};
      delete store[ch];
      lsSetJson(book + '_read_v1', store);
    }
  }

  function applyRemote(rows) {
    var localMap = {};
    collectRecords().forEach(function (r) { localMap[rkeyOf(r)] = r; });

    var notes = lsGetJson(LS_CARDS, []); if (!Array.isArray(notes)) notes = [];
    var noteIdx = {}; notes.forEach(function (n, i) { if (n && n.id) noteIdx[n.id] = i; });
    var refl = lsGetJson(LS_REFLECT, {}); if (!refl || typeof refl !== 'object') refl = {};
    var aiChats = lsGetJson(LS_AI_CHATS, {}); if (!aiChats || typeof aiChats !== 'object') aiChats = {};
    var remoteAi = Object.create(null);
    var reading = lsGetJson(LS_READING, []); if (!Array.isArray(reading)) reading = [];
    var readingIdx = {}; reading.forEach(function (e, i) { if (e && e.id) readingIdx[e.id] = i; });
    var shengBooks = {};
    var kinds = {};
    var applied = false;
    remoteDeletedKeys = {};

    rows.forEach(function (row) {
      var rk = rkey(row.kind, row.item_key);
      var local = localMap[rk];
      var remoteTs = normTs(row.updated_at);
      var localTs = local ? normTs(local.updated_at) : '';
      var remoteWins = !local || remoteTs > localTs;

      if (row.kind === 'note') {
        var idx = noteIdx[row.item_key];
        if (row.deleted) {
          if (idx != null && remoteWins) { notes.splice(idx, 1); noteIdx = {}; notes.forEach(function (n, i) { if (n && n.id) noteIdx[n.id] = i; }); kinds.note = 1; applied = true; remoteDeletedKeys[rk] = 1; }
          return;
        }
        if (!remoteWins || !row.payload) return;
        if (idx == null) { notes.unshift(row.payload); noteIdx[row.payload.id] = 0; }
        else notes[idx] = row.payload;
        kinds.note = 1; applied = true; tsSet(rk, remoteTs || nowIso());
        return;
      }
      if (row.kind === 'reflect') {
        if (row.deleted) { if (remoteWins && refl[row.item_key] != null) { delete refl[row.item_key]; kinds.reflect = 1; applied = true; remoteDeletedKeys[rk] = 1; } return; }
        if (!remoteWins) return;
        refl[row.item_key] = row.payload; kinds.reflect = 1; applied = true; tsSet(rk, remoteTs || nowIso()); return;
      }
      if (row.kind === 'ai_chat') {
        // 历史无标记墓碑可能来自旧标签页，不能据此清除本机内容。
        // 同时记住其时间，避免无意重发已在云端删除的旧内容。
        if (remoteTs) remoteAi[rk] = remoteTs;
        if (!remoteTs) return;
        var current = aiChats[row.item_key];
        var currentTs = normTs(current && current.updatedAt);
        if (row.deleted) {
          if (!isExplicitAiDelete(row.payload) || (currentTs && remoteTs < currentTs)) return;
          if (isExplicitAiDelete(current) && currentTs === remoteTs) return;
          aiChats[row.item_key] = { deleteIntent: AI_DELETE_INTENT, updatedAt: remoteTs };
        } else {
          if ((currentTs && remoteTs <= currentTs) || !row.payload ||
              !Array.isArray(row.payload.messages) || !row.payload.messages.length) return;
          aiChats[row.item_key] = Object.assign({}, row.payload, { updatedAt: remoteTs });
        }
        kinds.ai_chat = 1; applied = true;
        return;
      }
      if (row.kind === 'reading_event') {
        var eid = row.payload && row.payload.id ? String(row.payload.id) : String(row.item_key);
        var eidx = readingIdx[eid];
        if (row.deleted) {
          if (remoteWins && eidx != null) {
            reading.splice(eidx, 1);
            readingIdx = {}; reading.forEach(function (e, i) { if (e && e.id) readingIdx[e.id] = i; });
            kinds.reading_event = 1; applied = true; remoteDeletedKeys[rk] = 1;
          }
          return;
        }
        if (!remoteWins || !row.payload) return;
        var ev = row.payload;
        if (eidx == null) { reading.push(ev); readingIdx[eid] = reading.length - 1; }
        else reading[eidx] = ev;
        kinds.reading_event = 1; applied = true; tsSet(rk, remoteTs || nowIso());
        return;
      }
      if (row.kind === 'sheng') {
        var parts = String(row.item_key).split(':');
        var bkey = parts[0], chn = parts[1];
        if (!shengBooks[bkey]) shengBooks[bkey] = { store: shengStore(bkey), changed: false };
        var st = shengBooks[bkey];
        if (row.deleted) { if (remoteWins && st.store[chn] != null) { delete st.store[chn]; st.changed = true; kinds.sheng = 1; applied = true; remoteDeletedKeys[rk] = 1; } return; }
        if (!remoteWins) return;
        st.store[chn] = (row.payload && row.payload.text != null) ? row.payload.text : '';
        st.changed = true; kinds.sheng = 1; applied = true; tsSet(rk, remoteTs || nowIso()); return;
      }
      if (row.kind === 'progress') {
        var pk = String(row.item_key), ci = pk.indexOf(':');
        var pb = pk.slice(0, ci), pr = pk.slice(ci + 1);
        if (row.deleted) { if (remoteWins) { removeProgress(pb, pr); kinds.progress = 1; applied = true; remoteDeletedKeys[rk] = 1; } return; }
        if (!remoteWins) return;
        applyProgress(pb, pr, row.payload); kinds.progress = 1; applied = true; tsSet(rk, remoteTs || nowIso()); return;
      }
      if (row.kind === 'setting') {
        if (row.deleted) return;
        if (!remoteWins) return;
        var v = row.payload && row.payload.v;
        // 仅在本地值确实不同时才视为「已应用」，避免 theme/pal 因缺本地时间戳
        // 每次同步都误判远端更新，进而反复派发 guoxue:sync-applied 造成页面自刷新。
        if (v != null && lsGet('guoxue_' + row.item_key) !== v) {
          lsSetRaw('guoxue_' + row.item_key, v);
          kinds.setting = 1; applied = true;
        }
        tsSet(rk, remoteTs || nowIso());
      }
    });

    if (kinds.note) lsSetJson(LS_CARDS, notes);
    if (kinds.reflect) lsSetJson(LS_REFLECT, refl);
    if (kinds.ai_chat) lsSetJson(LS_AI_CHATS, aiChats);
    if (kinds.reading_event) {
      reading.sort(function (a, b) {
        return String(a.updatedAt || a.createdAt || '').localeCompare(String(b.updatedAt || b.createdAt || ''));
      });
      lsSetJson(LS_READING, reading);
    }
    for (var bk in shengBooks) {
      if (shengBooks[bk].changed) writeSheng(bk, shengBooks[bk].store);
    }

    if (applied) {
      document.dispatchEvent(new CustomEvent('guoxue:sync-applied', { detail: { kinds: Object.keys(kinds) } }));
      if (kinds.reading_event) document.dispatchEvent(new CustomEvent('guoxue:reading-stats-changed', { detail: { source: 'sync' } }));
    }
    return remoteAi;
  }

  // ------------------------------------------------------------- 上行 ---
  function upsertRows(rows) {
    return Promise.resolve(client.from('sync_records').upsert(rows, { onConflict: 'user_id,kind,item_key' }))
      .then(function (res) { if (res && res.error) throw res.error; });
  }

  function pushLocal(remoteAi) {
    var cur = collectRecords();
    var byKey = {};
    cur.forEach(function (r) { if (r.kind !== 'ai_chat') byKey[rkeyOf(r)] = r; });

    var snap = lsGetJson(LS_SNAP, null);
    var tomb = lsGetJson(LS_TOMB, {}) || {};
    var iso = nowIso();
    // 清理 v12 曾写进旧版共享快照/队列的 AI 键；新记录只由显式操作产生墓碑。
    Object.keys(tomb).forEach(function (k) { if (isAiKey(k)) delete tomb[k]; });
    if (Array.isArray(snap) && snap.some(isAiKey)) {
      snap = snap.filter(function (k) { return !isAiKey(k); });
      lsSetJson(LS_SNAP, snap);
    }

    if (snap && snap.length) {
      snap.forEach(function (k) {
        if (!byKey[k] && !remoteDeletedKeys[k] && !tomb[k]) tomb[k] = iso;
      });
    }
    lsSetJson(LS_TOMB, tomb);

    var userId = state.user.id;
    var rows = cur.filter(function (r) {
      return r.kind !== 'ai_chat' || !remoteAi[rkeyOf(r)] || normTs(r.updated_at) > remoteAi[rkeyOf(r)];
    }).map(function (r) {
      return { user_id: userId, kind: r.kind, item_key: r.item_key, payload: r.payload, updated_at: normTs(r.updated_at) || iso, deleted: false };
    });
    var ai = lsGetJson(LS_AI_CHATS, {}) || {};
    Object.keys(ai).forEach(function (key) {
      var value = ai[key];
      var ts = normTs(value && value.updatedAt);
      if (!isExplicitAiDelete(value) || !ts || ts <= (remoteAi[rkey('ai_chat', key)] || '')) return;
      rows.push({ user_id: userId, kind: 'ai_chat', item_key: key,
        payload: { deleteIntent: AI_DELETE_INTENT }, updated_at: ts, deleted: true });
    });
    for (var k in tomb) {
      if (!Object.prototype.hasOwnProperty.call(tomb, k)) continue;
      var sp = k.split('::');
      rows.push({ user_id: userId, kind: sp[0], item_key: k.slice(k.indexOf('::') + 2), payload: {}, updated_at: normTs(tomb[k]) || iso, deleted: true });
    }

    var chunks = [];
    for (var i = 0; i < rows.length; i += 400) chunks.push(rows.slice(i, i + 400));

    return (chunks.length ? chunks : []).reduce(function (p, c) {
      return p.then(function () { return upsertRows(c); });
    }, Promise.resolve()).then(function () {
      lsSetJson(LS_SNAP, Object.keys(byKey));
      lsSetJson(LS_TOMB, {});
    });
  }

  function pullRemote() {
    return Promise.resolve(client.from('sync_records').select('*'))
      .then(function (res) { if (res && res.error) throw res.error; return (res && res.data) || []; });
  }

  function syncNow() {
    if (!client || !state.user || state.syncing) return Promise.resolve();
    state.syncing = true;
    renderStatus();
    return pullRemote()
      .then(function (rows) { return pushLocal(applyRemote(rows)); })
      .then(function () {
        state.syncing = false;
        state.lastSyncAt = Date.now();
        if (state.status === 'offline') setStatus('signed-in'); else renderStatus();
        emit();
      })
      .catch(function () {
        state.syncing = false;
        if (state.status !== 'unconfigured') setStatus('offline');
      });
  }

  function scheduleSync(ms) {
    if (!client || !state.user) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncNow(); }, ms);
  }

  function startSchedulers() {
    if (intervalTimer) return;
    intervalTimer = setInterval(function () { syncNow(); }, 5 * 60 * 1000);
  }
  function stopSchedulers() {
    if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
    clearTimeout(syncTimer);
  }

  // 写入钩子：reader.js / deep-reading.js / index.html 在写 localStorage 后调用
  function notifyDirty(lsKey) {
    try {
      if (!isSyncableKey(lsKey)) return;
      var iso = nowIso();
      stampDirty(lsKey, iso);
      if (client && state.user) scheduleSync(2000);
    } catch (e) { /* 同步失败绝不阻断本地写入 */ }
  }

  // ------------------------------------------------------------ status ---
  function setStatus(s) {
    if (state.status === s) { renderStatus(); return; }
    state.status = s;
    listeners.status.forEach(function (fn) { try { fn(s, state); } catch (e) {} });
    renderStatus();
    emit();
  }
  function emit() {
    listeners.change.forEach(function (fn) { try { fn(state); } catch (e) {} });
  }
  function emitEntitlement() {
    var snap = Object.assign({}, entitlements);
    listeners.entitlement.forEach(function (fn) { try { fn(snap); } catch (e) {} });
  }
  function onChange(fn) { if (typeof fn === 'function') { listeners.change.push(fn); fn(state); } }
  function onStatus(fn) { if (typeof fn === 'function') { listeners.status.push(fn); fn(state.status, state); } }
  function onEntitlementChange(fn) { if (typeof fn === 'function') { listeners.entitlement.push(fn); fn(getEntitlements()); } }

  function isSignedIn() { return !!(client && state.user); }
  function getUser() { return state.user; }
  function getEntitlements() { return Object.assign({}, entitlements); }

  function setEntitlements(next) {
    if (!next || typeof next !== 'object') return;
    entitlementsLoading = false;
    entitlements = Object.assign({}, defaultEntitlements, next);
    if (state.user && state.user.id) writeEntCache(state.user.id, entitlements);
    emitEntitlement();
    if ($('acctMask') && $('acctMask').classList.contains('open') && isSignedIn()) {
      renderAuthBody();
    }
    if ($('acctPageRoot')) renderAccountPage();
  }

  function getAccessToken() {
    if (!client) return Promise.resolve('');
    return Promise.resolve(client.auth.getSession()).then(function (res) {
      var session = res && res.data ? res.data.session : null;
      var tk = (session && session.access_token) ? String(session.access_token) : '';
      currentAccessToken = tk;
      return tk;
    }).catch(function () {
      return currentAccessToken || '';
    });
  }

  function refreshEntitlements() {
    return getAccessToken().then(function (token) {
      var headers = token ? { Authorization: 'Bearer ' + token } : undefined;
      return fetchJson(ENTITLEMENTS_URL, 3500, headers).then(function (data) {
        entitlementsLoading = false;
        if (data && typeof data === 'object' && data.plan) setEntitlements(data);
        else if ($('acctPageRoot')) renderAccountPage();
        return getEntitlements();
      });
    }).catch(function () {
      entitlementsLoading = false;
      if ($('acctPageRoot')) renderAccountPage();
      return getEntitlements();
    });
  }

  function redeemCode(code) {
    var clean = String(code || '').trim().toUpperCase();
    if (!clean) return Promise.resolve({ error: { message: '请输入兑换码' } });
    return getAccessToken().then(function (token) {
      if (!token) return { error: { message: '请先登录账号后再激活兑换码' } };
      return fetch(REDEEM_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ code: clean }),
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || '兑换失败，请检查兑换码');
          if (j && j.entitlement) setEntitlements(j.entitlement);
          else refreshEntitlements();
          return { ok: true, message: (j && j.message) || '兑换成功', entitlement: getEntitlements() };
        });
      });
    }).catch(function (err) {
      return { error: { message: (err && err.message) || '兑换失败，请稍后重试' } };
    });
  }

  // 免费档一次性 Pro 体验额度领取（需登录；每账号仅一次，由服务端 trial_granted 幂等控制）
  function claimTrialCredit() {
    return getAccessToken().then(function (token) {
      if (!token) return { error: { message: '请先登录账号后再领取 Pro 体验额度' } };
      return fetch(TRIAL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || '领取失败，请稍后重试');
          if (j && j.entitlement) setEntitlements(j.entitlement);
          else refreshEntitlements();
          return {
            ok: true,
            already: !!(j && j.already),
            granted: (j && j.granted) || 0,
            message: (j && j.message) || '领取成功',
            entitlement: getEntitlements(),
          };
        });
      });
    }).catch(function (err) {
      return { error: { message: (err && err.message) || '领取失败，请稍后重试' } };
    });
  }

  // --------------------------------------------------------------- auth ---
  function handleAuth(session) {
    var prevUid = state.user && state.user.id ? state.user.id : '';
    state.user = (session && session.user) ? session.user : null;
    currentAccessToken = (session && session.access_token) ? String(session.access_token) : '';
    if (state.user) {
      var uid = state.user.id;
      if (prevUid && prevUid !== uid) clearEntCache();
      var cached = readEntCache(uid);
      if (cached) {
        entitlements = Object.assign({}, defaultEntitlements, cached);
        entitlementsLoading = false;
      } else {
        entitlementsLoading = true;
      }
      setStatus('signed-in');
      startSchedulers();
      loadBooks().then(function () { syncNow(); });
    } else {
      clearEntCache();
      entitlements = Object.assign({}, defaultEntitlements);
      entitlementsLoading = false;
      stopSchedulers();
      if (state.status !== 'unconfigured' && state.status !== 'offline') setStatus('anonymous');
      else renderStatus();
    }
    refreshEntitlements();
    renderStatus();
  }

  function doSignUp(email, pw) {
    if (!client) return Promise.resolve({ error: { message: '云端同步未配置' } });
    return Promise.resolve(client.auth.signUp({ email: email, password: pw })).then(function (res) {
      if (res.error) throw res.error;
      if (res.data && res.data.session) { authPending = null; closeAuth(); toast('注册成功，已登录'); return; }
      // 开启了邮箱确认：不会立刻返回会话，转入「待确认」面板
      authPending = { email: email, resendAt: Date.now() + 60000 };
      renderAuthBody();
      toast('确认邮件已发送，请查收邮箱');
    }).catch(function (err) { throw normalizeAuthError(err); });
  }

  function doSignIn(email, pw) {
    if (!client) return Promise.resolve({ error: { message: '云端同步未配置' } });
    return Promise.resolve(client.auth.signInWithPassword({ email: email, password: pw })).then(function (res) {
      if (res.error) throw res.error;
      authPending = null;
      closeAuth();
      toast('已登录');
    }).catch(function (err) {
      var e = normalizeAuthError(err);
      if (e.code === 'not-confirmed') {
        authPending = { email: email, msg: e.message, resendAt: Date.now() + 60000 };
        renderAuthBody();
      }
      throw e;
    });
  }

  function doSignOut() {
    if (!client) return Promise.resolve();
    return Promise.resolve(client.auth.signOut()).catch(function () {}).then(function () {
      setStatus('anonymous');
      closeAuth();
      toast('已退出登录，笔记仍保存在本机');
    });
  }

  function normalizeAuthError(err) {
    var m = (err && (err.message || err.error_description || err.msg)) || '操作失败，请重试';
    var low = String([m, (err && err.code) || '', (err && err.error_code) || '']).toLowerCase();
    if (low.indexOf('not confirmed') >= 0 || low.indexOf('email_not_confirmed') >= 0) {
      return { message: '该邮箱尚未完成验证，请查收确认邮件', code: 'not-confirmed' };
    }
    if (low.indexOf('expired') >= 0) return { message: '验证码不正确或已失效，请核对后重新发送', code: 'expired' };
    if (low.indexOf('token') >= 0 || low.indexOf('otp') >= 0) return { message: '验证码不正确，请核对后重试', code: 'bad-token' };
    if (low.indexOf('invalid login') >= 0) m = '邮箱或密码不正确';
    else if (low.indexOf('already registered') >= 0 || low.indexOf('already been registered') >= 0) m = '该邮箱已注册，请直接登录';
    else if (low.indexOf('password') >= 0 && low.indexOf('least') >= 0) m = '密码太短，请至少 6 位';
    else if (low.indexOf('email') >= 0 && low.indexOf('valid') >= 0) m = '邮箱格式不正确';
    else if (low.indexOf('security purposes') >= 0 || low.indexOf('rate') >= 0 || low.indexOf('too many') >= 0) m = '操作过于频繁，请稍后再试';
    return { message: m };
  }

  // 确认链接失败时 Supabase 会用 URL hash 回传错误（如已过期、重复点击）
  function hashAuthError() {
    var h = String(location.hash || '');
    if (h.indexOf('error') < 0) return '';
    var code = (/[#&]error_code=([^&]+)/.exec(h) || [])[1] || '';
    var desc = (/[#&]error_description=([^&]+)/.exec(h) || [])[1] || '';
    if (!code && !desc) return '';
    code = decodeURIComponent(code);
    desc = decodeURIComponent(desc.replace(/\+/g, ' '));
    try { window.history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (code === 'otp_expired' || /expired/i.test(desc)) return '确认链接已失效，请重新获取确认邮件';
    return desc || '邮箱确认失败，请重试';
  }

  // ----------------------------------------------------------------- ui ---
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function toast(msg) {
    if (window.GuoxueReader && window.GuoxueReader.toast) { window.GuoxueReader.toast(msg); return; }
    var t = $('acctToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'acctToast';
      t.className = 'acct-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  function sealChar(user) {
    var em = user && user.email ? String(user.email).trim() : '';
    var m = /[a-zA-Z0-9\u4e00-\u9fa5]/.exec(em);
    return m ? m[0].toUpperCase() : '读';
  }

  function eyeSvg(visible) {
    if (visible) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + '<path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-6.94"/>'
        + '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.85 21.85 0 0 1-2.16 3.19"/>'
        + '<path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>'
        + '<line x1="2" y1="2" x2="22" y2="22"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>'
      + '<circle cx="12" cy="12" r="3"/></svg>';
  }

  function pwFieldHtml(id, label, placeholder, autocomplete, headActionHtml) {
    return '<div class="acct-field">'
      + '<div class="acct-field-head"><label for="' + esc(id) + '">' + esc(label) + '</label>' + (headActionHtml || '') + '</div>'
      + '<div class="acct-pw-wrap">'
      + '  <input type="password" class="acct-input" id="' + esc(id) + '" autocomplete="' + esc(autocomplete || 'current-password') + '" placeholder="' + esc(placeholder || '至少 6 位') + '">'
      + '  <button type="button" class="acct-pw-toggle" data-pw-toggle="' + esc(id) + '" aria-label="显示密码" aria-pressed="false">' + eyeSvg(false) + '</button>'
      + '</div></div>';
  }

  function bindPwToggles(container) {
    if (!container) return;
    var btns = container.querySelectorAll('[data-pw-toggle]');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var targetId = btn.getAttribute('data-pw-toggle');
          var inp = $(targetId);
          if (!inp) return;
          var nextVisible = inp.type === 'password';
          inp.type = nextVisible ? 'text' : 'password';
          btn.setAttribute('aria-pressed', nextVisible ? 'true' : 'false');
          btn.setAttribute('aria-label', nextVisible ? '隐藏密码' : '显示密码');
          btn.innerHTML = eyeSvg(nextVisible);
        });
      })(btns[i]);
    }
  }

  function statusView() {
    var s = state.status;
    if (s === 'signed-in') {
      if (state.syncing) return { hint: '同步中…', compact: '同步中…', btn: '同步中', compactBtn: '', action: 'none', tone: 'busy' };
      var rel = state.lastSyncAt ? relTime(state.lastSyncAt) : '';
      return {
        hint: rel ? ('已同步 · ' + rel) : '已开启云端同步',
        compact: rel ? ('已同步 · ' + rel) : '云端已连',
        btn: '同步',
        compactBtn: '同步',
        action: 'sync',
        tone: 'ok',
      };
    }
    if (s === 'offline') return { hint: '离线 · 将自动重试', compact: '离线中', btn: '重试', compactBtn: '重试', action: 'sync', tone: 'warn' };
    if (s === 'unconfigured') return { hint: '本地保存模式', hintLong: '当前未开启云端同步，笔记仍安全保存在本机。', compact: '仅存本机', btn: '了解', compactBtn: '', action: 'info', tone: 'off' };
    return { hint: '登录后可多端同步', compact: '未登录 · 仅存本机', btn: '登录', compactBtn: '登录同步', action: 'auth', tone: 'off' };
  }

  function renderStatus() {
    var v = statusView();

    var navBtn = $('acctNavBtn');
    if (navBtn) {
      navBtn.textContent = isSignedIn() ? '账号' : '登录';
      navBtn.classList.toggle('acct-on', isSignedIn());
      navBtn.title = isSignedIn()
        ? ((state.user.email || '') + ' · 账号与同步')
        : '登录后可多端同步笔记';
    }

    var hint = $('acctCloudHint'), btn = $('acctCloudBtn');
    if (hint) hint.textContent = v.hint;
    if (btn) { btn.textContent = isSignedIn() ? '账号' : v.btn; btn.disabled = v.action === 'none'; }

    syncBars.forEach(function (el) {
      if (!el || !el.isConnected) return;
      var isCompact = el.classList.contains('dm-sync--compact');
      if (isCompact) {
        el.innerHTML = '<span class="dm-sync-dot ' + v.tone + '" aria-hidden="true"></span>'
          + '<span class="dm-sync-text">' + esc(v.compact || v.hint) + '</span>'
          + (v.compactBtn
            ? '<button type="button" class="dm-sync-btn" data-acct-action="' + v.action + '"' + (v.action === 'none' ? ' disabled' : '') + '>' + esc(v.compactBtn) + '</button>'
            : '');
      } else {
        el.innerHTML = '<span class="dm-sync-dot ' + v.tone + '" aria-hidden="true"></span>'
          + '<span class="dm-sync-text">' + esc(v.hintLong || v.hint) + '</span>'
          + '<button type="button" class="dm-sync-btn" data-acct-action="' + v.action + '"' + (v.action === 'none' ? ' disabled' : '') + '>' + esc(v.btn) + '</button>';
      }
    });
    syncBars = syncBars.filter(function (el) { return el && el.isConnected; });

    // 弹窗或用户中心已打开时同步更新状态文案
    var modalSync = $('acctModalSyncText');
    if (modalSync) modalSync.textContent = v.hintLong || v.hint;
    var modalSyncBtn = $('acctSyncBtn');
    if (modalSyncBtn) {
      modalSyncBtn.disabled = v.action === 'none';
      modalSyncBtn.textContent = state.syncing ? '同步中…' : '立即同步';
    }
    var heroSyncText = $('acctHeroSyncText');
    if (heroSyncText) heroSyncText.textContent = v.hintLong || v.hint;
    var heroSyncBtn = $('acctHeroSyncBtn');
    if (heroSyncBtn) {
      heroSyncBtn.disabled = v.action === 'none';
      heroSyncBtn.textContent = state.syncing ? '同步中…' : '立即同步';
    }
  }

  function mountSyncBar(el) {
    if (!el || syncBars.indexOf(el) >= 0) { renderStatus(); return; }
    syncBars.push(el);
    renderStatus();
  }

  function openAccountOrAuth(mode) {
    if (mode === 'signin' || mode === 'signup') authMode = mode;
    openAuth();
  }

  function runAction(action) {
    if (action === 'panel') { openPanel(); return; }
    if (action === 'sync') { syncNow(); return; }
    if (action === 'auth' || action === 'info') { openAuth(); return; }
  }

  function insertNavButton() {
    if (document.body.getAttribute('data-book')) return; // 阅读器页不挂顶栏按钮
    var navRight = document.querySelector('.nav .nav-right');
    if (!navRight || $('acctNavBtn')) return;
    var btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.id = 'acctNavBtn';
    btn.type = 'button';
    var anchor = $('homeCardBoxBtn') || navRight.firstChild;
    navRight.insertBefore(btn, anchor);
    btn.addEventListener('click', function () { openAccountOrAuth(); });
    renderStatus();
  }

  function findSurfaces() {
    // 阅读器工具箱行（reader.js 提供的静态标记）
    var btn = $('acctCloudBtn');
    if (btn && !btn._acctBound) {
      btn._acctBound = true;
      btn.addEventListener('click', function () { openAccountOrAuth(); });
    }
    renderStatus();
  }

  function ensureAuthModal() {
    if ($('acctMask')) {
      var exist = $('acctMask');
      authModalRefs = { mask: exist, modal: exist.querySelector('.acct-modal') };
      return;
    }
    var mask = document.createElement('div');
    mask.className = 'acct-mask';
    mask.id = 'acctMask';
    mask.innerHTML = '<div class="acct-modal" role="dialog" aria-modal="true" aria-labelledby="acctTitle" tabindex="-1">'
      + '<div class="acct-head"><span class="acct-title" id="acctTitle">登录 / 注册</span>'
      + '<button type="button" class="acct-close" id="acctCloseBtn" aria-label="关闭">×</button></div>'
      + '<div class="acct-body" id="acctBody"></div>'
      + '</div>';
    document.body.appendChild(mask);
    mask.addEventListener('click', function (e) { if (e.target === mask) closeAuth(); });
    $('acctCloseBtn').addEventListener('click', closeAuth);
    // Esc 关闭弹窗（仅在打开时生效；只注册一次）
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mask.classList.contains('open')) closeAuth();
    });
    authModalRefs = { mask: mask, modal: mask.querySelector('.acct-modal') };
  }

  // 弹窗内容按登录态自适应：登录后即「账号」面板，未登录即登录 / 注册
  // 初始焦点落在弹窗容器（而非输入框），避免移动端自动弹起键盘
  function openAuth() {
    ensureAuthModal();
    renderAuthBody();
    authModalRefs.mask.classList.add('open');
    if (authModalRefs.modal) authModalRefs.modal.focus();
  }
  function openPanel() { openAuth(); }
  function closeAuth() { if (authModalRefs && authModalRefs.mask) authModalRefs.mask.classList.remove('open'); }

  function kvHtml(rows) {
    return '<dl class="acct-kv">' + rows.map(function (r) {
      return '<div class="acct-kv-row"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
    }).join('') + '</dl>';
  }
  function accountInfoRows(withId) {
    var rows = [];
    var u = state.user || {};
    if (u.email) rows.push(['邮箱', u.email]);
    var created = fmtDate(u.created_at);
    if (created) rows.push(['注册时间', created]);
    if (withId && u.id) rows.push(['用户 ID', String(u.id).slice(0, 8)]);
    return rows;
  }

  function renderAuthBody() {
    var body = $('acctBody');
    if (!body) return;
    var titleEl = $('acctTitle');
    if (titleEl) {
      if (isSignedIn()) titleEl.textContent = '我的账号';
      else if (authReset) titleEl.textContent = '找回密码';
      else if (authPending) titleEl.textContent = '验证邮箱';
      else titleEl.textContent = authMode === 'signup' ? '注册账号' : '登录账号';
    }

    if (state.status === 'unconfigured') {
      body.innerHTML = '<div class="acct-sync-panel">'
        + '<div class="acct-sync-copy">'
        + '  <div class="acct-sync-state">本地阅读模式</div>'
        + '  <div class="acct-sync-detail">当前站点未开启云端服务，您的笔记、省察与阅读进度均安全保存在本机。</div>'
        + '</div></div>'
        + '<div class="acct-modal-foot">'
        + '  <a class="acct-btn ghost sm" href="/account">管理本机数据</a>'
        + '  <button type="button" class="acct-btn sm" id="acctOfflineCloseBtn">知道了</button>'
        + '</div>';
      $('acctOfflineCloseBtn').addEventListener('click', closeAuth);
      return;
    }

    if (isSignedIn()) {
      var u = state.user || {};
      var v = statusView();
      var st = collectLocalStats();
      var ent = entitlements;
      var created = fmtDate(u.created_at);
      var metaParts = [];
      metaParts.push(ent.planLabel || '基础共读版');
      if (ent.unlimited) metaParts.push('AI 不限次');
      else metaParts.push('今日 AI ' + (ent.remainingToday != null ? ent.remainingToday : 0) + '/' + ent.dailyLimit + ' 次');
      if (ent.aiCredits > 0) metaParts.push('加油包 +' + ent.aiCredits);
      if (created) metaParts.push('本机 ' + st.total + ' 条');
      var onAcctPage = location.pathname.indexOf('/account') === 0;

      body.innerHTML = '<div class="acct-id-row">'
        + '  <div class="acct-seal" aria-hidden="true">' + esc(sealChar(u)) + '</div>'
        + '  <div class="acct-id-info">'
        + '    <div class="acct-id-email">' + esc(u.email || '已登录用户') + '</div>'
        + '    <div class="acct-id-meta">' + esc(metaParts.join(' · ')) + '</div>'
        + '  </div>'
        + '</div>'
        + '<div class="acct-sync-panel">'
        + '  <div class="acct-sync-copy">'
        + '    <div class="acct-sync-state" id="acctModalSyncText">' + esc(v.hintLong || v.hint) + '</div>'
        + '    <div class="acct-sync-detail">同步笔记、AI 伴读、省察与阅读进度</div>'
        + '  </div>'
        + '  <button type="button" class="acct-btn sm" id="acctSyncBtn"' + (v.action === 'none' ? ' disabled' : '') + '>' + (state.syncing ? '同步中…' : '立即同步') + '</button>'
        + '</div>'
        + '<div class="acct-modal-foot">'
        + (onAcctPage
          ? '<button type="button" class="acct-btn ghost sm" id="acctGoCenterBtn">留在用户中心</button>'
          : '<a class="acct-btn ghost sm" href="/account" id="acctGoCenterBtn">进入用户中心</a>')
        + '  <button type="button" class="acct-btn-text" id="acctSignOutBtn">退出登录</button>'
        + '</div>';
      $('acctSyncBtn').addEventListener('click', function () { syncNow(); });
      $('acctSignOutBtn').addEventListener('click', function () { doSignOut(); });
      if (onAcctPage && $('acctGoCenterBtn')) {
        $('acctGoCenterBtn').addEventListener('click', closeAuth);
      }
      return;
    }

    if (authReset) { renderResetPanel(body); return; }
    if (authPending) { renderConfirmPanel(body); return; }

    var isSignup = authMode === 'signup';
    var pwHeadExtra = isSignup
      ? '<span class="acct-note sm">至少 6 位字符</span>'
      : '<button type="button" class="acct-link" id="acctForgotBtn">忘记密码？</button>';

    body.innerHTML = '<div class="acct-tabs" role="tablist" aria-label="认证方式">'
      + '  <button type="button" class="acct-tab' + (isSignup ? '' : ' active') + '" role="tab" aria-selected="' + (!isSignup) + '" data-auth-tab="signin">登录</button>'
      + '  <button type="button" class="acct-tab' + (isSignup ? ' active' : '') + '" role="tab" aria-selected="' + isSignup + '" data-auth-tab="signup">注册</button>'
      + '</div>'
      + '<p class="acct-sub">' + (isSignup
        ? '创建账号后可多端同步笔记与进度；注册后需前往邮箱完成一次验证。'
        : '登录即可自动同步您的笔记、省察与阅读进度。') + '</p>'
      + '<div class="acct-form">'
      + '  <div class="acct-field"><div class="acct-field-head"><label for="acctEmail">邮箱</label></div>'
      + '    <input type="email" class="acct-input" id="acctEmail" autocomplete="email" placeholder="you@example.com" value="' + esc(authDraftEmail) + '"></div>'
      + pwFieldHtml('acctPw', '密码', isSignup ? '设置密码（至少 6 位）' : '输入登录密码', isSignup ? 'new-password' : 'current-password', pwHeadExtra)
      + (state.status === 'offline' ? '<p class="acct-msg err">当前暂无法连接云端，本地阅读与记笔记不受影响。</p>' : '')
      + '  <p class="acct-msg" id="acctMsg" hidden aria-live="polite"></p>'
      + '  <div class="acct-actions full">'
      + '    <button type="button" class="acct-btn" id="acctSubmitBtn">' + (isSignup ? '创建账号' : '登录') + '</button>'
      + '  </div>'
      + '</div>'
      + '<p class="acct-note sm">不登录也可完整阅读与记录，笔记始终保存在本机。</p>';

    bindPwToggles(body);

    var emailEl = $('acctEmail'), pwEl = $('acctPw'), msgEl = $('acctMsg'), submitBtn = $('acctSubmitBtn');
    function showMsg(m, isErr) { msgEl.hidden = false; msgEl.textContent = m; msgEl.className = 'acct-msg' + (isErr ? ' err' : ''); }

    var tabBtns = body.querySelectorAll('[data-auth-tab]');
    for (var i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        var nextMode = this.getAttribute('data-auth-tab');
        if (!nextMode || nextMode === authMode) return;
        authDraftEmail = (emailEl && emailEl.value || '').trim();
        authMode = nextMode;
        renderAuthBody();
      });
    }

    if ($('acctForgotBtn')) {
      $('acctForgotBtn').addEventListener('click', function () {
        authDraftEmail = (emailEl && emailEl.value || '').trim();
        authReset = { email: authDraftEmail, sent: false };
        renderAuthBody();
      });
    }

    function submit() {
      var email = (emailEl.value || '').trim();
      var pw = pwEl.value || '';
      authDraftEmail = email;
      if (!email || email.indexOf('@') < 0) { showMsg('请填写有效邮箱地址', true); emailEl.focus(); return; }
      if (pw.length < 6) { showMsg('密码至少需要 6 位', true); pwEl.focus(); return; }
      submitBtn.disabled = true;
      submitBtn.textContent = isSignup ? '正在创建…' : '正在登录…';
      var p = isSignup ? doSignUp(email, pw) : doSignIn(email, pw);
      p.then(function () {
        if (submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = isSignup ? '创建账号' : '登录';
        }
      }).catch(function (err) {
        if (submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = isSignup ? '创建账号' : '登录';
        }
        var m2 = $('acctMsg');
        if (m2) { m2.hidden = false; m2.textContent = (err && err.message) || '操作失败，请重试'; m2.className = 'acct-msg err'; }
      });
    }

    submitBtn.addEventListener('click', submit);
    pwEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    emailEl.addEventListener('input', function () { authDraftEmail = emailEl.value; });
  }

  function doResetPassword(email) {
    if (!client) return Promise.resolve({ error: { message: '云端同步未配置' } });
    var redirectTo = location.origin + '/account';
    return Promise.resolve(client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo }))
      .then(function (res) { if (res && res.error) throw res.error; return { ok: true }; })
      .catch(function (err) { return { error: normalizeAuthError(err) }; });
  }

  // 找回密码面板：输入邮箱 → 发送重置邮件（回跳 /account 自动展开改密区）
  function renderResetPanel(body) {
    if (authReset.sent) {
      body.innerHTML = '<div class="acct-step-head">'
        + '  <div class="acct-step-kicker">第 2 步 · 查收邮件</div>'
        + '  <p class="acct-note">若 <b>' + esc(authReset.email || '') + '</b> 已注册，重置密码邮件已寄出（如未收到请留意垃圾邮件）。<br>'
        + '  点击邮件中的链接即可回到用户中心直接设置新密码。</p>'
        + '</div>'
        + '<div class="acct-actions">'
        + '  <button type="button" class="acct-btn" id="acctResetBackBtn">返回登录</button>'
        + '</div>';
      $('acctResetBackBtn').addEventListener('click', function () { authReset = null; authMode = 'signin'; renderAuthBody(); });
      return;
    }

    body.innerHTML = '<div class="acct-step-head">'
      + '  <div class="acct-step-kicker">第 1 步 · 发送重置链接</div>'
      + '  <p class="acct-sub">输入您注册时使用的邮箱，我们会发送一封重置密码邮件。</p>'
      + '</div>'
      + '<div class="acct-field"><div class="acct-field-head"><label for="acctResetEmail">注册邮箱</label></div>'
      + '  <input type="email" class="acct-input" id="acctResetEmail" autocomplete="email" placeholder="you@example.com" value="' + esc(authReset.email || authDraftEmail || '') + '"></div>'
      + '<p class="acct-msg" id="acctMsg" hidden aria-live="polite"></p>'
      + '<div class="acct-actions">'
      + '  <button type="button" class="acct-btn" id="acctResetSendBtn">发送重置邮件</button>'
      + '  <button type="button" class="acct-btn ghost" id="acctResetBackBtn">返回登录</button>'
      + '</div>'
      + '<p class="acct-note sm">为防骚扰，短时间内重复发送可能触发云端限流。</p>';

    var emailEl = $('acctResetEmail'), msgEl = $('acctMsg');
    function showMsg(m, isErr) { msgEl.hidden = false; msgEl.textContent = m; msgEl.className = 'acct-msg' + (isErr ? ' err' : ''); }
    $('acctResetBackBtn').addEventListener('click', function () { authReset = null; renderAuthBody(); });
    $('acctResetSendBtn').addEventListener('click', function () {
      var email = (emailEl.value || '').trim();
      if (!email || email.indexOf('@') < 0) { showMsg('请填写有效邮箱', true); return; }
      authDraftEmail = email;
      var btn = $('acctResetSendBtn');
      btn.disabled = true;
      btn.textContent = '发送中…';
      doResetPassword(email).then(function (res) {
        if (res && res.error) { btn.disabled = false; btn.textContent = '发送重置邮件'; showMsg(res.error.message, true); return; }
        authReset = { email: email, sent: true };
        renderAuthBody();
      });
    });
    if (emailEl) emailEl.focus();
  }

  // 待邮箱确认面板：确认链接（自动登录）+ 邮件验证码（手动确认）
  function renderConfirmPanel(body) {
    body.innerHTML = '<div class="acct-step-head">'
      + '  <div class="acct-step-kicker">最后一步 · 完成邮箱验证</div>'
      + '  <p class="acct-note">验证邮件已发往 <b>' + esc(authPending.email || '') + '</b>。<br>'
      + '  点击邮件中的确认链接，或输入邮件里的数字验证码即可登录。</p>'
      + '</div>'
      + '<div class="acct-field"><div class="acct-field-head"><label for="acctCode">邮件验证码</label></div>'
      + '  <input type="text" class="acct-input acct-code" id="acctCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="输入验证码"></div>'
      + '<p class="acct-msg' + (authPending.msg ? ' err' : '') + '" id="acctMsg" aria-live="polite"' + (authPending.msg ? '' : ' hidden') + '>' + esc(authPending.msg || '') + '</p>'
      + '<div class="acct-actions">'
      + '  <button type="button" class="acct-btn" id="acctVerifyBtn">完成确认</button>'
      + '  <button type="button" class="acct-btn ghost" id="acctResendBtn">重新发送</button>'
      + '</div>'
      + '<button type="button" class="acct-link" id="acctBackBtn">更换邮箱或返回登录</button>'
      + '<p class="acct-note sm">没收到请检查垃圾邮件；验证码有时效，过期可点「重新发送」。</p>';

    var codeEl = $('acctCode'), msgEl = $('acctMsg');
    function showMsg(m, isErr) { msgEl.hidden = false; msgEl.textContent = m; msgEl.className = 'acct-msg' + (isErr ? ' err' : ''); }

    function tickResend() {
      var btn = $('acctResendBtn');
      if (!btn) return;
      var left = Math.ceil(((authPending.resendAt || 0) - Date.now()) / 1000);
      if (left > 0) { btn.disabled = true; btn.textContent = left + ' 秒后重发'; setTimeout(tickResend, 1000); }
      else { btn.disabled = false; btn.textContent = '重新发送'; }
    }

    function verify() {
      var token = (codeEl.value || '').replace(/\D/g, '');
      if (token.length < 6) { showMsg('请输入邮件中的验证码', true); return; }
      $('acctVerifyBtn').disabled = true;
      $('acctVerifyBtn').textContent = '验证中…';
      Promise.resolve(client.auth.verifyOtp({ email: authPending.email, token: token, type: 'signup' }))
        .then(function (res) {
          if (res && res.error) throw res.error;
          authPending = null;
          closeAuth();
          toast('邮箱已确认，已登录');
        })
        .catch(function (err) {
          $('acctVerifyBtn').disabled = false;
          $('acctVerifyBtn').textContent = '完成确认';
          showMsg(normalizeAuthError(err).message, true);
        });
    }

    $('acctVerifyBtn').addEventListener('click', verify);
    codeEl.addEventListener('input', function () { codeEl.value = codeEl.value.replace(/\D/g, '').slice(0, 10); });
    codeEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') verify(); });
    $('acctBackBtn').addEventListener('click', function () { authPending = null; renderAuthBody(); });
    $('acctResendBtn').addEventListener('click', function () {
      var left = Math.ceil(((authPending.resendAt || 0) - Date.now()) / 1000);
      if (left > 0) { showMsg('请 ' + left + ' 秒后再试', true); return; }
      $('acctResendBtn').disabled = true;
      Promise.resolve(client.auth.resend({ type: 'signup', email: authPending.email }))
        .then(function (res) { if (res && res.error) throw res.error; })
        .then(function () {
          authPending.resendAt = Date.now() + 60000;
          tickResend();
          showMsg('确认邮件已重新发送，请查收。', false);
        })
        .catch(function (err) { $('acctResendBtn').disabled = false; showMsg(normalizeAuthError(err).message, true); });
    });

    tickResend();
    codeEl.focus();
  }

  // ------------------------------------------------------ 本地数据管理 ---
  // 与 collectRecords() 覆盖范围一致：会同步的内容（设备偏好不在内）
  function syncableLocalKeys() {
    var out = [];
    ['guoxue_cards_v1', 'guoxue_reflect_v1', 'guoxue_ai_chats_v1', LS_READING, 'guoxue_theme', 'guoxue_pal'].forEach(function (k) {
      if (lsHas(k)) out.push(k);
    });
    books.forEach(function (b) {
      var key = b && b.key; if (!key) return;
      BOOK_SUFFIX.forEach(function (suf) {
        if (lsHas(key + suf)) out.push(key + suf);
      });
    });
    return out;
  }

  function collectLocalStats() {
    var recs = collectRecords();
    var c = { note: 0, reflect: 0, ai_chat: 0, reading_event: 0, sheng: 0, progress: 0, setting: 0 };
    recs.forEach(function (r) { if (c[r.kind] != null) c[r.kind] += 1; });
    var bytes = 0;
    syncableLocalKeys().forEach(function (k) { bytes += (k.length + lsGet(k).length) * 2; }); // UTF-16 近似
    return {
      total: recs.length,
      note: c.note, reflect: c.reflect, ai_chat: c.ai_chat, reading_event: c.reading_event,
      sheng: c.sheng, progress: c.progress, setting: c.setting,
      bytes: bytes,
      kb: Math.max(1, Math.round(bytes / 1024)),
    };
  }

  function exportLocalJson() {
    var prefs = {};
    ['guoxue_theme', 'guoxue_pal'].forEach(function (k) { var v = lsGet(k); if (v) prefs[k] = v; });
    var payload = {
      exportedAt: nowIso(),
      account: state.user && state.user.email ? { email: state.user.email } : null,
      records: collectRecords(),
      preferences: prefs,
    };
    try {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'guoxue-account-backup.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast('已导出本机数据');
    } catch (e) { toast('导出失败，请重试'); }
  }

  function clearLocalData() {
    var keys = syncableLocalKeys().concat([LS_TS, LS_TOMB, LS_SNAP]);
    keys.forEach(function (k) { try { window.localStorage.removeItem(k); } catch (e) {} });
    remoteDeletedKeys = {};
    toast('已清除本机数据');
    setTimeout(function () { location.reload(); }, 700);
  }

  // ---------------------------------------------------------- 账号安全 ---
  function changePassword(pw) {
    if (!client || !state.user) return Promise.resolve({ error: { message: '请先登录' } });
    return Promise.resolve(client.auth.updateUser({ password: pw }))
      .then(function (res) { if (res && res.error) throw res.error; return { ok: true }; })
      .catch(function (err) { return { error: normalizeAuthError(err) }; });
  }

  function signOutAll() {
    if (!client) return Promise.resolve();
    return Promise.resolve().then(function () {
      // 退出全部设备；若打包版本不支持 scope，则退回仅本机退出
      try { return client.auth.signOut({ scope: 'global' }); } catch (e) { return client.auth.signOut(); }
    }).catch(function () {}).then(function () {
      setStatus('anonymous');
      toast('已退出所有设备');
    });
  }

  // 注销账号：服务端用 service_role 删除 auth.users（sync_records 级联删除）。
  // 本机已保存的数据不主动清除，避免误删用户本地笔记。
  function deleteAccount(confirmEmail) {
    if (!client || !state.user) return Promise.resolve({ error: { message: '请先登录' } });
    var want = String(state.user.email || '').trim().toLowerCase();
    if (String(confirmEmail || '').trim().toLowerCase() !== want) {
      return Promise.resolve({ error: { message: '请输入当前邮箱以确认' } });
    }
    return Promise.resolve(client.auth.getSession())
      .then(function (res) {
        var session = res && res.data ? res.data.session : null;
        var token = session && session.access_token ? session.access_token : '';
        if (!token) throw new Error('登录状态已失效，请重新登录');
        return fetch('/api/account/delete', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: '{}',
        });
      })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || '注销失败，请稍后重试');
          return true;
        });
      })
      .then(function () {
        remoteDeletedKeys = {};
        return Promise.resolve(client.auth.signOut()).catch(function () {});
      })
      .then(function () {
        handleAuth(null);
        toast('账号已注销，本机笔记仍保留');
        setTimeout(function () { location.href = '/'; }, 1200);
        return { ok: true };
      })
      .catch(function (err) {
        return { error: { message: (err && err.message) || '注销失败，请稍后重试' } };
      });
  }

  // ------------------------------------------------------ 用户中心页面 ---
  function localStatsGridHtml(st) {
    return '<div class="acct-stats">'
      + '  <div class="acct-stat"><span class="acct-stat-val">' + st.note + '</span><span class="acct-stat-lbl">我的笔记</span></div>'
      + '  <div class="acct-stat"><span class="acct-stat-val">' + (st.ai_chat || 0) + '</span><span class="acct-stat-lbl">AI 伴读</span></div>'
      + '  <div class="acct-stat"><span class="acct-stat-val">' + ((st.reflect || 0) + (st.sheng || 0)) + '</span><span class="acct-stat-lbl">省察思考</span></div>'
      + '  <div class="acct-stat"><span class="acct-stat-val">' + st.progress + '</span><span class="acct-stat-lbl">阅读进度</span></div>'
      + '</div>';
  }

  function localDataHtml(st) {
    return localStatsGridHtml(st)
      + '<div class="acct-actions">'
      + '  <button type="button" class="acct-btn ghost sm" data-acct-local="export">导出本机备份</button>'
      + '  <button type="button" class="acct-btn ghost sm" data-acct-local="clear">清除本机数据</button>'
      + '</div>'
      + '<p class="acct-note sm">笔记、AI 伴读对话、省察与阅读进度会随账号多端同步；注音、分页、沉浸等阅读偏好仅留在当前设备。'
      + (isSignedIn() ? '登录状态下，清除本机后仍可从云端重新同步。' : '') + '</p>';
  }

  function bindLocalData(root) {
    var exportBtn = root.querySelector('[data-acct-local="export"]');
    var clearBtn = root.querySelector('[data-acct-local="clear"]');
    if (exportBtn) exportBtn.addEventListener('click', function () { exportLocalJson(); });
    if (!clearBtn) return;
    clearBtn.addEventListener('click', function () {
      if (!clearBtn._armed) {
        clearBtn._armed = true;
        clearBtn.classList.add('danger-armed');
        clearBtn.textContent = '确认清除';
        setTimeout(function () {
          if (!clearBtn.isConnected) return;
          clearBtn._armed = false;
          clearBtn.classList.remove('danger-armed');
          clearBtn.textContent = '清除本机数据';
        }, 5000);
        return;
      }
      clearLocalData();
    });
  }

  var aiLimits = { free: null, pro: null, trial: null, loaded: false };
  function ensureAiLimits() {
    if (aiLimits.loaded) return Promise.resolve(aiLimits);
    return fetch('/api/ai-config', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var lim = d && d.limits;
        if (lim) {
          if (typeof lim.free === 'number') aiLimits.free = lim.free;
          if (typeof lim.pro === 'number') aiLimits.pro = lim.pro;
          if (typeof lim.trial === 'number') aiLimits.trial = lim.trial;
        }
        aiLimits.loaded = true;
        return aiLimits;
      })
      .catch(function () { aiLimits.loaded = true; return aiLimits; });
  }

  // 每日 AI 额度文案：0 表示不限次；未取到真实值时回退到给定文案
  function aiLimitPhrase(n, fallback) {
    if (n === 0) return '不限次';
    if (typeof n === 'number' && n > 0) return '每日 ' + n + ' 次';
    return fallback;
  }

  function openEntitlementGuide() {
    var existing = document.getElementById('acctPlanModal');
    if (existing) { existing.classList.add('open'); return; }
    ensureAiLimits().then(buildEntitlementGuide);
  }

  function buildEntitlementGuide() {
    if (document.getElementById('acctPlanModal')) return;
    var freePhrase = aiLimitPhrase(aiLimits.free, '每日 5 次');
    var proPhrase = aiLimitPhrase(aiLimits.pro, '每日 100 次');
    var lifetimePhrase = (aiLimits.pro === 0) ? '不限次' : (proPhrase + '（与 Pro 同额度）');
    var trialPhrase = (typeof aiLimits.trial === 'number' && aiLimits.trial > 0)
      ? ('免费额度用尽可一次性领 ' + aiLimits.trial + ' 次 Pro 体验')
      : '';
    var mask = document.createElement('div');
    mask.className = 'acct-plan-mask open';
    mask.id = 'acctPlanModal';
    mask.setAttribute('role', 'dialog');
    mask.setAttribute('aria-modal', 'true');
    mask.setAttribute('aria-label', '权益清单与参考价格');
    mask.innerHTML = ''
      + '<div class="acct-plan-dialog">'
      + '  <div class="acct-plan-head">'
      + '    <h3>权益清单与参考价格</h3>'
      + '    <button type="button" class="acct-close" id="acctPlanClose" aria-label="关闭">×</button>'
      + '  </div>'
      + '  <div class="acct-plan-body">'
      + '    <p class="acct-note sm">所有版本均免费开放 6 部经典原文、注音、逐句译文、词释、本地笔记、标准 Markdown 导出与二维码书签图。</p>'
      + '    <div class="acct-tier-grid">'
      + '      <div class="acct-tier">'
      + '        <div class="acct-tier-top"><strong>基础共读版</strong><span class="acct-tier-price">¥0</span></div>'
      + '        <div class="acct-tier-sub">永久免费 · 默认开放</div>'
      + '        <ul>'
      + '          <li>全站 6 部典籍精校原文与译注</li>'
      + '          <li>AI 伴读：<b>' + esc(freePhrase) + '</b>' + (trialPhrase ? '（' + esc(trialPhrase) + '）' : '') + '，北京时间 00:00 刷新</li>'
      + '          <li>本地笔记与标准 Markdown / JSON 导出</li>'
      + '          <li>多端账号云端同步与二维码书签图</li>'
      + '        </ul>'
      + '      </div>'
      + '      <div class="acct-tier is-featured">'
      + '        <div class="acct-tier-top"><strong>修身智囊 Pro</strong><span class="acct-tier-price">¥19/月 · ¥128/年</span></div>'
      + '        <div class="acct-tier-sub">按月 / 按年兑换激活</div>'
      + '        <ul>'
      + '          <li>包含基础共读版全部能力</li>'
      + '          <li>AI 伴读：<b>' + esc(proPhrase) + '</b>（职场推演等全模式）</li>'
      + '          <li>Obsidian / Notion 双链知识库完整导出</li>'
      + '          <li>专属进阶深度解读优先体验</li>'
      + '        </ul>'
      + '      </div>'
      + '      <div class="acct-tier">'
      + '        <div class="acct-tier-top"><strong>终身版</strong><span class="acct-tier-price">¥298 一次买断</span></div>'
      + '        <div class="acct-tier-sub">永久有效 · 免续费</div>'
      + '        <ul>'
      + '          <li>包含修身智囊 Pro 全部权益</li>'
      + '          <li>AI 伴读：<b>' + esc(lifetimePhrase) + '</b></li>'
      + '          <li>永久双链知识库导出</li>'
      + '          <li>后续典籍与研读新功能持续开放</li>'
      + '        </ul>'
      + '      </div>'
      + '      <div class="acct-tier">'
      + '        <div class="acct-tier-top"><strong>AI 加油包</strong><span class="acct-tier-price">¥9.9 / 50 次</span></div>'
      + '        <div class="acct-tier-sub">永久不过期 · 可叠加</div>'
      + '        <ul>'
      + '          <li>仅在当日免费 / 会员额度用尽后扣减</li>'
      + '          <li>不清零、不过期、支持多次兑换叠加</li>'
      + '        </ul>'
      + '      </div>'
      + '    </div>'
      + '    <div class="acct-rule-box">'
      + '      <strong>额度刷新规则说明</strong>'
      + '      <p>伴读次数按<b>自然日（北京时间 00:00，Asia/Shanghai）</b>自动刷新重置，而非滚动 24 小时。加油包额度永久有效，不会随每日刷新清零。</p>'
      + '      <p class="acct-note sm">注：当前阶段暂未开通在线支付，上述价格为参考方案；获取兑换码后可直接在「账号」页输入激活。</p>'
      + '    </div>'
      + '  </div>'
      + '</div>';
    mask.addEventListener('click', function (e) {
      if (e.target === mask || (e.target.closest && e.target.closest('#acctPlanClose'))) {
        mask.classList.remove('open');
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mask.classList.contains('open')) mask.classList.remove('open');
    });
    document.body.appendChild(mask);
  }

  function entitlementSectionHtml() {
    var ent = entitlements;
    var signedIn = isSignedIn();
    var isPending = signedIn && entitlementsLoading;
    var planShort = isPending ? '核对中…' : (ent.plan === 'lifetime' ? '终身版' : ent.plan === 'pro' ? 'Pro 会员' : '基础共读');
    var metaTxt = isPending ? '正在核对权益…' : (ent.planLabel || '基础共读版');
    var quotaVal = isPending
      ? '—'
      : ent.unlimited
        ? '不限次'
        : ((ent.remainingToday != null ? ent.remainingToday : 0) + ' / ' + ent.dailyLimit + ' 次');
    var expText = isPending
      ? '正在从云端同步您的最新权益状态'
      : ent.plan === 'lifetime'
        ? '永久有效'
        : ent.plan === 'pro'
          ? (ent.expiresAt ? ('至 ' + fmtDate(ent.expiresAt)) : '长期有效')
          : (ent.expired ? '已到期 · 恢复免费版' : '基础阅读永久免费');
    if (!isPending && ent.aiCredits > 0) expText += ' · 加油包 ' + ent.aiCredits + ' 次';

    var unavailable = state.status === 'unconfigured';
    var redeemHint = !signedIn
      ? (unavailable
        ? '当前未接入云端账号服务，仍可免费阅读全站典籍与管理本机笔记。'
        : '输入兑换码可激活「修身智囊 Pro」或 AI 加油包；兑换需先登录账号以绑定权益。')
      : '激活「修身智囊 Pro」可解锁每日高额度 AI 职场推演与 Obsidian / Notion 双链知识库完整导出。';

    var canClaimTrial = !isPending && signedIn && !unavailable && !ent.isPro && !ent.trialGranted;

    return '<section class="acct-sec" id="acctEntitlementSec">'
      + '  <div class="acct-sec-head">'
      + '    <span class="acct-sec-t">阅读权益与 AI 额度</span>'
      + '    <div class="acct-ent-head-r">'
      + '      <span class="acct-sec-meta">' + esc(metaTxt) + '</span>'
      + '      <button type="button" class="acct-link acct-ent-guide-btn" id="acctEntGuideBtn">查看权益清单与价格</button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="acct-plan-stats' + (isPending ? ' is-loading' : '') + '">'
      + '    <div class="acct-stat"><span class="acct-stat-val acct-stat-val--sm">' + esc(planShort) + '</span><span class="acct-stat-lbl">当前版本</span></div>'
      + '    <div class="acct-stat"><span class="acct-stat-val">' + esc(quotaVal) + '</span><span class="acct-stat-lbl">今日 AI 伴读</span></div>'
      + '    <div class="acct-stat"><span class="acct-stat-val acct-stat-val--sm">' + (isPending ? '—' : esc(ent.aiCredits + ' 次')) + '</span><span class="acct-stat-lbl">永久加油包</span></div>'
      + '  </div>'
      + '  <p class="acct-note sm">' + esc(expText) + ' · 每日伴读额度按<b>北京时间 00:00</b> 自动刷新重置（非滚动 24 小时）。</p>'
      + (canClaimTrial ? (
        '<div class="acct-trial-box" id="acctTrialBox">'
        + '  <p class="acct-note sm">免费额度用尽后，可<b>一次性</b>领取 Pro 体验额度继续伴读（每个账号限一次）。</p>'
        + '  <button type="button" class="acct-btn sm" id="acctTrialBtn">免费领取 Pro 体验额度</button>'
        + '  <p class="acct-msg" id="acctTrialMsg" hidden aria-live="polite"></p>'
        + '</div>'
      ) : '')
      + (unavailable ? '' : (
        '<div class="acct-redeem-box">'
        + '  <div class="acct-field-head"><label for="acctRedeemCode">权益兑换码</label>'
        + (!signedIn ? '<button type="button" class="acct-link" id="acctRedeemLoginBtn">先登录账号</button>' : '')
        + '  </div>'
        + '  <div class="acct-redeem-row">'
        + '    <input type="text" class="acct-input acct-redeem-input" id="acctRedeemCode" autocomplete="off" maxlength="40" placeholder="输入兑换码（如 GUOXUE-PRO）">'
        + '    <button type="button" class="acct-btn sm" id="acctRedeemBtn">' + (signedIn ? '激活权益' : '登录后激活') + '</button>'
        + '  </div>'
        + '  <p class="acct-msg" id="acctRedeemMsg" hidden aria-live="polite"></p>'
        + '  <p class="acct-note sm">' + esc(redeemHint) + '</p>'
        + '</div>'
      ))
      + '</section>';
  }

  function bindEntitlementSection(root) {
    var guideBtn = root.querySelector('#acctEntGuideBtn');
    if (guideBtn) guideBtn.addEventListener('click', openEntitlementGuide);
    var loginBtn = root.querySelector('#acctRedeemLoginBtn');
    if (loginBtn) loginBtn.addEventListener('click', function () { openAccountOrAuth('signin'); });
    bindTrialBox(root);
    var btn = root.querySelector('#acctRedeemBtn');
    var inp = root.querySelector('#acctRedeemCode');
    var msgEl = root.querySelector('#acctRedeemMsg');
    if (!btn || !inp) return;
    function showRedeemMsg(m, isErr) {
      if (!msgEl) return;
      msgEl.hidden = false;
      msgEl.textContent = m;
      msgEl.className = 'acct-msg' + (isErr ? ' err' : ' ok');
    }
    function submit() {
      if (!isSignedIn()) {
        openAccountOrAuth('signin');
        return;
      }
      var code = (inp.value || '').trim();
      if (!code) { showRedeemMsg('请输入兑换码', true); inp.focus(); return; }
      btn.disabled = true;
      btn.textContent = '核销中…';
      redeemCode(code).then(function (res) {
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = '激活权益';
        }
        if (res && res.error) {
          showRedeemMsg(res.error.message || '激活失败', true);
          return;
        }
        if (inp.isConnected) inp.value = '';
        toast((res && res.message) || '兑换成功');
        var afterMsg = $('acctRedeemMsg');
        if (afterMsg) {
          afterMsg.hidden = false;
          afterMsg.textContent = (res && res.message) || '兑换成功，权益已生效';
          afterMsg.className = 'acct-msg ok';
        }
      });
    }
    btn.addEventListener('click', submit);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  }

  // 免费档「Pro 体验额度」领取入口：领取成功后入口消失（每账号仅一次）
  function bindTrialBox(root) {
    var box = root.querySelector('#acctTrialBox');
    if (!box) return;
    var btn = root.querySelector('#acctTrialBtn');
    if (!btn) return;
    // 若后端已关闭该功能（AI_TRIAL_GRANT_LIMIT=0），移除入口
    ensureAiLimits().then(function () {
      if (aiLimits.loaded && aiLimits.trial === 0 && box.isConnected && box.parentNode) {
        box.parentNode.removeChild(box);
      }
    });
    btn.addEventListener('click', function () {
      btn.disabled = true;
      btn.textContent = '领取中…';
      claimTrialCredit().then(function (res) {
        if (res && res.ok) {
          toast(res.message || '领取成功');
          if (box.isConnected && box.parentNode) box.parentNode.removeChild(box);
          return;
        }
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = '免费领取 Pro 体验额度';
        }
        var msgEl = root.querySelector('#acctTrialMsg');
        if (msgEl) {
          msgEl.hidden = false;
          msgEl.textContent = (res && res.error && res.error.message) || '领取失败，请稍后重试';
          msgEl.className = 'acct-msg err';
        }
      });
    });
  }

  // ------------------------------------------------------ 阅读足迹仪表盘 ---
  function readingStatusLabel(s) {
    return ({ want: '想读', reading: '在读', paused: '搁置', finished: '已读完', rereading: '重读中' })[s] || s || '未读';
  }
  function readingBookRowsHtml(books) {
    var RS = window.GuoxueReadingStats;
    if (!RS) return '';
    var q = String(readingUi.query || '').toLowerCase();
    var list = (books || []).filter(function (b) {
      if (readingUi.filter !== 'all' && b.status !== readingUi.filter) return false;
      if (q && String(b.book || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (readingUi.sort === 'progress') {
      list.sort(function (a, b) { return b.progressPct - a.progressPct; });
    } else if (readingUi.sort === 'name') {
      list.sort(function (a, b) { return String(a.book).localeCompare(String(b.book)); });
    } else {
      list.sort(function (a, b) { return Date.parse(b.lastReadAt || 0) - Date.parse(a.lastReadAt || 0); });
    }
    if (!list.length) return '<p class="acct-note sm">没有符合筛选条件的书籍。</p>';

    return list.map(function (b) {
      var pct = Math.max(0, Math.min(100, b.progressPct || 0));
      var chap = b.totalChapters ? ('第 ' + b.currentChapter + ' / ' + b.totalChapters + ' 章') : ('第 ' + b.currentChapter + ' 章');
      var times = b.completionCount ? ('读过 ' + b.completionCount + ' 遍') : '尚未读完';
      if (b.restartCount) times += ' · 重读 ' + b.restartCount + ' 次';
      var when = b.lastReadAt ? ('最近 ' + relTime(Date.parse(b.lastReadAt))) : '';
      var dur = b.durationMs ? RS.fmtDuration(b.durationMs) : '';
      var meta = [chap, times, when, dur].filter(Boolean).join(' · ');
      var acts = '';
      if (b.completionCount > b.restartCount) {
        acts += '<button type="button" class="acct-btn ghost sm" data-rs-act="restart" data-rs-book="' + esc(b.key) + '">重新开始</button>';
        acts += '<button type="button" class="acct-btn ghost sm" data-rs-act="undo" data-rs-book="' + esc(b.key) + '">撤销完成</button>';
      } else {
        acts += '<button type="button" class="acct-btn ghost sm" data-rs-act="finish" data-rs-book="' + esc(b.key) + '">标记读完</button>';
      }
      var opts = [['want', '想读'], ['reading', '在读'], ['paused', '搁置'], ['finished', '已读完'], ['rereading', '重读中']];
      var sel = '<select class="rs-status-select" data-rs-status-select="' + esc(b.key) + '" aria-label="设置《' + esc(b.book) + '》书架状态">'
        + opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (b.status === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select>';
      return '<div class="rs-book" data-rs-book="' + esc(b.key) + '">'
        + '<div class="rs-book-top"><a class="rs-book-name" href="/' + esc(b.key) + '/">' + esc(b.book) + '</a>'
        + '<span class="rs-chip rs-status-' + esc(b.status) + '">' + esc(readingStatusLabel(b.status)) + '</span></div>'
        + '<div class="rs-book-meta">' + esc(meta) + '</div>'
        + '<div class="rs-bar"><i style="width:' + pct + '%"></i></div>'
        + '<div class="rs-book-acts">' + acts + sel + '</div>'
        + '</div>';
    }).join('');
  }
  function readingFootprintHtml() {
    var RS = window.GuoxueReadingStats;
    if (!RS) return '';
    var o = RS.getOverview();
    var today = fmtDate(new Date());
    var goal = RS.getGoalProgress(today);
    var cal = RS.getCalendar(12);
    var ach = RS.getAchievements();
    var report = RS.getYearReport(new Date().getFullYear());

    var overview = [
      [o.reading, '在读'], [o.finished, '已读完'], [o.rereading, '重读中'],
      [RS.fmtDuration(o.totalDurationMs), '累计时长'], [o.streak + ' 天', '连续阅读'], [o.totalChapters, '累计章数'],
    ].map(function (x) {
      return '<div class="acct-stat"><span class="acct-stat-val">' + esc(String(x[0])) + '</span><span class="acct-stat-lbl">' + esc(x[1]) + '</span></div>';
    }).join('');

    var filters = [['all', '全部'], ['reading', '在读'], ['finished', '已读'], ['rereading', '重读中'], ['paused', '搁置'], ['want', '想读']];
    var filterHtml = filters.map(function (f) {
      return '<button type="button" class="rs-filter' + (readingUi.filter === f[0] ? ' active' : '') + '" data-rs-filter="' + f[0] + '">' + f[1] + '</button>';
    }).join('');

    var heat = cal.map(function (d) {
      return '<i class="rs-heat-day level-' + d.level + '" title="' + esc(d.date) + ' · ' + d.minutes + ' 分钟 / ' + d.chapters + ' 章"></i>';
    }).join('');

    var badges = ach.map(function (a) {
      return '<span class="rs-badge' + (a.unlocked ? ' unlocked' : (a.ok ? ' ready' : '')) + '" title="' + esc(a.desc) + '">' + esc(a.name) + '</span>';
    }).join('');

    return '<section class="acct-sec acct-reading" id="acctReadingSec">'
      + '<div class="acct-sec-head"><span class="acct-sec-t">阅读足迹</span>'
      + '<span class="acct-sec-meta" id="rsBookCount">' + o.bookCount + ' 部 · ' + o.totalSessions + ' 次阅读</span></div>'
      + '<div class="acct-stats rs-overview">' + overview + '</div>'
      + '<div class="rs-toolbar">'
      + '  <div class="rs-filters">' + filterHtml + '</div>'
      + '  <div class="rs-tools">'
      + '    <input type="search" class="acct-input" id="rsSearch" placeholder="搜索书名" value="' + esc(readingUi.query) + '">'
      + '    <select class="rs-status-select" id="rsSort" aria-label="排序方式">'
      + '      <option value="recent"' + (readingUi.sort === 'recent' ? ' selected' : '') + '>最近阅读</option>'
      + '      <option value="progress"' + (readingUi.sort === 'progress' ? ' selected' : '') + '>进度优先</option>'
      + '      <option value="name"' + (readingUi.sort === 'name' ? ' selected' : '') + '>书名排序</option>'
      + '    </select>'
      + '  </div>'
      + '</div>'
      + '<div id="rsBookList" class="rs-book-list">' + readingBookRowsHtml(o.books) + '</div>'
      + '<details class="acct-acc" id="rsGoalAcc">'
      + '  <summary><div class="acct-acc-sum-main"><span class="acct-acc-title">目标与打卡</span><span class="acct-acc-hint">每日目标 · 连续天数 · 近 12 周热力图</span></div><span class="acct-acc-chev" aria-hidden="true">▾</span></summary>'
      + '  <div class="acct-acc-body">'
      + '    <div class="rs-goal-grid">'
      + '      <div class="acct-field"><div class="acct-field-head"><label for="rsGoalMinutes">每日目标（分钟）</label></div><input type="number" min="1" class="acct-input" id="rsGoalMinutes" value="' + goal.targetMinutes + '"></div>'
      + '      <div class="acct-field"><div class="acct-field-head"><label for="rsGoalChapters">每日目标（章）</label></div><input type="number" min="1" class="acct-input" id="rsGoalChapters" value="' + goal.targetChapters + '"></div>'
      + '      <button type="button" class="acct-btn sm" id="rsGoalSave">保存目标</button>'
      + '    </div>'
      + '    <div class="rs-goal-progress">'
      + '      <span>今日 ' + goal.minutes + ' / ' + goal.targetMinutes + ' 分钟</span><span class="rs-bar"><i style="width:' + goal.minutesPct + '%"></i></span>'
      + '      <span>今日 ' + goal.chapters + ' / ' + goal.targetChapters + ' 章</span><span class="rs-bar"><i style="width:' + goal.chaptersPct + '%"></i></span>'
      + '    </div>'
      + '    <div class="rs-heat" aria-label="近 12 周阅读热力图">' + heat + '</div>'
      + '    <p class="acct-note sm">连续阅读 ' + o.streak + ' 天，最长连续 ' + o.longestStreak + ' 天；只有前台有效阅读才会计入。</p>'
      + '  </div>'
      + '</details>'
      + '<details class="acct-acc" id="rsReportAcc">'
      + '  <summary><div class="acct-acc-sum-main"><span class="acct-acc-title">年度回顾</span><span class="acct-acc-hint">' + report.year + ' 年阅读总览</span></div><span class="acct-acc-chev" aria-hidden="true">▾</span></summary>'
      + '  <div class="acct-acc-body">'
      + '    <p class="rs-report-text">' + esc(report.text) + '</p>'
      + '    <div class="rs-month-grid">' + report.months.map(function (m) {
          return '<div class="rs-month"><span>' + m.month + '月</span><i style="height:' + Math.min(100, Math.round(m.minutes / 3)) + '%"></i><em>' + m.minutes + '</em></div>';
        }).join('') + '</div>'
      + '    <button type="button" class="acct-btn ghost sm" data-rs-copy="' + esc(report.text) + '">复制回顾文案</button>'
      + '  </div>'
      + '</details>'
      + '<details class="acct-acc" id="rsBadgeAcc">'
      + '  <summary><div class="acct-acc-sum-main"><span class="acct-acc-title">成就徽章</span><span class="acct-acc-hint">读完、连续、笔记与时长里程碑</span></div><span class="acct-acc-chev" aria-hidden="true">▾</span></summary>'
      + '  <div class="acct-acc-body"><div class="rs-badges">' + badges + '</div></div>'
      + '</details>'
      + '</section>';
  }
  function renderReadingBooks(root) {
    var RS = window.GuoxueReadingStats;
    var host = root && root.querySelector('#rsBookList');
    if (!RS || !host) return;
    var o = RS.getOverview();
    host.innerHTML = readingBookRowsHtml(o.books);
    var cnt = root.querySelector('#rsBookCount');
    if (cnt) cnt.textContent = o.bookCount + ' 部 · ' + o.totalSessions + ' 次阅读';
  }
  function bindReadingFootprint(root) {
    var RS = window.GuoxueReadingStats;
    if (!RS || !root || !root.querySelector('#acctReadingSec')) return;

    Array.prototype.forEach.call(root.querySelectorAll('[data-rs-filter]'), function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-rs-filter') === readingUi.filter);
    });
    var sort = root.querySelector('#rsSort');
    if (sort) sort.value = readingUi.sort;
    var search = root.querySelector('#rsSearch');
    if (search) search.value = readingUi.query;

    if (!root._rsBound) {
      root._rsBound = true;
      root.addEventListener('click', function (e) {
        var f = e.target.closest('[data-rs-filter]');
        if (f) {
          readingUi.filter = f.getAttribute('data-rs-filter');
          Array.prototype.forEach.call(root.querySelectorAll('[data-rs-filter]'), function (b) {
            b.classList.toggle('active', b === f);
          });
          renderReadingBooks(root);
          return;
        }
        var act = e.target.closest('[data-rs-act]');
        if (act) {
          var key = act.getAttribute('data-rs-book');
          var kind = act.getAttribute('data-rs-act');
          if (kind === 'finish') RS.markCompletion(key);
          else if (kind === 'restart') RS.markRestart(key);
          else if (kind === 'undo') RS.undoCompletion(key);
          setTimeout(function () { renderAccountPage(); }, 0);
          return;
        }
        var copy = e.target.closest('[data-rs-copy]');
        if (copy) {
          var text = copy.getAttribute('data-rs-copy') || '';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast('回顾文案已复制'); }, function () { toast('复制失败，请手动选择'); });
          } else toast('当前浏览器不支持自动复制');
          return;
        }
        if (e.target.closest('#rsGoalSave')) {
          var m = root.querySelector('#rsGoalMinutes'), c = root.querySelector('#rsGoalChapters');
          RS.setGoal(fmtDate(new Date()), m && m.value, c && c.value);
          toast('阅读目标已保存');
          setTimeout(function () { renderAccountPage(); }, 0);
        }
      });
      root.addEventListener('input', function (e) {
        if (e.target && e.target.id === 'rsSearch') {
          readingUi.query = String(e.target.value || '').trim();
          renderReadingBooks(root);
        }
      });
      root.addEventListener('change', function (e) {
        if (!e.target) return;
        if (e.target.id === 'rsSort') {
          readingUi.sort = e.target.value;
          renderReadingBooks(root);
        } else if (e.target.hasAttribute('data-rs-status-select')) {
          RS.setShelfStatus(e.target.getAttribute('data-rs-status-select'), e.target.value);
          setTimeout(function () { renderAccountPage(); }, 0);
        }
      });
    }
  }

  function renderAccountPage() {
    var root = $('acctPageRoot');
    if (!root) return;
    var st = collectLocalStats();

    var pageHead = '<div class="acct-page-head">'
      + '  <h1 class="acct-page-h1">用户中心</h1>'
      + '  <span class="acct-page-sub">账号 · 权益额度 · 本机数据</span>'
      + '</div>';

    if (!isSignedIn()) {
      var unavailable = state.status === 'unconfigured';
      root.innerHTML = pageHead
        + '<section class="acct-hero">'
        + '  <div class="acct-hero-id">'
        + '    <div class="acct-seal lg" aria-hidden="true">读</div>'
        + '    <div class="acct-id-info">'
        + '      <div class="acct-hero-title">多端同步读书札记</div>'
        + '      <div class="acct-hero-meta">' + (unavailable
          ? '本地阅读模式 · 笔记与进度保存在当前设备'
          : '未登录 · 登录后可多端同步笔记、省察与阅读进度') + '</div>'
        + '    </div>'
        + '  </div>'
        + '  <div class="acct-hero-sync">'
        + '    <div class="acct-hero-btns">'
        + (unavailable ? '' : '<button type="button" class="acct-btn sm" id="acctPageAuthBtn">登录 / 注册</button>')
        + '      <a class="acct-btn ghost sm" href="/">返回书架</a>'
        + '    </div>'
        + '  </div>'
        + '</section>'
        + entitlementSectionHtml()
        + '<section class="acct-sec">'
        + '  <div class="acct-sec-head"><span class="acct-sec-t">本机数据</span><span class="acct-sec-meta">' + st.total + ' 条 · 约 ' + st.kb + ' KB</span></div>'
        + localDataHtml(st)
        + '</section>';
      if ($('acctPageAuthBtn')) $('acctPageAuthBtn').addEventListener('click', function () { openAccountOrAuth('signin'); });
      bindEntitlementSection(root);
      bindLocalData(root);
      return;
    }

    var u = state.user || {};
    var v = statusView();
    var created = fmtDate(u.created_at);
    var metaParts = [];
    if (created) metaParts.push('加入于 ' + created);
    if (u.id) metaParts.push('编号 ' + String(u.id).slice(0, 8));

    root.innerHTML = pageHead
      + (recoveryMode
        ? '<div class="acct-recovery-banner" role="status">已通过邮箱重置链接验证身份，请在下方「账号安全」中设置您的新密码。</div>'
        : '')
      + '<section class="acct-hero">'
      + '  <div class="acct-hero-id">'
      + '    <div class="acct-seal lg" aria-hidden="true">' + esc(sealChar(u)) + '</div>'
      + '    <div class="acct-id-info">'
      + '      <div class="acct-hero-email">' + esc(u.email || '已登录用户') + '</div>'
      + '      <div class="acct-hero-meta">' + esc(metaParts.join(' · ') || '已开启云端账号') + '</div>'
      + '    </div>'
      + '  </div>'
      + '  <div class="acct-hero-sync">'
      + '    <div class="acct-hero-sync-status" id="acctHeroSyncText">' + esc(v.hintLong || v.hint) + '</div>'
      + '    <div class="acct-hero-btns">'
      + '      <button type="button" class="acct-btn sm" id="acctHeroSyncBtn"' + (v.action === 'none' ? ' disabled' : '') + '>' + (state.syncing ? '同步中…' : '立即同步') + '</button>'
      + '      <button type="button" class="acct-btn ghost sm" id="acctPageSignOutBtn">退出登录</button>'
      + '    </div>'
      + '  </div>'
      + '</section>'
      + entitlementSectionHtml()
      + '<section class="acct-sec">'
      + '  <div class="acct-sec-head"><span class="acct-sec-t">本机与同步记录</span><span class="acct-sec-meta">' + st.total + ' 条 · 约 ' + st.kb + ' KB</span></div>'
      + localDataHtml(st)
      + '</section>'
      + '<section class="acct-sec">'
      + '  <details class="acct-acc" id="acctSafetyDetails"' + (recoveryMode ? ' open' : '') + '>'
      + '    <summary><div class="acct-acc-sum-main"><span class="acct-acc-title">账号安全</span><span class="acct-acc-hint">修改登录密码 · 退出所有已登录设备</span></div><span class="acct-acc-chev" aria-hidden="true">▾</span></summary>'
      + '    <div class="acct-acc-body">'
      + '      <div class="acct-pw-grid">'
      + pwFieldHtml('acctNewPw', '新密码', '至少 6 位', 'new-password')
      + pwFieldHtml('acctNewPw2', '确认新密码', '再次输入新密码', 'new-password')
      + '      </div>'
      + '      <p class="acct-msg" id="acctPageMsg" hidden aria-live="polite"></p>'
      + '      <div class="acct-actions">'
      + '        <button type="button" class="acct-btn sm" id="acctChangePwBtn">更新密码</button>'
      + '        <button type="button" class="acct-btn ghost sm" id="acctSignOutAllBtn">退出所有设备</button>'
      + '      </div>'
      + '      <p class="acct-note sm">「退出所有设备」会让其他浏览器或手机上的登录态同时失效；退出后本机已保存的笔记不会丢失。</p>'
      + '    </div>'
      + '  </details>'
      + '</section>'
      + '<section class="acct-sec acct-danger-zone">'
      + '  <details class="acct-acc">'
      + '    <summary><div class="acct-acc-sum-main"><span class="acct-acc-title">危险操作</span><span class="acct-acc-hint">永久注销账号并删除云端同步记录</span></div><span class="acct-acc-chev" aria-hidden="true">▾</span></summary>'
      + '    <div class="acct-acc-body">'
      + '      <p class="acct-note">注销账号会永久删除您的账号及云端保存的笔记、省察与阅读进度，操作不可撤销。本机已缓存的内容仍会保留，如需清理请在上方操作。</p>'
      + '      <div class="acct-field"><div class="acct-field-head"><label for="acctDelEmail">输入当前邮箱以确认注销</label></div>'
      + '        <input type="email" class="acct-input" id="acctDelEmail" autocomplete="off" placeholder="' + esc(u.email || '') + '"></div>'
      + '      <p class="acct-msg" id="acctDelMsg" hidden aria-live="polite"></p>'
      + '      <div class="acct-actions"><button type="button" class="acct-btn danger sm" id="acctDeleteBtn" disabled>注销账号</button></div>'
      + '    </div>'
      + '  </details>'
      + '</section>';

    bindPwToggles(root);
    bindEntitlementSection(root);
    bindLocalData(root);
    bindReadingFootprint(root);

    if ($('acctHeroSyncBtn')) $('acctHeroSyncBtn').addEventListener('click', function () { syncNow(); });
    if ($('acctPageSignOutBtn')) $('acctPageSignOutBtn').addEventListener('click', function () { doSignOut(); });

    var msgEl = $('acctPageMsg');
    function showPageMsg(m, isErr) {
      if (!msgEl) return;
      msgEl.hidden = false;
      msgEl.textContent = m;
      msgEl.className = 'acct-msg' + (isErr ? ' err' : ' ok');
    }
    $('acctChangePwBtn').addEventListener('click', function () {
      var a = $('acctNewPw'), b = $('acctNewPw2'), btn = $('acctChangePwBtn');
      var p1 = (a && a.value) || '', p2 = (b && b.value) || '';
      if (p1.length < 6) { showPageMsg('新密码至少需要 6 位', true); return; }
      if (p1 !== p2) { showPageMsg('两次输入的密码不一致', true); return; }
      btn.disabled = true;
      btn.textContent = '更新中…';
      changePassword(p1).then(function (res) {
        btn.disabled = false;
        btn.textContent = '更新密码';
        if (res && res.error) { showPageMsg(res.error.message || '修改失败，请重试', true); return; }
        if (a) a.value = '';
        if (b) b.value = '';
        recoveryMode = false;
        showPageMsg('密码已更新，后续可使用新密码登录。', false);
        toast('密码已更新');
      });
    });
    $('acctSignOutAllBtn').addEventListener('click', function () { signOutAll(); });

    var delEmail = $('acctDelEmail'), delBtn = $('acctDeleteBtn'), delMsg = $('acctDelMsg');
    function showDelMsg(m, isErr) {
      if (!delMsg) return;
      delMsg.hidden = false;
      delMsg.textContent = m;
      delMsg.className = 'acct-msg' + (isErr ? ' err' : '');
    }
    if (delEmail && delBtn) {
      delEmail.addEventListener('input', function () {
        var typed = String(delEmail.value || '').trim().toLowerCase();
        var own = String((state.user && state.user.email) || '').trim().toLowerCase();
        delBtn.disabled = !own || typed !== own;
      });
      delBtn.addEventListener('click', function () {
        delBtn.disabled = true;
        delBtn.textContent = '正在注销…';
        deleteAccount(delEmail.value).then(function (res) {
          if (res && res.error) {
            delBtn.textContent = '注销账号';
            showDelMsg(res.error.message || '注销失败，请稍后重试', true);
            var typed = String(delEmail.value || '').trim().toLowerCase();
            var own = String((state.user && state.user.email) || '').trim().toLowerCase();
            delBtn.disabled = !own || typed !== own;
          }
        });
      });
    }

    if (recoveryMode && $('acctNewPw')) {
      setTimeout(function () {
        var np = $('acctNewPw');
        if (np) np.focus();
      }, 60);
    }
  }

  function mountAccountPage() {
    var root = $('acctPageRoot');
    if (!root) return false;
    renderAccountPage();
    onChange(function () { renderAccountPage(); });
    onStatus(function () { renderAccountPage(); });
    loadBooks().then(function () { renderAccountPage(); }, function () {});
    return true;
  }

  // 阅读统计在后台写入/同步落下后，轻量重绘用户中心
  document.addEventListener('guoxue:reading-stats-changed', function () {
    if (!window.GuoxueReadingStats || !$('acctPageRoot')) return;
    clearTimeout(rsRenderTm);
    rsRenderTm = setTimeout(function () { renderAccountPage(); }, 80);
  });

  // --------------------------------------------------------------- boot ---
  function fetchJson(url, ms, headers) {
    return new Promise(function (resolve, reject) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); reject(new Error('timeout')); }, ms);
      fetch(url, { cache: 'no-store', headers: headers || undefined, signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (v) { resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  var readyResolve;
  var ready = new Promise(function (res) { readyResolve = res; });

  function boot() {
    var accountPage = mountAccountPage(); // 用户中心页：改由页面渲染，不注入顶栏按钮
    if (!accountPage) { insertNavButton(); findSurfaces(); }
    document.addEventListener('guoxue:readerready', function () { findSurfaces(); renderStatus(); });
    var dmBar = $('dmSyncBar'); if (dmBar) mountSyncBar(dmBar);

    document.addEventListener('visibilitychange', function () { if (!document.hidden) syncNow(); });
    window.addEventListener('focus', function () { syncNow(); });

    // 点击委托：同步状态条内按钮
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-acct-action]') : null;
      if (!t) return;
      runAction(t.getAttribute('data-acct-action'));
    });

    fetchJson(CONFIG_URL, 3000).then(function (cfg) {
      var anonKey = cfg && cfg.anonKey ? String(cfg.anonKey).trim() : '';
      if (!anonKey || !window.supabase || !window.supabase.createClient) {
        setStatus('unconfigured');
        refreshEntitlements();
        renderAuthBody();
        readyResolve(api);
        return;
      }
      var base = cfg.url || '/api/sb';
      if (base.charAt(0) === '/') base = location.origin + base; // 必须为绝对同源地址
      client = window.supabase.createClient(base, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });

      client.auth.onAuthStateChange(function (event, session) {
        if (event === 'PASSWORD_RECOVERY') {
          recoveryMode = true;
          handleAuth(session);
          toast('已通过邮件链接验证，请在下方设置新密码');
          renderAccountPage();
          return;
        }
        handleAuth(session);
        if (event === 'SIGNED_IN' && session && session.user) {
          if (authPending) { authPending = null; closeAuth(); toast('邮箱已确认，已登录'); }
          else if ($('acctMask') && $('acctMask').classList.contains('open')) closeAuth();
        }
      });

      // 邮件确认链接失效 / 被重复点击时，URL hash 带回错误信息
      var hashErr = hashAuthError();
      if (hashErr) setTimeout(function () { toast(hashErr); }, 400);

      loadBooks();

      Promise.resolve(client.auth.getSession()).then(function (res) {
        handleAuth(res && res.data ? res.data.session : null);
        return fetchJson(HEALTH_URL, 2000, { apikey: anonKey }).then(function () {}, function () {
          if (!state.user) setStatus('offline');
        });
      }).catch(function () {
        if (!state.user) setStatus('offline');
      }).then(function () {
        renderAuthBody();
        readyResolve(api);
      });
    }).catch(function () {
      setStatus('unconfigured');
      refreshEntitlements();
      readyResolve(api);
    });
  }

  // --------------------------------------------------------- 对外 API ----
  var api = {
    ready: ready,
    state: state,
    isSignedIn: isSignedIn,
    getUser: getUser,
    getAccessToken: getAccessToken,
    getEntitlements: getEntitlements,
    setEntitlements: setEntitlements,
    refreshEntitlements: refreshEntitlements,
    redeemCode: redeemCode,
    claimTrialCredit: claimTrialCredit,
    onChange: onChange,
    onStatus: onStatus,
    onEntitlementChange: onEntitlementChange,
    openAuth: openAuth,
    signUp: doSignUp,
    signIn: doSignIn,
    signOut: doSignOut,
    notifyDirty: notifyDirty,
    syncNow: syncNow,
    mountSyncBar: mountSyncBar,
    openPanel: openPanel,
    mountAccountPage: mountAccountPage,
    collectLocalStats: collectLocalStats,
    exportLocalJson: exportLocalJson,
    clearLocalData: clearLocalData,
    changePassword: changePassword,
    signOutAll: signOutAll,
    deleteAccount: deleteAccount,
    readingFootprintHtml: readingFootprintHtml,
    bindReadingFootprint: bindReadingFootprint,
    openEntitlementGuide: openEntitlementGuide,
  };

  window.GuoxueAccount = api;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

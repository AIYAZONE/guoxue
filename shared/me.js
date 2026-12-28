/* 国学经典共读 · 统一「我的」个人空间控制器（5 栏重构版）
 * - 栏目：学习路线 / 阅读 / 笔记 / 伴读 / 账号（兼容 ?tab=progress → reading）
 * - 安全零依赖 Markdown 渲染（先 HTML 转义再解析）
 * - 大量笔记与伴读记录：桌面端左列表右详情（主从视图），移动端折叠卡片 + 分页加载
 * - 100% 复用原有 localStorage 键值、删除标记(deleteIntent)与云端同步协议
 */
(function () {
  'use strict';

  var LS_CARDS = 'guoxue_cards_v1';
  var LS_AI_CHATS = 'guoxue_ai_chats_v1';
  var LS_REFLECT = 'guoxue_reflect_v1';
  var LS_JUMP = 'guoxue_deep_jump_v1';
  var AI_DELETE_INTENT = 'explicit-ai-delete-v1';
  var PAGE_SIZE = 30;

  var AI_MODE_LABELS = {
    probe: '启发追问',
    cross: '跨书对照',
    quiz: '情境自测',
    apply: '生活印证',
    scenario: '职场推演'
  };

  var PALS = [
    { id: 'e', name: '松烟朱印', c: '#9e2e26' },
    { id: 'a', name: '纸墨褐', c: '#7a4d2b' },
    { id: 'b', name: '朱砂', c: '#9c322b' },
    { id: 'c', name: '黛青', c: '#2a4f66' },
    { id: 'd', name: '竹绿', c: '#3c5f45' }
  ];

  var state = {
    tab: 'reading',
    books: [],
    bookMap: {},
    notesQuery: '',
    notesBook: 'all',
    notesLimit: PAGE_SIZE,
    activeNoteId: '',
    aiQuery: '',
    aiBook: 'all',
    aiLimit: PAGE_SIZE,
    activeAiKey: '',
    kbGateOpen: false,
    crossIndex: null
  };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg) {
    var el = $('siteToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'siteToast';
      el.className = 'site-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function lsGetJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function lsSetJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      return false;
    }
    if (window.GuoxueAccount && window.GuoxueAccount.notifyDirty) {
      window.GuoxueAccount.notifyDirty(key);
    }
    return true;
  }

  function getNotes() {
    var arr = lsGetJson(LS_CARDS, []);
    return Array.isArray(arr) ? arr : [];
  }

  function getAiChatsRaw() {
    var map = lsGetJson(LS_AI_CHATS, {});
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  }

  function getAiList() {
    var map = getAiChatsRaw();
    var out = [];
    Object.keys(map).forEach(function (k) {
      var rec = map[k];
      if (!rec || typeof rec !== 'object') return;
      if (!Array.isArray(rec.messages) || !rec.messages.length) return;
      var item = {};
      Object.keys(rec).forEach(function (p) { item[p] = rec[p]; });
      item._k = k;
      out.push(item);
    });
    out.sort(function (a, b) {
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return out;
  }

  function getReflects() {
    var m = lsGetJson(LS_REFLECT, {});
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }

  function readSetFor(bookKey) {
    try {
      var raw = localStorage.getItem(bookKey + '_read_v1');
      var obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) { return {}; }
  }

  function realReadCount(bookKey, total) {
    var r = readSetFor(bookKey);
    var cnt = 0;
    Object.keys(r).forEach(function (k) {
      var n = parseInt(k, 10);
      if (r[k] && n >= 1 && (!total || n <= total)) cnt++;
    });
    return cnt;
  }

  function lastRead(bookKey) {
    try { return parseInt(localStorage.getItem(bookKey + '_last_v1') || '0', 10) || 0; } catch (e) { return 0; }
  }

  function bookTitleByKey(key) {
    return (state.bookMap[key] && state.bookMap[key].book) || key;
  }

  function cleanAiText(s) {
    return String(s || '').trim()
      .replace(/\n?AI 服务响应异常[\s\S]*$/, '')
      .replace(/\n?AI 伴读失败[\s\S]*$/, '')
      .replace(/\n?（已停止）[\s\S]*$/, '')
      .trim();
  }

  function nextAiTimestamp(rec) {
    var prev = Date.parse(rec && rec.updatedAt);
    return new Date(Math.max(Date.now(), isFinite(prev) ? prev + 1 : 0)).toISOString();
  }

  function formatShortTime(iso) {
    if (!iso) return '';
    var ts = Date.parse(iso);
    if (!isFinite(ts)) return String(iso).slice(0, 10);
    var diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + ' 天前';
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function plainSnippet(raw, maxLen) {
    var s = String(raw || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/^[#>\-*+\d.)\s]+/gm, '')
      .replace(/[*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!maxLen || s.length <= maxLen) return s;
    return s.slice(0, maxLen) + '…';
  }

  /* ── 安全零依赖 Markdown 解析器（先 HTML 转义再格式化） ── */
  function formatInlineMd(escapedLine) {
    // 保护行内代码避免内部星号被解析
    var codes = [];
    var s = escapedLine.replace(/`([^`]+)`/g, function (_, code) {
      codes.push('<code>' + code + '</code>');
      return '\u0000C' + (codes.length - 1) + '\u0000';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000C(\d+)\u0000/g, function (_, idx) { return codes[+idx] || ''; });
    return s;
  }

  function renderMdBlock(rawBlock) {
    var text = String(rawBlock == null ? '' : rawBlock).replace(/\r\n?/g, '\n');
    if (!text.trim()) return '';
    var lines = text.split('\n');
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];
      var trim = line.trim();
      if (!trim) { i++; continue; }

      // 分隔线
      if (/^([-*_]){3,}$/.test(trim)) {
        out.push('<hr class="md-hr">');
        i++;
        continue;
      }

      // 标题 # / ## / ### / ####
      var hm = line.match(/^(#{1,4})\s+(.*)$/);
      if (hm) {
        var lvl = Math.min(4, hm[1].length);
        var cls = 'md-h md-h' + lvl;
        out.push('<div class="' + cls + '">' + formatInlineMd(esc(hm[2].trim())) + '</div>');
        i++;
        continue;
      }

      // 引用块 > ...
      if (/^\s*>\s?/.test(line)) {
        var qLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote class="md-quote">' + renderMdBlock(qLines.join('\n')) + '</blockquote>');
        continue;
      }

      // 无序列表 - / * / •
      if (/^\s*[-*•]\s+/.test(line)) {
        var ul = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          ul.push('<li>' + formatInlineMd(esc(lines[i].replace(/^\s*[-*•]\s+/, ''))) + '</li>');
          i++;
        }
        out.push('<ul class="md-list">' + ul.join('') + '</ul>');
        continue;
      }

      // 有序列表 1. / 2.
      if (/^\s*\d+[.、)]\s+/.test(line)) {
        var ol = [];
        while (i < lines.length && /^\s*\d+[.、)]\s+/.test(lines[i])) {
          ol.push('<li>' + formatInlineMd(esc(lines[i].replace(/^\s*\d+[.、)]\s+/, ''))) + '</li>');
          i++;
        }
        out.push('<ol class="md-list">' + ol.join('') + '</ol>');
        continue;
      }

      // 普通段落（直到空行或块级语法起点）
      var pLines = [];
      while (i < lines.length) {
        var l = lines[i];
        var lt = l.trim();
        if (!lt) break;
        if (/^([-*_]){3,}$/.test(lt) || /^(#{1,4})\s+/.test(l) || /^\s*>\s?/.test(l) || /^\s*[-*•]\s+/.test(l) || /^\s*\d+[.、)]\s+/.test(l)) {
          break;
        }
        pLines.push(formatInlineMd(esc(l)));
        i++;
      }
      if (pLines.length) out.push('<p class="note-para">' + pLines.join('<br>') + '</p>');
    }
    return out.join('');
  }

  function renderNoteHtml(raw) {
    var text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').trim();
    if (!text) return '';
    // 检测对话摘录格式（我：... / 伴读：...）
    var roleLineRe = /^(伴读|我)\s*[:：]\s*(.*)$/;
    var lines = text.split('\n');
    var hasRoleStart = roleLineRe.test(lines[0]);
    if (!hasRoleStart) {
      var hits = 0;
      for (var k = 0; k < lines.length; k++) if (roleLineRe.test(lines[k])) hits++;
      hasRoleStart = hits >= 2;
    }
    if (!hasRoleStart) {
      return '<div class="md-body">' + renderMdBlock(text) + '</div>';
    }
    var segments = [];
    var cur = null;
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(roleLineRe);
      if (m) {
        if (cur) segments.push(cur);
        cur = { role: m[1], lines: [m[2]] };
      } else if (cur) {
        cur.lines.push(lines[i]);
      } else {
        segments.push({ role: '', lines: [lines[i]] });
      }
    }
    if (cur) segments.push(cur);

    return segments.map(function (seg) {
      var body = renderMdBlock(seg.lines.join('\n'));
      if (!body) return '';
      if (seg.role === '我' || seg.role === '伴读') {
        var kind = seg.role === '我' ? 'me' : 'ai';
        return '<div class="note-turn note-turn-' + kind + '">'
          + '<span class="note-turn-role">' + esc(seg.role) + '</span>'
          + '<div class="note-turn-text md-body">' + body + '</div>'
          + '</div>';
      }
      return '<div class="md-body">' + body + '</div>';
    }).join('');
  }

  function downloadFile(content, filename, mime) {
    var blob = new Blob([content], { type: mime });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function jumpTo(bookKey, chN, paraIdx, tab) {
    try {
      sessionStorage.setItem(LS_JUMP, JSON.stringify({
        bookKey: bookKey,
        chapterN: Number(chN) || 1,
        paraIndex: Number(paraIdx) || 0,
        tab: tab || ''
      }));
    } catch (e) {}
    location.href = '/' + encodeURIComponent(bookKey) + '/#ch-' + (Number(chN) || 1);
  }

  /* ── 外观控制（配色 + 夜览） ── */
  function initAppearanceControls() {
    function getPal() { try { return localStorage.getItem('guoxue_pal') || 'e'; } catch (e) { return 'e'; } }
    function renderPal() {
      var menu = $('palMenu');
      if (!menu) return;
      var cur = getPal();
      menu.innerHTML = PALS.map(function (p) {
        return '<button type="button" data-pal-id="' + p.id + '" class="' + (p.id === cur ? 'on' : '') + '">'
          + '<span class="dot" style="background:' + p.c + '"></span>' + p.name + '</button>';
      }).join('');
    }
    function apply(t) {
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.setAttribute('data-pal', getPal());
      if (window.GuoxueAppearance) window.GuoxueAppearance.sync();
      var b = $('themeBtn');
      if (b) {
        b.textContent = t === 'dark' ? '日间' : '夜览';
        b.setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
      }
      renderPal();
    }
    var tb = $('themeBtn');
    if (tb) tb.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('guoxue_theme', cur); } catch (e) {}
      if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty('guoxue_theme');
      apply(cur);
    });
    var pm = $('palMenu');
    if (pm) pm.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-pal-id]') : null;
      if (!b) return;
      try { localStorage.setItem('guoxue_pal', b.getAttribute('data-pal-id')); } catch (err) {}
      if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty('guoxue_pal');
      apply(document.documentElement.getAttribute('data-theme') || 'light');
      var pick = $('palPick');
      if (pick) pick.removeAttribute('open');
    });
    document.addEventListener('click', function (e) {
      var pick = $('palPick');
      if (pick && pick.open && !pick.contains(e.target)) pick.removeAttribute('open');
      var exp = $('meExportMenu');
      if (exp && exp.open && !exp.contains(e.target)) exp.removeAttribute('open');
    });
    apply(document.documentElement.getAttribute('data-theme') || 'light');
  }

  /* ── 左侧身份摘要与 5 栏计数 ── */
  function renderRail() {
    var acc = window.GuoxueAccount;
    var signedIn = !!(acc && acc.isSignedIn && acc.isSignedIn());
    var user = signedIn && acc.getUser ? acc.getUser() : null;
    var status = acc && acc.state ? acc.state.status : 'unconfigured';

    var sealEl = $('meSeal');
    var nameEl = $('meProfileName');
    var stEl = $('meProfileStatus');
    var actEl = $('meProfileAct');

    if (signedIn && user) {
      var email = String(user.email || '已登录');
      if (sealEl) sealEl.textContent = email.charAt(0).toUpperCase() || '读';
      if (nameEl) nameEl.textContent = email;
      if (stEl) stEl.textContent = acc.state.syncing ? '正在同步…' : '已开启多端同步';
      if (actEl) {
        actEl.textContent = acc.state.syncing ? '同步中…' : '立即同步';
        actEl.dataset.act = 'sync';
      }
    } else {
      if (sealEl) sealEl.textContent = '读';
      if (nameEl) nameEl.textContent = status === 'unconfigured' ? '本地阅读模式' : '未登录访客';
      if (stEl) stEl.textContent = '笔记与进度保存在本机';
      if (actEl) {
        actEl.textContent = status === 'unconfigured' ? '管理本机数据' : '登录多端同步';
        actEl.dataset.act = status === 'unconfigured' ? 'account' : 'auth';
      }
    }

    var GL = window.GuoxueLearning;
    var ck = GL ? GL.getCheckin() : { totalDays: 0, todayDone: false };
    if (stEl && ck.totalDays > 0) {
      stEl.textContent = (signedIn ? '已开启多端同步' : '本机保存') + ' · 已熏陶 ' + ck.totalDays + ' 天';
    }

    var routesCnt = (GL && Array.isArray(GL.ROUTES)) ? GL.ROUTES.length : 0;
    var notesCnt = getNotes().length;
    var aiCnt = getAiList().length;
    var totalRealCh = state.books.reduce(function (sum, b) {
      return sum + realReadCount(b.key, parseInt(b.total, 10) || 0);
    }, 0);

    if ($('meCountRoutes')) $('meCountRoutes').textContent = routesCnt > 0 ? String(routesCnt) : '';
    if ($('meCountReading')) $('meCountReading').textContent = totalRealCh > 0 ? String(totalRealCh) : '';
    if ($('meCountNotes')) $('meCountNotes').textContent = notesCnt > 0 ? String(notesCnt) : '';
    if ($('meCountAi')) $('meCountAi').textContent = aiCnt > 0 ? String(aiCnt) : '';

    var items = document.querySelectorAll('#meNav [data-me-tab]');
    for (var i = 0; i < items.length; i++) {
      var active = items[i].getAttribute('data-me-tab') === state.tab;
      items[i].classList.toggle('is-active', active);
      items[i].setAttribute('aria-current', active ? 'page' : 'false');
    }
  }

  function bookOptionsHtml(selected) {
    return '<option value="all">全部典籍</option>' + state.books.map(function (b) {
      return '<option value="' + esc(b.key) + '"' + (selected === b.key ? ' selected' : '') + '>' + esc(b.book) + '</option>';
    }).join('');
  }

  /* ── 导出逻辑 ── */
  function exportMarkdown() {
    var notes = getNotes();
    var lines = ['# 国学经典共读 · 我的笔记', '', '导出时间：' + new Date().toLocaleString('zh-CN'), ''];
    if (notes.length) {
      lines.push('## 一、划词与句段笔记（' + notes.length + ' 条）', '');
      notes.forEach(function (c, i) {
        lines.push('### ' + (i + 1) + '. 《' + c.bookName + '》' + c.chapterLabel);
        lines.push('> ' + c.quote);
        lines.push('');
        lines.push(c.note);
        if (c.tags && c.tags.length) lines.push('', '标签：' + c.tags.map(function (t) { return '#' + t; }).join(' '));
        if (c.compareRef) lines.push('对照：《' + c.compareRef.bookName + '》' + c.compareRef.chapterLabel);
        lines.push('');
      });
    }
    var hasSheng = false;
    state.books.forEach(function (b) {
      try {
        var raw = localStorage.getItem(b.key + '_sheng_') || localStorage.getItem(b.key + '_sheng_v1');
        if (!raw) return;
        var obj = JSON.parse(raw);
        Object.keys(obj).forEach(function (chN) {
          if (obj[chN] && String(obj[chN]).trim()) {
            if (!hasSheng) { lines.push('## 二、各章省察手记', ''); hasSheng = true; }
            lines.push('- **《' + b.book + '》第 ' + chN + ' 章**：' + String(obj[chN]).trim());
          }
        });
      } catch (e) {}
    });
    if (!notes.length && !hasSheng) { toast('暂无可导出的笔记'); return; }
    downloadFile(lines.join('\n'), '国学共读我的笔记.md', 'text/markdown;charset=utf-8');
    toast('已导出 Markdown 笔记');
  }

  function exportJson() {
    var notes = getNotes();
    if (!notes.length) { toast('暂无笔记可备份'); return; }
    downloadFile(JSON.stringify(notes, null, 2), 'guoxue-notes-backup.json', 'application/json;charset=utf-8');
    toast('已备份 ' + notes.length + ' 条笔记');
  }

  function ensureCrossIndex() {
    if (state.crossIndex) return Promise.resolve(state.crossIndex);
    return fetch('/api/cross-index')
      .then(function (r) { return r.ok ? r.json() : { passages: [], concepts: [] }; })
      .then(function (d) { state.crossIndex = d; return d; })
      .catch(function () { return { passages: [], concepts: [] }; });
  }

  function quoteBlockLines(prefix, text) {
    return String(text || '').replace(/\r\n?/g, '\n').split('\n').map(function (ln) { return prefix + ln; });
  }

  function exportKnowledgeBase(sampleOnly) {
    ensureCrossIndex().then(function (idx) {
      var notesAll = getNotes();
      var reflects = getReflects();
      var shengList = [];
      state.books.forEach(function (b) {
        try {
          var raw = localStorage.getItem(b.key + '_sheng_') || localStorage.getItem(b.key + '_sheng_v1');
          if (!raw) return;
          var obj = JSON.parse(raw);
          Object.keys(obj).forEach(function (chN) {
            var val = obj[chN] ? String(obj[chN]).trim() : '';
            if (val) shengList.push({ bookKey: b.key, bookName: b.book, chN: chN, text: val });
          });
        } catch (e) {}
      });
      if (!notesAll.length && !shengList.length) { toast('暂无可导出的笔记或省察记录'); return; }

      var notes = sampleOnly ? notesAll.slice(0, 3) : notesAll;
      var shengs = sampleOnly ? shengList.slice(0, 2) : shengList;
      var conceptMap = {};
      (idx.concepts || []).forEach(function (c) { conceptMap[c.id] = c.name; });
      var passageConcepts = {};
      (idx.passages || []).forEach(function (p) { if (p && p.id) passageConcepts[p.id] = p.concepts || []; });

      var lines = [
        '---',
        'title: 国学经典共读 · 双链知识库' + (sampleOnly ? '（示例）' : ''),
        'format: obsidian-notion-kb',
        'exported_at: ' + new Date().toISOString(),
        'notes_count: ' + notes.length,
        '---',
        '',
        '# 国学经典共读 · 双链知识库' + (sampleOnly ? '（前 3 条示例）' : ''),
        ''
      ];
      notes.forEach(function (c, i) {
        var pid = c.bookKey + ':' + c.chapterN + ':' + c.paraIndex;
        var bookLink = '[[' + c.bookName + '/' + c.chapterLabel + ']]';
        var matchedNames = (passageConcepts[pid] || []).map(function (id) { return conceptMap[id] || id; });
        lines.push('### ' + (i + 1) + '. ' + bookLink + ' · 第 ' + ((c.paraIndex || 0) + 1) + ' 段', '');
        lines.push('> [!quote] 原文 · [[' + c.bookName + ']]');
        quoteBlockLines('> ', c.quote).forEach(function (ln) { lines.push(ln); });
        lines.push('', '> [!note] 思考札记');
        quoteBlockLines('> ', c.note).forEach(function (ln) { lines.push(ln); });
        var refObj = reflects[pid];
        if (refObj && refObj.answer && String(refObj.answer).trim()) {
          lines.push('', '> [!question] 本段自省');
          quoteBlockLines('> ', String(refObj.answer).trim()).forEach(function (ln) { lines.push(ln); });
        }
        lines.push('');
        if (matchedNames.length) lines.push('- 所属母题：' + matchedNames.map(function (n) { return '[[母题/' + n + ']]'; }).join(' · '));
        if (c.tags && c.tags.length) lines.push('- 标签：' + c.tags.map(function (t) { return '#' + t; }).join(' '));
        lines.push('');
      });
      if (shengs.length) {
        lines.push('## 章节省察档案', '');
        shengs.forEach(function (s) {
          lines.push('- [[' + s.bookName + '/第 ' + s.chN + ' 章]]：' + s.text.replace(/\r?\n+/g, ' '));
        });
      }
      downloadFile(lines.join('\n'), sampleOnly ? '国学共读-双链知识库示例.md' : '国学共读-双链知识库.md', 'text/markdown;charset=utf-8');
      toast(sampleOnly ? '已导出双链知识库示例（前 3 条）' : '已导出完整双链知识库');
    });
  }

  /* ── 面板一：学习路线（独立栏目） ── */
  function renderRoutesPanel() {
    var root = $('mePanelRoutes');
    if (!root) return;
    var GL = window.GuoxueLearning;
    if (!GL || !Array.isArray(GL.ROUTES) || !GL.ROUTES.length) {
      root.innerHTML = '<div class="me-empty"><p>正在载入学习路线…</p></div>';
      return;
    }
    var routesHtml = GL.ROUTES.map(function (rt, idx) {
      var prog = GL.getRouteProgress(rt);
      var isOpen = idx === 0 || (prog.done > 0 && prog.done < prog.total);
      var stepsHtml = prog.steps.map(function (st, si) {
        return '<a class="me-step' + (st.done ? ' is-done' : '') + '" href="/' + esc(st.bookKey) + '/#ch-' + st.n + '">'
          + '  <span class="me-step-mark">' + (st.done ? '✓' : (si + 1)) + '</span>'
          + '  <span class="me-step-main">'
          + '    <span class="me-step-name">《' + esc(st.bookName) + '》· ' + esc(st.label) + '</span>'
          + '    <span class="me-step-tip">' + esc(st.tip) + '</span>'
          + '  </span>'
          + '  <span class="me-step-go">' + (st.done ? '重温' : '去读 →') + '</span>'
          + '</a>';
      }).join('');
      return '<details class="me-route"' + (isOpen ? ' open' : '') + '>'
        + '  <summary>'
        + '    <div class="me-route-head">'
        + '      <div class="me-route-title-wrap">'
        + '        <span class="me-route-title">' + esc(rt.title) + '</span>'
        + '        <span class="me-route-tag">' + esc(rt.tag) + '</span>'
        + '      </div>'
        + '      <span class="me-route-meta">' + prog.done + ' / ' + prog.total + ' 站 · ' + prog.pct + '%</span>'
        + '    </div>'
        + '    <div class="me-route-desc">' + esc(rt.desc) + '</div>'
        + '    <div class="me-prog-bar"><i style="width:' + prog.pct + '%"></i></div>'
        + '  </summary>'
        + '  <div class="me-route-steps">' + stepsHtml + '</div>'
        + '</details>';
    }).join('');

    root.innerHTML = ''
      + '<div class="me-sec-head">'
      + '  <h2 class="me-sec-title">学习路线</h2>'
      + '  <span class="me-sec-meta">共 ' + GL.ROUTES.length + ' 条进阶路线 · 自动同步真实已读进度</span>'
      + '</div>'
      + '<p class="me-lead">按处境与修身阶次编排跨书精读次序，每章完成静读或手动标为已读后自动点亮。</p>'
      + '<div class="me-route-list">' + routesHtml + '</div>';
  }

  /* ── 面板二：阅读（整合典籍真实进度 + 足迹仪表盘 + 省察手记） ── */
  function renderReadingPanel() {
    var root = $('mePanelReading');
    if (!root) return;
    var notes = getNotes();
    var aiList = getAiList();
    var noteCounts = {}, aiCounts = {};
    notes.forEach(function (n) { if (n && n.bookKey) noteCounts[n.bookKey] = (noteCounts[n.bookKey] || 0) + 1; });
    aiList.forEach(function (a) { if (a && a.bookKey) aiCounts[a.bookKey] = (aiCounts[a.bookKey] || 0) + 1; });

    var totalRealCh = 0;
    var rowsHtml = state.books.map(function (b) {
      var total = parseInt(b.total, 10) || 0;
      var readCnt = realReadCount(b.key, total);
      totalRealCh += readCnt;
      var cur = lastRead(b.key);
      var pct = total > 0 ? Math.min(100, Math.round(readCnt / total * 100)) : 0;
      var parts = [];
      if (cur > 0) parts.push('上次浏览第 ' + cur + ' 章');
      if (noteCounts[b.key]) parts.push('笔记 ' + noteCounts[b.key]);
      if (aiCounts[b.key]) parts.push('伴读 ' + aiCounts[b.key]);
      var statTxt = '已读 ' + readCnt + ' / ' + total + ' 章 · ' + pct + '%';
      var goHref = '/' + esc(b.key) + '/' + (cur > 0 ? '#ch-' + cur : '#ch-1');
      var goText = cur > 0 ? ('继续第 ' + cur + ' 章 →') : '展卷开始 →';
      return '<div class="me-prog-row">'
        + '  <div class="me-prog-main">'
        + '    <div class="me-prog-head">'
        + '      <a class="me-prog-title" href="' + goHref + '">' + esc(b.book) + '<span class="me-prog-cat">' + esc(b.cat || '') + '</span></a>'
        + '      <span class="me-prog-stat">' + esc(statTxt) + '</span>'
        + '    </div>'
        + '    <div class="me-prog-bar"><i style="width:' + pct + '%"></i></div>'
        + (parts.length ? '<div class="me-prog-sub">' + esc(parts.join(' · ')) + '</div>' : '')
        + '  </div>'
        + '  <a class="ws-text-action' + (cur > 0 ? ' is-primary' : '') + '" href="' + goHref + '">' + goText + '</a>'
        + '</div>';
    }).join('');

    var shengItems = [];
    state.books.forEach(function (b) {
      try {
        var raw = localStorage.getItem(b.key + '_sheng_') || localStorage.getItem(b.key + '_sheng_v1');
        if (!raw) return;
        var obj = JSON.parse(raw);
        Object.keys(obj).forEach(function (chN) {
          var txt = obj[chN] ? String(obj[chN]).trim() : '';
          if (txt) shengItems.push({ bookKey: b.key, bookName: b.book, chN: chN, text: txt });
        });
      } catch (e) {}
    });

    var shengHtml = shengItems.length
      ? '<section class="me-sheng-sec">'
        + '  <div class="me-sec-head">'
        + '    <h3 class="me-sec-title" style="font-size:20px">章节省察手记</h3>'
        + '    <span class="me-sec-meta">共 ' + shengItems.length + ' 则</span>'
        + '  </div>'
        + '  <div class="me-list">'
        + shengItems.map(function (s) {
          return '<article class="me-entry">'
            + '  <div class="me-entry-top">'
            + '    <a class="me-entry-loc" href="/' + esc(s.bookKey) + '/#ch-' + esc(s.chN) + '">《' + esc(s.bookName) + '》 · 第 ' + esc(s.chN) + ' 章</a>'
            + '  </div>'
            + '  <div class="me-entry-note">' + renderNoteHtml(s.text) + '</div>'
            + '</article>';
        }).join('')
        + '  </div>'
        + '</section>'
      : '';

    var GL = window.GuoxueLearning;
    var ck = GL ? GL.getCheckin() : { totalDays: 0, todayDone: false };

    var ritualHtml = '<div class="me-ritual-strip">'
      + '  <div class="me-ritual-stats">'
      + '    <div class="me-ritual-item"><span class="me-ritual-num">' + ck.totalDays + '</span><span class="me-ritual-lbl">累计熏陶天</span></div>'
      + '    <div class="me-ritual-item"><span class="me-ritual-num">' + totalRealCh + '</span><span class="me-ritual-lbl">真实已读章</span></div>'
      + '    <div class="me-ritual-item"><span class="me-ritual-num">' + notes.length + '</span><span class="me-ritual-lbl">我的笔记</span></div>'
      + '  </div>'
      + '  <button type="button" class="me-checkin-btn' + (ck.todayDone ? ' is-done' : '') + '" id="meCheckinBtn">'
      + (ck.todayDone ? '✓ 今日已熏陶' : '记今日一读') + '</button>'
      + '</div>';

    var footprintHtml = '';
    if (window.GuoxueAccount && typeof window.GuoxueAccount.readingFootprintHtml === 'function') {
      footprintHtml = '<div class="me-footprint-embed">' + window.GuoxueAccount.readingFootprintHtml() + '</div>';
    }

    root.innerHTML = ritualHtml
      + '<div class="me-sec-head">'
      + '  <h2 class="me-sec-title">典籍阅读进度</h2>'
      + '  <span class="me-sec-meta">静读达标或手动勾选计入已读</span>'
      + '</div>'
      + '<div class="me-prog-list">' + (rowsHtml || '<div class="me-empty"><p>正在读取书目进度…</p></div>') + '</div>'
      + footprintHtml
      + shengHtml;

    var ckBtn = $('meCheckinBtn');
    if (ckBtn && GL) {
      ckBtn.addEventListener('click', function () {
        if (GL.getCheckin().todayDone) return;
        GL.markToday({});
        renderRail();
        renderReadingPanel();
        toast('已记下今日熏陶，静心积跬步');
      });
    }
    if (window.GuoxueAccount && typeof window.GuoxueAccount.bindReadingFootprint === 'function') {
      window.GuoxueAccount.bindReadingFootprint(root);
    }
  }

  /* ── 面板三：笔记（桌面端主从双栏 + 移动端折叠卡片 + Markdown 渲染 + 分页） ── */
  function noteDetailHtml(c) {
    if (!c) return '<div class="me-detail-empty">选择左侧任意一条笔记查看详情</div>';
    var href = '/' + esc(c.bookKey) + '/#ch-' + (c.chapterN || 1);
    return '<div class="me-detail-card">'
      + '  <div class="me-entry-top">'
      + '    <a class="me-entry-loc" href="' + href + '" data-jump-note="' + esc(c.bookKey) + ':' + (c.chapterN || 1) + ':' + (c.paraIndex || 0) + '">《' + esc(c.bookName) + '》 · ' + esc(c.chapterLabel) + ' · 第 ' + ((c.paraIndex || 0) + 1) + ' 段</a>'
      + '    <span class="me-entry-meta">' + esc((c.createdAt || '').slice(0, 10)) + '</span>'
      + '  </div>'
      + (c.quote ? '<div class="me-entry-quote">「' + esc(c.quote) + '」</div>' : '')
      + '  <div class="me-entry-note">' + renderNoteHtml(c.note) + '</div>'
      + (c.tags && c.tags.length ? '<div class="me-entry-tags">' + esc(c.tags.map(function (t) { return '#' + t; }).join(' · ')) + '</div>' : '')
      + (c.compareRef ? '<div class="me-entry-compare">对照：《' + esc(c.compareRef.bookName) + '》' + esc(c.compareRef.chapterLabel) + '</div>' : '')
      + '  <div class="me-entry-foot">'
      + '    <span class="me-entry-time">' + esc(formatShortTime(c.createdAt)) + '</span>'
      + '    <div class="me-entry-acts">'
      + '      <button type="button" class="ws-text-action is-primary" data-jump-note="' + esc(c.bookKey) + ':' + (c.chapterN || 1) + ':' + (c.paraIndex || 0) + '">前往段落 →</button>'
      + '      <button type="button" class="ws-text-action is-danger" data-del-note="' + esc(c.id) + '">删除</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  function renderNotesPanel() {
    var root = $('mePanelNotes');
    if (!root) return;
    var all = getNotes();
    var q = state.notesQuery.trim().toLowerCase().replace(/^#/, '');
    var filtered = all.filter(function (c) {
      if (state.notesBook !== 'all' && c.bookKey !== state.notesBook) return false;
      if (q) {
        var hay = ((c.quote || '') + ' ' + (c.note || '') + ' ' + (c.tags || []).join(' ') + ' ' + (c.bookName || '') + ' ' + (c.chapterLabel || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var visible = filtered.slice(0, state.notesLimit);
    var activeItem = null;
    for (var i = 0; i < filtered.length; i++) {
      if (filtered[i].id === state.activeNoteId) { activeItem = filtered[i]; break; }
    }
    if (!activeItem && visible.length) {
      activeItem = visible[0];
      state.activeNoteId = activeItem.id;
    }

    var bodyHtml = '';
    if (!filtered.length) {
      bodyHtml = '<div class="me-empty">'
        + '<p>' + (all.length ? '没有符合筛选条件的笔记。' : '还没有笔记。阅读时划选经文，或轻点段落选择「写笔记」，思考便会沉淀在这里。') + '</p>'
        + (!all.length ? '<a class="ws-btn ghost" href="/">去书架展卷阅读</a>' : '')
        + '</div>';
    } else {
      var listItemsHtml = visible.map(function (c) {
        var isActive = activeItem && c.id === activeItem.id;
        var preview = plainSnippet(c.note || c.quote, 56);
        return '<button type="button" class="me-idx-item' + (isActive ? ' is-active' : '') + '" aria-pressed="' + (isActive ? 'true' : 'false') + '" data-select-note="' + esc(c.id) + '">'
          + '  <div class="me-idx-top">'
          + '    <span class="me-idx-title">《' + esc(c.bookName) + '》· ' + esc(c.chapterLabel) + '</span>'
          + '    <span class="me-idx-time">' + esc(formatShortTime(c.createdAt)) + '</span>'
          + '  </div>'
          + '  <div class="me-idx-snip">' + esc(preview || '（无正文）') + '</div>'
          + (c.tags && c.tags.length ? '<div class="me-idx-tags">' + esc(c.tags.slice(0, 3).map(function (t) { return '#' + t; }).join(' · ')) + '</div>' : '')
          + '</button>';
      }).join('');

      var mobileCardsHtml = visible.map(function (c, idx) {
        var isOpen = idx === 0 || (activeItem && c.id === activeItem.id);
        var preview = plainSnippet(c.note || c.quote, 42);
        return '<details class="me-fold"' + (isOpen ? ' open' : '') + ' data-fold-note="' + esc(c.id) + '">'
          + '  <summary class="me-fold-sum">'
          + '    <div class="me-idx-top">'
          + '      <span class="me-idx-title">《' + esc(c.bookName) + '》· ' + esc(c.chapterLabel) + '</span>'
          + '      <span class="me-idx-time">' + esc(formatShortTime(c.createdAt)) + '</span>'
          + '    </div>'
          + '    <div class="me-fold-snip">' + esc(preview || '（无正文）') + '</div>'
          + '  </summary>'
          + '  <div class="me-fold-body">' + noteDetailHtml(c) + '</div>'
          + '</details>';
      }).join('');

      var moreBtn = filtered.length > visible.length
        ? '<button type="button" class="ws-btn ghost me-more-btn" id="meNotesMoreBtn">加载更多（已显 ' + visible.length + ' / ' + filtered.length + '）</button>'
        : '';

      bodyHtml = ''
        + '<div class="me-master-detail">'
        + '  <div class="me-md-list">' + listItemsHtml + moreBtn + '</div>'
        + '  <div class="me-md-detail" id="meNoteDetail">' + noteDetailHtml(activeItem) + '</div>'
        + '</div>'
        + '<div class="me-fold-list">' + mobileCardsHtml + moreBtn.replace('id="meNotesMoreBtn"', 'data-more-notes="1"') + '</div>';
    }

    root.innerHTML = ''
      + '<div class="me-sec-head">'
      + '  <h2 class="me-sec-title">我的笔记</h2>'
      + '  <span class="me-sec-meta">' + (filtered.length !== all.length ? ('筛选 ' + filtered.length + ' / 共 ' + all.length + ' 条') : ('共 ' + all.length + ' 条')) + '</span>'
      + '</div>'
      + '<div class="me-toolbar">'
      + '  <input type="search" class="me-search" id="meNotesSearch" placeholder="搜索笔记、原句或 #标签…" value="' + esc(state.notesQuery) + '">'
      + '  <select class="me-select" id="meNotesBook" aria-label="按典籍筛选">' + bookOptionsHtml(state.notesBook) + '</select>'
      + '  <details class="me-export" id="meExportMenu">'
      + '    <summary>导出 ▾</summary>'
      + '    <div class="me-export-menu" role="menu">'
      + '      <button type="button" class="me-menu-item" id="meExportMdBtn" role="menuitem">导出 Markdown</button>'
      + '      <button type="button" class="me-menu-item" id="meExportKbBtn" role="menuitem">双链知识库导出</button>'
      + '      <div class="me-menu-sep" aria-hidden="true"></div>'
      + '      <button type="button" class="me-menu-item" id="meExportJsonBtn" role="menuitem">备份 JSON</button>'
      + '      <label class="me-menu-item" role="menuitem">导入备份…<input type="file" id="meImportInput" accept=".json,application/json" hidden></label>'
      + '    </div>'
      + '  </details>'
      + '</div>'
      + '<div class="me-kb-gate" id="meKbGate"' + (state.kbGateOpen ? '' : ' hidden') + '>'
      + '  <div class="me-kb-gate-copy">'
      + '    <strong>双链知识库导出为修身智囊 Pro 工具</strong>'
      + '    <span>普通 Markdown 与 JSON 备份永久免费；双链版自动生成书名章节双链、Callout 卡片与母题聚合索引。</span>'
      + '  </div>'
      + '  <div class="me-kb-gate-acts">'
      + '    <button type="button" class="ws-btn ghost" id="meKbSampleBtn">导出示例</button>'
      + '    <button type="button" class="ws-btn" id="meKbGoAcctBtn">前往激活权益</button>'
      + '    <button type="button" class="ws-text-action" id="meKbCloseBtn">收起</button>'
      + '  </div>'
      + '</div>'
      + bodyHtml;

    var searchEl = $('meNotesSearch');
    if (searchEl) searchEl.addEventListener('input', function () {
      state.notesQuery = searchEl.value;
      state.notesLimit = PAGE_SIZE;
      var pos = searchEl.selectionStart;
      renderNotesPanel();
      var next = $('meNotesSearch');
      if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch (e) {} }
    });
    var selEl = $('meNotesBook');
    if (selEl) selEl.addEventListener('change', function () {
      state.notesBook = selEl.value;
      state.notesLimit = PAGE_SIZE;
      renderNotesPanel();
    });
    var importEl = $('meImportInput');
    if (importEl) importEl.addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var arr = JSON.parse(String(fr.result || '[]'));
          if (!Array.isArray(arr)) throw new Error('格式无效');
          var cur = getNotes();
          var seen = {};
          cur.forEach(function (x) { if (x && x.id) seen[x.id] = true; });
          var added = 0;
          arr.forEach(function (x) {
            if (x && x.id && !seen[x.id]) { cur.unshift(x); seen[x.id] = true; added++; }
          });
          lsSetJson(LS_CARDS, cur);
          renderRail();
          renderNotesPanel();
          toast('已导入 ' + added + ' 条笔记');
        } catch (err) {
          toast('导入失败：JSON 格式不正确');
        }
      };
      fr.readAsText(file);
    });
  }

  /* ── 面板四：伴读记录（桌面端主从双栏 + 移动端折叠卡片 + Markdown 渲染 + 分页） ── */
  function aiDetailHtml(rec) {
    if (!rec) return '<div class="me-detail-empty">选择左侧任意一段对话查看完整记录</div>';
    var bName = rec.bookName || bookTitleByKey(rec.bookKey);
    var chLbl = rec.chapterLabel || ('第' + (rec.chapterN || 1) + '章');
    var pNum = (rec.paraIndex || 0) + 1;
    var modeName = rec.mode && AI_MODE_LABELS[rec.mode] ? AI_MODE_LABELS[rec.mode] : '伴读';
    var msgs = rec.messages || [];

    var turnsHtml = msgs.map(function (m) {
      var isUser = m.role === 'user';
      var content = isUser ? String(m.content || '').trim() : cleanAiText(m.content);
      if (!content) return '';
      return '<div class="note-turn note-turn-' + (isUser ? 'me' : 'ai') + '">'
        + '  <span class="note-turn-role">' + (isUser ? '我' : '伴读') + '</span>'
        + '  <div class="note-turn-text md-body">' + renderMdBlock(content) + '</div>'
        + '</div>';
    }).join('');

    return '<div class="me-detail-card">'
      + '  <div class="me-entry-top">'
      + '    <a class="me-entry-loc" href="/' + esc(rec.bookKey) + '/#ch-' + (rec.chapterN || 1) + '" data-jump-ai="' + esc(rec.bookKey) + ':' + (rec.chapterN || 1) + ':' + (rec.paraIndex || 0) + '">《' + esc(bName) + '》 · ' + esc(chLbl) + ' · 第 ' + pNum + ' 段</a>'
      + '    <span class="me-entry-meta">' + esc(modeName) + ' · ' + msgs.length + ' 条</span>'
      + '  </div>'
      + (rec.quote ? '<div class="me-entry-quote">「' + esc(rec.quote) + '」</div>' : '')
      + '  <div class="me-ai-full">' + turnsHtml + '</div>'
      + '  <div class="me-entry-foot">'
      + '    <span class="me-entry-time">' + esc(formatShortTime(rec.updatedAt)) + '</span>'
      + '    <div class="me-entry-acts">'
      + '      <button type="button" class="ws-text-action is-primary" data-jump-ai="' + esc(rec.bookKey) + ':' + (rec.chapterN || 1) + ':' + (rec.paraIndex || 0) + '">继续伴读 →</button>'
      + '      <button type="button" class="ws-text-action" data-excerpt-ai="' + esc(rec._k) + '">摘录末条</button>'
      + '      <button type="button" class="ws-text-action is-danger" data-del-ai="' + esc(rec._k) + '">删除</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  function aiSnippet(rec) {
    var msgs = rec.messages || [];
    for (var i = msgs.length - 1; i >= 0; i--) {
      var txt = msgs[i].role === 'user' ? msgs[i].content : cleanAiText(msgs[i].content);
      var s = plainSnippet(txt, 56);
      if (s) return s;
    }
    return plainSnippet(rec.quote, 56);
  }

  function renderAiPanel() {
    var root = $('mePanelAi');
    if (!root) return;
    var all = getAiList();
    var q = state.aiQuery.trim().toLowerCase();
    var filtered = all.filter(function (rec) {
      if (state.aiBook !== 'all' && rec.bookKey !== state.aiBook) return false;
      if (q) {
        var msgsText = rec.messages.map(function (m) { return m.content || ''; }).join(' ');
        var hay = ((rec.bookName || '') + ' ' + (rec.chapterLabel || '') + ' ' + (rec.quote || '') + ' ' + msgsText).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var visible = filtered.slice(0, state.aiLimit);
    var activeRec = null;
    for (var i = 0; i < filtered.length; i++) {
      if (filtered[i]._k === state.activeAiKey) { activeRec = filtered[i]; break; }
    }
    if (!activeRec && visible.length) {
      activeRec = visible[0];
      state.activeAiKey = activeRec._k;
    }

    var bodyHtml = '';
    if (!filtered.length) {
      bodyHtml = '<div class="me-empty">'
        + '<p>' + (all.length ? '没有符合筛选条件的伴读记录。' : '还没有 AI 伴读记录。阅读任意段落时打开「AI 伴读」，对话会自动归档在这里便于回查与续聊。') + '</p>'
        + (!all.length ? '<a class="ws-btn ghost" href="/">去书架展卷阅读</a>' : '')
        + '</div>';
    } else {
      var listItemsHtml = visible.map(function (rec) {
        var bName = rec.bookName || bookTitleByKey(rec.bookKey);
        var chLbl = rec.chapterLabel || ('第' + (rec.chapterN || 1) + '章');
        var isActive = activeRec && rec._k === activeRec._k;
        var modeName = rec.mode && AI_MODE_LABELS[rec.mode] ? AI_MODE_LABELS[rec.mode] : '伴读';
        return '<button type="button" class="me-idx-item' + (isActive ? ' is-active' : '') + '" aria-pressed="' + (isActive ? 'true' : 'false') + '" data-select-ai="' + esc(rec._k) + '">'
          + '  <div class="me-idx-top">'
          + '    <span class="me-idx-title">《' + esc(bName) + '》· ' + esc(chLbl) + '</span>'
          + '    <span class="me-idx-time">' + esc(formatShortTime(rec.updatedAt)) + '</span>'
          + '  </div>'
          + '  <div class="me-idx-snip">' + esc(aiSnippet(rec) || '（无正文）') + '</div>'
          + '  <div class="me-idx-tags">' + esc(modeName + ' · ' + rec.messages.length + ' 条') + '</div>'
          + '</button>';
      }).join('');

      var mobileCardsHtml = visible.map(function (rec, idx) {
        var bName = rec.bookName || bookTitleByKey(rec.bookKey);
        var chLbl = rec.chapterLabel || ('第' + (rec.chapterN || 1) + '章');
        var isOpen = idx === 0 || (activeRec && rec._k === activeRec._k);
        return '<details class="me-fold"' + (isOpen ? ' open' : '') + ' data-fold-ai="' + esc(rec._k) + '">'
          + '  <summary class="me-fold-sum">'
          + '    <div class="me-idx-top">'
          + '      <span class="me-idx-title">《' + esc(bName) + '》· ' + esc(chLbl) + '</span>'
          + '      <span class="me-idx-time">' + esc(formatShortTime(rec.updatedAt)) + '</span>'
          + '    </div>'
          + '    <div class="me-fold-snip">' + esc(aiSnippet(rec) || '（无正文）') + '</div>'
          + '  </summary>'
          + '  <div class="me-fold-body">' + aiDetailHtml(rec) + '</div>'
          + '</details>';
      }).join('');

      var moreBtn = filtered.length > visible.length
        ? '<button type="button" class="ws-btn ghost me-more-btn" id="meAiMoreBtn">加载更多（已显 ' + visible.length + ' / ' + filtered.length + '）</button>'
        : '';

      bodyHtml = ''
        + '<div class="me-master-detail">'
        + '  <div class="me-md-list">' + listItemsHtml + moreBtn + '</div>'
        + '  <div class="me-md-detail" id="meAiDetail">' + aiDetailHtml(activeRec) + '</div>'
        + '</div>'
        + '<div class="me-fold-list">' + mobileCardsHtml + moreBtn.replace('id="meAiMoreBtn"', 'data-more-ai="1"') + '</div>';
    }

    root.innerHTML = ''
      + '<div class="me-sec-head">'
      + '  <h2 class="me-sec-title">伴读记录</h2>'
      + '  <span class="me-sec-meta">' + (filtered.length !== all.length ? ('筛选 ' + filtered.length + ' / 共 ' + all.length + ' 段对话') : ('共 ' + all.length + ' 段对话')) + '</span>'
      + '</div>'
      + '<div class="me-toolbar">'
      + '  <input type="search" class="me-search" id="meAiSearch" placeholder="搜索原句、我的追问或 AI 回答…" value="' + esc(state.aiQuery) + '">'
      + '  <select class="me-select" id="meAiBook" aria-label="按典籍筛选">' + bookOptionsHtml(state.aiBook) + '</select>'
      + '</div>'
      + bodyHtml;

    var searchEl = $('meAiSearch');
    if (searchEl) searchEl.addEventListener('input', function () {
      state.aiQuery = searchEl.value;
      state.aiLimit = PAGE_SIZE;
      var pos = searchEl.selectionStart;
      renderAiPanel();
      var next = $('meAiSearch');
      if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch (e) {} }
    });
    var selEl = $('meAiBook');
    if (selEl) selEl.addEventListener('change', function () {
      state.aiBook = selEl.value;
      state.aiLimit = PAGE_SIZE;
      renderAiPanel();
    });
  }

  /* ── 切换面板与 URL 同步 ── */
  function setTab(nextTab, opts) {
    if (nextTab === 'progress') nextTab = 'reading'; // 兼容旧链接
    var allowed = { routes: 1, reading: 1, notes: 1, ai: 1, account: 1 };
    if (!allowed[nextTab]) nextTab = 'reading';
    state.tab = nextTab;

    var panels = {
      routes: $('mePanelRoutes'),
      reading: $('mePanelReading'),
      notes: $('mePanelNotes'),
      ai: $('mePanelAi'),
      account: $('mePanelAccount')
    };
    Object.keys(panels).forEach(function (k) {
      if (panels[k]) panels[k].hidden = (k !== nextTab);
    });

    renderRail();
    if (nextTab === 'routes') renderRoutesPanel();
    else if (nextTab === 'reading') renderReadingPanel();
    else if (nextTab === 'notes') renderNotesPanel();
    else if (nextTab === 'ai') renderAiPanel();

    if (!(opts && opts.skipUrl)) {
      try {
        var url = new URL(location.href);
        url.searchParams.set('tab', nextTab);
        history.replaceState(null, '', url.pathname + url.search + url.hash);
      } catch (e) {}
    }
  }

  function refreshActive() {
    renderRail();
    if (state.tab === 'routes') renderRoutesPanel();
    else if (state.tab === 'reading') renderReadingPanel();
    else if (state.tab === 'notes') renderNotesPanel();
    else if (state.tab === 'ai') renderAiPanel();
  }

  function detectInitialTab() {
    var hash = String(location.hash || '');
    if (/type=recovery|access_token=|error_code=/i.test(hash)) return 'account';
    var sp = new URLSearchParams(location.search);
    var t = sp.get('tab');
    if (t === 'progress') return 'reading';
    if (t === 'routes' || t === 'reading' || t === 'notes' || t === 'ai' || t === 'account') return t;
    return 'reading';
  }

  function scrollDetailTopIfNeeded(detailEl) {
    if (!detailEl) return;
    var rect = detailEl.getBoundingClientRect();
    var navOffset = 72;
    if (rect.top < navOffset - 8) {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({
        top: Math.max(0, window.scrollY + rect.top - navOffset),
        behavior: reduce ? 'auto' : 'smooth'
      });
    }
  }

  function bindEvents() {
    var nav = $('meNav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-me-tab]');
        if (!btn) return;
        setTab(btn.getAttribute('data-me-tab'));
      });
    }

    var profAct = $('meProfileAct');
    if (profAct) {
      profAct.addEventListener('click', function () {
        var act = profAct.dataset.act;
        var acc = window.GuoxueAccount;
        if (act === 'sync' && acc && acc.syncNow) acc.syncNow();
        else if (act === 'auth' && acc && acc.openAuth) acc.openAuth();
        else setTab('account');
      });
    }

    var notesPanel = $('mePanelNotes');
    if (notesPanel) {
      notesPanel.addEventListener('click', function (e) {
        var t = e.target;
        var sel = t.closest('[data-select-note]');
        if (sel) {
          state.activeNoteId = sel.getAttribute('data-select-note');
          var items = notesPanel.querySelectorAll('[data-select-note]');
          for (var i = 0; i < items.length; i++) {
            var on = items[i].getAttribute('data-select-note') === state.activeNoteId;
            items[i].classList.toggle('is-active', on);
            items[i].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
          var found = getNotes().find(function (x) { return x && x.id === state.activeNoteId; });
          var dHost = $('meNoteDetail');
          if (dHost) {
            dHost.innerHTML = noteDetailHtml(found);
            scrollDetailTopIfNeeded(dHost);
          }
          return;
        }
        if (t.id === 'meNotesMoreBtn' || t.getAttribute('data-more-notes')) {
          state.notesLimit += PAGE_SIZE;
          renderNotesPanel();
          return;
        }
        var jmp = t.closest('[data-jump-note]');
        if (jmp) {
          e.preventDefault();
          var p = jmp.getAttribute('data-jump-note').split(':');
          jumpTo(p[0], p[1], p[2], 'note');
          return;
        }
        var del = t.closest('[data-del-note]');
        if (del) {
          var id = del.getAttribute('data-del-note');
          lsSetJson(LS_CARDS, getNotes().filter(function (x) { return x && x.id !== id; }));
          if (state.activeNoteId === id) state.activeNoteId = '';
          renderRail();
          renderNotesPanel();
          toast('已删除笔记');
          return;
        }
        if (t.id === 'meExportMdBtn') {
          var d1 = $('meExportMenu'); if (d1) d1.removeAttribute('open');
          exportMarkdown();
          return;
        }
        if (t.id === 'meExportJsonBtn') {
          var d2 = $('meExportMenu'); if (d2) d2.removeAttribute('open');
          exportJson();
          return;
        }
        if (t.id === 'meExportKbBtn') {
          var d3 = $('meExportMenu'); if (d3) d3.removeAttribute('open');
          var acc = window.GuoxueAccount;
          var ent = acc && acc.getEntitlements ? acc.getEntitlements() : null;
          if (ent && ent.canUseProFeatures) {
            exportKnowledgeBase(false);
          } else {
            state.kbGateOpen = true;
            renderNotesPanel();
          }
          return;
        }
        if (t.id === 'meKbSampleBtn') { exportKnowledgeBase(true); return; }
        if (t.id === 'meKbGoAcctBtn') { state.kbGateOpen = false; setTab('account'); return; }
        if (t.id === 'meKbCloseBtn') { state.kbGateOpen = false; renderNotesPanel(); }
      });
    }

    var aiPanel = $('mePanelAi');
    if (aiPanel) {
      aiPanel.addEventListener('click', function (e) {
        var t = e.target;
        var sel = t.closest('[data-select-ai]');
        if (sel) {
          state.activeAiKey = sel.getAttribute('data-select-ai');
          var items = aiPanel.querySelectorAll('[data-select-ai]');
          for (var i = 0; i < items.length; i++) {
            var on = items[i].getAttribute('data-select-ai') === state.activeAiKey;
            items[i].classList.toggle('is-active', on);
            items[i].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
          var found = getAiList().find(function (x) { return x && x._k === state.activeAiKey; });
          var dHost = $('meAiDetail');
          if (dHost) {
            dHost.innerHTML = aiDetailHtml(found);
            scrollDetailTopIfNeeded(dHost);
          }
          return;
        }
        if (t.id === 'meAiMoreBtn' || t.getAttribute('data-more-ai')) {
          state.aiLimit += PAGE_SIZE;
          renderAiPanel();
          return;
        }
        var jmp = t.closest('[data-jump-ai]');
        if (jmp) {
          e.preventDefault();
          var p = jmp.getAttribute('data-jump-ai').split(':');
          jumpTo(p[0], p[1], p[2], 'ai');
          return;
        }
        var del = t.closest('[data-del-ai]');
        if (del) {
          var dk = del.getAttribute('data-del-ai');
          var map = getAiChatsRaw();
          var cur = map[dk];
          if (!cur || !Array.isArray(cur.messages) || !cur.messages.length) {
            toast('未能删除本机伴读记录');
            return;
          }
          map[dk] = { deleteIntent: AI_DELETE_INTENT, updatedAt: nextAiTimestamp(cur) };
          lsSetJson(LS_AI_CHATS, map);
          if (state.activeAiKey === dk) state.activeAiKey = '';
          renderRail();
          renderAiPanel();
          toast('已删除本机伴读记录');
          return;
        }
        var ex = t.closest('[data-excerpt-ai]');
        if (ex) {
          var ek = ex.getAttribute('data-excerpt-ai');
          var rec = getAiChatsRaw()[ek];
          if (!rec || !Array.isArray(rec.messages)) return;
          var msgs = rec.messages;
          var lastAsstIdx = -1;
          for (var i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i].role === 'assistant' && cleanAiText(msgs[i].content)) { lastAsstIdx = i; break; }
          }
          if (lastAsstIdx < 0) { toast('该对话暂无可摘录的伴读回答'); return; }
          var asst = msgs[lastAsstIdx];
          var prevUser = (lastAsstIdx > 0 && msgs[lastAsstIdx - 1].role === 'user') ? msgs[lastAsstIdx - 1] : null;
          var cleanAns = cleanAiText(asst.content);
          var noteBody = prevUser && String(prevUser.content || '').trim()
            ? ('我：' + String(prevUser.content).trim() + '\n\n伴读：' + cleanAns)
            : cleanAns;
          var modeTag = asst.mode && AI_MODE_LABELS[asst.mode] ? AI_MODE_LABELS[asst.mode] : '';
          var list = getNotes();
          list.unshift({
            id: 'card_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            bookKey: rec.bookKey,
            bookName: rec.bookName || bookTitleByKey(rec.bookKey),
            chapterN: rec.chapterN || 1,
            chapterLabel: rec.chapterLabel || ('第' + (rec.chapterN || 1) + '章'),
            paraIndex: rec.paraIndex || 0,
            quote: rec.quote || '',
            note: noteBody.slice(0, 50000),
            tags: modeTag ? ['AI 伴读', modeTag] : ['AI 伴读'],
            createdAt: new Date().toISOString()
          });
          lsSetJson(LS_CARDS, list);
          renderRail();
          toast('已摘录到我的笔记');
        }
      });
    }

    document.addEventListener('guoxue:sync-applied', refreshActive);
    document.addEventListener('guoxue:checkin-change', refreshActive);
    document.addEventListener('guoxue:reading-stats-changed', function () {
      renderRail();
      if (state.tab === 'reading') renderReadingPanel();
      if (state.tab === 'routes') renderRoutesPanel();
    });
    window.addEventListener('storage', function (e) {
      if (!e || !e.key || e.key === LS_CARDS || e.key === LS_AI_CHATS || e.key === 'guoxue_daily_checkin_v1' || /_last_v1$|_read_v1$|_sheng_/.test(e.key)) {
        refreshActive();
      }
    });
    window.addEventListener('hashchange', function () {
      if (/type=recovery/i.test(location.hash || '')) setTab('account');
    });

    var acctRoot = $('acctPageRoot');
    if (acctRoot && window.MutationObserver) {
      var obs = new MutationObserver(function () {
        if (acctRoot.querySelector('.acct-recovery-banner') && state.tab !== 'account') {
          setTab('account');
        }
      });
      obs.observe(acctRoot, { childList: true });
    }
  }

  function hookAccount() {
    var acc = window.GuoxueAccount;
    if (!acc) return;
    if (acc.onChange) acc.onChange(refreshActive);
    if (acc.onStatus) acc.onStatus(renderRail);
  }

  function loadBooks() {
    fetch('/books.json')
      .then(function (r) { return r.json(); })
      .then(function (books) {
        state.books = Array.isArray(books) ? books : [];
        state.bookMap = {};
        state.books.forEach(function (b) { state.bookMap[b.key] = b; });
        refreshActive();
      })
      .catch(function () {});
  }

  function init() {
    initAppearanceControls();
    bindEvents();
    setTab(detectInitialTab(), { skipUrl: true });
    loadBooks();
    if (window.GuoxueAccount) hookAccount();
    else setTimeout(hookAccount, 120);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

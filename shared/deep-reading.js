/* ================================================================
   国学经典共读 · 极简思考与笔记辅助
   - 纯净阅读：默认不渲染段落工具条，仅划词或轻点段落时按需浮现
   - 直观平实：思考题 · 相关原文 · 写笔记 · 同屏对照 · 我的笔记
   - 动态书库：全站书目与跨书索引自动读取 books.json，新增书目即刻生效
   ================================================================ */
(function () {
  'use strict';

  var LS_CARDS = 'guoxue_cards_v1';
  var LS_REFLECT = 'guoxue_reflect_v1';
  var LS_AI_CHATS = 'guoxue_ai_chats_v1';
  var AI_DELETE_INTENT = 'explicit-ai-delete-v1';
  var LS_JUMP = 'guoxue_jump_target_v1';
  var LS_COMPARE_SWAP = 'guoxue_compare_swap_v1';
  var LS_CP_W = 'guoxue_companion_w_v1';

  // 桌面伴读面板宽度边界（px）
  var CP_W_MIN = 300;
  var CP_W_MAX = 760;
  var AI_CHAT_MAX_MESSAGES = 60;

  var AI_MODE_PROMPTS = {
    probe: '请就这一段对我做一次启发式追问。',
    cross: '请结合站内相关原文做一次跨书对照。',
    quiz: '请根据这一段设计一个贴近现实的情境自测题。',
    apply: '请说明这一段在生活中的应用印证。',
    scenario: '请结合职场管理、团队协作或识人用人场景，拆解这段话的实战启发与避坑建议。',
  };

  var AI_MODE_LABELS = {
    probe: '启发追问',
    cross: '跨书对照',
    quiz: '情境自测',
    apply: '生活印证',
    scenario: '职场推演',
  };

  var AI_WORKPLACE_PROMPTS = [
    '带团队时怎么用？',
    '识人/用人怎么避坑？',
    '进退决策如何取舍？',
  ];

  var state = {
    crossIndex: null,
    crossLoading: null,
    relatedCache: {},
    booksList: null,
    bookCache: {},
    activeFocus: null, // { bookKey, bookName, chapterN, chapterLabel, paraIndex }
    activeTab: 'gloss', // 'gloss' | 'probe' | 'echo' | 'note' | 'ai'
    aiConfig: null,
    aiConfigLoading: null,
    aiMode: 'probe',
    aiModeAnchorKey: '',
    aiSkipAutoKey: '',
    aiHistory: {},
    aiAbort: null,
    companionOpen: false,
    sheetFull: false,
    cpWidth: null, // 桌面伴读面板宽度（px），null 表示沿用默认宽度
    compareTarget: null, // { bookKey, chapterN, paraIndex, collapsed, showTr }
    panelPrevSidebarCollapsed: null,
    sidebarTouchedInAutoPanel: false,
    draftQuote: '',
    sentencePickKey: null, // "book:ch:para"
    echoQuery: '',
    lastEchoItems: [],
    lastThemeItems: [],
    _echoTm: null,
    refreshNotesList: null, // 「我的笔记」弹窗打开时由 renderList 挂载，供同步应用后重渲染
    refreshAiHistoryList: null, // 「AI 伴读记录」弹窗打开时挂载，供同步应用后重渲染
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // AI 伴读文本：先转义 HTML，再渲染轻量 Markdown（加粗 / 斜体 / 行内代码 / 列表）
  function renderAiMarkdown(src) {
    var s = esc(src || '');
    var codes = [];
    s = s.replace(/`([^`\n]+)`/g, function (_, c) {
      codes.push('<code class="cp-ai-code">' + c + '</code>');
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    s = s.replace(/\*\*([^\n*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^\n*]+)\*/g, '<em>$1</em>');
    s = s.replace(/^[-*]\s+([^\n]+)$/gm, '• $1');
    s = s.replace(/\u0000(\d+)\u0000/g, function (_, i) {
      return codes[Number(i)] || '';
    });
    return s;
  }

  // 笔记正文：还原换行与空行分段，并把「伴读 / 我」对话轮次分行排版，避免整段文字挤压成块
  function renderNoteHtml(raw) {
    var text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').trim();
    if (!text) return '';
    var roleRe = /^(伴读|我)\s*[:：]\s*([\s\S]*)$/;
    return text.split(/\n{2,}/).map(function (block) {
      var lines = block.split('\n');
      var head = lines[0].match(roleRe);
      if (head) {
        var kind = head[1] === '我' ? 'me' : 'ai';
        var body = [head[2]].concat(lines.slice(1)).map(esc).join('<br>');
        return '<div class="note-turn note-turn-' + kind + '">'
          + '<span class="note-turn-role">' + esc(head[1]) + '</span>'
          + '<div class="note-turn-text">' + body + '</div>'
          + '</div>';
      }
      return '<p class="note-para">' + lines.map(esc).join('<br>') + '</p>';
    }).join('');
  }

  function lsGetJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function lsSetJson(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      return false;
    }
    if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty(key);
    return true;
  }

  function toast(msg) {
    if (window.GuoxueReader && window.GuoxueReader.toast) {
      window.GuoxueReader.toast(msg);
      return;
    }
    var t = $('gxDeepToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'gxDeepToast';
      t.style.cssText = 'position:fixed;left:50%;bottom:78px;transform:translateX(-50%);z-index:500;background:rgba(43,36,24,.92);color:#fff;font-size:13px;padding:8px 16px;border-radius:999px;pointer-events:none;transition:opacity .2s;opacity:0;';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.style.opacity = '0'; }, 2200);
  }

  function isMobile() {
    return window.matchMedia && window.matchMedia('(max-width:1023px)').matches;
  }

  function getNotes() { return lsGetJson(LS_CARDS, []); }
  function saveNotes(list) {
    lsSetJson(LS_CARDS, list);
    updateNoteCountBadges();
  }
  function getReflects() { return lsGetJson(LS_REFLECT, {}); }
  function saveReflects(map) { lsSetJson(LS_REFLECT, map); }

  function getAiChats() {
    var map = lsGetJson(LS_AI_CHATS, {});
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  }
  function saveAiChats(map) {
    lsSetJson(LS_AI_CHATS, map || {});
  }
  function getAiThread(bookKey, chN, paraIdx) {
    var map = getAiChats();
    var rec = map[anchorKey(bookKey, chN, paraIdx)];
    return rec && typeof rec === 'object' ? rec : null;
  }
  function getAiMessages(bookKey, chN, paraIdx) {
    var rec = getAiThread(bookKey, chN, paraIdx);
    return rec && Array.isArray(rec.messages) ? rec.messages : [];
  }
  function cleanAiText(s) {
    return String(s || '').trim()
      .replace(/\n?AI 服务响应异常[\s\S]*$/, '')
      .replace(/\n?AI 伴读失败[\s\S]*$/, '')
      .replace(/\n?（已停止）[\s\S]*$/, '')
      .trim();
  }
  function nextAiTimestamp(record) {
    var previous = Date.parse(record && record.updatedAt);
    return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
  }
  function appendAiMessages(ctx, addedMsgs, mode) {
    if (!ctx || !addedMsgs || !addedMsgs.length) return null;
    var map = getAiChats();
    var k = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var existing = map[k] && typeof map[k] === 'object' ? map[k] : null;
    var now = nextAiTimestamp(existing);
    var curMsgs = existing && Array.isArray(existing.messages) ? existing.messages.slice() : [];
    var usedMode = mode || state.aiMode || 'probe';
    for (var i = 0; i < addedMsgs.length; i++) {
      var item = addedMsgs[i];
      if (!item || !String(item.content || '').trim()) continue;
      curMsgs.push({
        id: 'ai_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        role: item.role === 'user' ? 'user' : 'assistant',
        content: String(item.content),
        mode: item.mode || usedMode,
        createdAt: item.createdAt || now,
      });
    }
    if (curMsgs.length > AI_CHAT_MAX_MESSAGES) {
      curMsgs = curMsgs.slice(-AI_CHAT_MAX_MESSAGES);
    }
    map[k] = {
      bookKey: ctx.bookKey,
      bookName: ctx.bookName || bookTitleByKey(ctx.bookKey),
      chapterN: ctx.chapterN,
      chapterLabel: ctx.chapterLabel || ('第' + ctx.chapterN + '章'),
      paraIndex: ctx.paraIndex,
      quote: String(ctx.text || (existing && existing.quote) || '').slice(0, 240),
      mode: usedMode,
      messages: curMsgs,
      updatedAt: now,
    };
    saveAiChats(map);
    refreshVisibleParagraphs();
    return map[k];
  }
  function deleteAiThreadByKey(k) {
    if (!k) return false;
    var map = getAiChats();
    var current = map[k];
    if (!current || !Array.isArray(current.messages) || !current.messages.length) return false;
    map[k] = { deleteIntent: AI_DELETE_INTENT, updatedAt: nextAiTimestamp(current) };
    if (!lsSetJson(LS_AI_CHATS, map)) return false;
    refreshVisibleParagraphs();
    return true;
  }
  function formatShortTime(iso) {
    if (!iso) return '';
    var ts = Date.parse(iso);
    if (isNaN(ts)) return '';
    var d = new Date(ts);
    var now = new Date();
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return '今天 ' + hm;
    }
    if (d.getFullYear() === now.getFullYear()) {
      return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hm;
    }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function updateNoteCountBadges() {
    var count = getNotes().length;
    var els = document.querySelectorAll('.sb-card-cnt, [data-card-count]');
    for (var i = 0; i < els.length; i++) {
      els[i].textContent = count > 0 ? String(count) : '';
    }
  }

  function getKnownBooks() {
    if (window.GuoxueReader && window.GuoxueReader.getBooks && window.GuoxueReader.getBooks().length) {
      return window.GuoxueReader.getBooks();
    }
    if (state.crossIndex && state.crossIndex.books && state.crossIndex.books.length) {
      return state.crossIndex.books;
    }
    if (state.booksList && state.booksList.length) return state.booksList;
    if (Array.isArray(window.BOOKS) && window.BOOKS.length) return window.BOOKS;
    return [];
  }

  function fetchBooksList() {
    var cur = getKnownBooks();
    if (cur.length) return Promise.resolve(cur);
    return fetch('/books.json')
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (list) {
        state.booksList = Array.isArray(list) ? list : [];
        return state.booksList;
      })
      .catch(function () { return []; });
  }

  function fetchCrossIndex() {
    if (state.crossIndex) return Promise.resolve(state.crossIndex);
    if (state.crossLoading) return state.crossLoading;
    state.crossLoading = fetch('/api/cross-index')
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (idx) {
        state.crossIndex = idx;
        if (idx && Array.isArray(idx.books)) state.booksList = idx.books;
        try { sessionStorage.setItem('guoxue_cross_idx_cache_v2', JSON.stringify(idx)); } catch (e) {}
        return idx;
      })
      .catch(function () {
        try {
          var cached = sessionStorage.getItem('guoxue_cross_idx_cache_v2');
          if (cached) {
            state.crossIndex = JSON.parse(cached);
            return state.crossIndex;
          }
        } catch (e) {}
        return { books: [], concepts: [], pmeta: {} };
      });
    return state.crossLoading;
  }

  // 按需取段落正文（专题页清单、跳读等）
  function fetchPassages(ids) {
    if (!ids || !ids.length) return Promise.resolve([]);
    return fetch('/api/cross-index?ids=' + encodeURIComponent(ids.join(',')))
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { return (d && d.passages) || []; })
      .catch(function () { return []; });
  }

  // 服务端计算跨书相关段落（替代前端全量扫描），带内存缓存
  function fetchRelated(pid, queryText) {
    var q = String(queryText || '').trim();
    var key = pid + '\u0000' + q;
    if (state.relatedCache[key]) return Promise.resolve(state.relatedCache[key]);
    var url = '/api/cross-index?related=' + encodeURIComponent(pid) + (q ? '&q=' + encodeURIComponent(q) : '');
    return fetch(url)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) {
        var list = (d && d.related) || [];
        state.relatedCache[key] = list;
        return list;
      })
      .catch(function () { return []; });
  }

  function fetchBookData(bookKey) {
    if (state.bookCache[bookKey]) return Promise.resolve(state.bookCache[bookKey]);
    if (window.GuoxueReader && window.GuoxueReader.getBookKey() === bookKey && window.GuoxueReader.getData()) {
      state.bookCache[bookKey] = window.GuoxueReader.getData();
      return Promise.resolve(state.bookCache[bookKey]);
    }
    return fetch('/' + bookKey + '/data.json')
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (d) {
        state.bookCache[bookKey] = d;
        return d;
      });
  }

  function stripRubyFromElement(el) {
    var clone = el.cloneNode(true);
    var rts = clone.querySelectorAll('rt');
    for (var i = 0; i < rts.length; i++) rts[i].remove();
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function stripHtmlStr(html) {
    return String(html || '')
      .replace(/<rt>[\s\S]*?<\/rt>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function anchorKey(bookKey, chN, paraIdx) {
    return bookKey + ':' + chN + ':' + paraIdx;
  }

  // ------------------------------------------------ 动态跨书关联推荐 ------
  function conceptById(cid) {
    var list = (state.crossIndex && state.crossIndex.concepts) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === cid) return list[i];
    }
    return null;
  }

  // 段落 → 母题（服务端下发的反向映射，避免逐段全量扫描）
  function conceptsOf(pid) {
    var pm = state.crossIndex && state.crossIndex.pmeta;
    return (pm && pm[pid]) || [];
  }

  // 入口角标：依据反向映射估算相关条目数（真实清单在「相关原文」按需拉取）
  function relatedCountFor(pid) {
    var cids = conceptsOf(pid);
    if (!cids.length) return 0;
    var seen = {}, n = 0;
    for (var i = 0; i < cids.length; i++) {
      var c = conceptById(cids[i]);
      if (!c) continue;
      var pids = c.passageIds || [];
      for (var j = 0; j < pids.length; j++) {
        var op = pids[j];
        if (op === pid || seen[op]) continue;
        seen[op] = 1;
        n++;
      }
    }
    return Math.min(n, 10);
  }

  function themeNameById(cid) {
    var c = conceptById(cid);
    return c ? c.name : cid;
  }

  // ----------------------------------------- 章首导读（默认折叠收起） ----
  function renderChapterMap(bookKey, chData, chEl) {
    var slot = chEl.querySelector('.ch-map-slot');
    if (!slot) return;
    var r = chData.reading || {};
    var guide = r.guide || {};
    var map = Array.isArray(guide.map) && guide.map.length ? guide.map : null;
    var anchors = Array.isArray(guide.anchors) ? guide.anchors : [];

    if (!map) {
      map = (chData.paras || []).slice(0, 6).map(function (p, idx) {
        var clean = stripHtmlStr(p);
        return {
          label: '第 ' + (idx + 1) + ' 段',
          text: clean.slice(0, 32) + (clean.length > 32 ? '…' : ''),
        };
      });
      anchors = map.map(function (_, idx) { return idx; });
    }

    var nodesHtml = map.map(function (node, idx) {
      var targetPara = typeof anchors[idx] === 'number' ? anchors[idx] : Math.min(idx, (chData.paras || []).length - 1);
      return '<button type="button" class="ch-map-node" data-map-para="' + targetPara + '" data-map-idx="' + idx + '">'
        + '<span class="ch-map-node-top"><span class="ch-map-idx">0' + (idx + 1) + '</span><span>' + esc(node.label) + '</span></span>'
        + '<span class="ch-map-node-desc">' + esc(node.text) + '</span>'
        + '</button>';
    }).join('');

    var leadText = guide.oneLine
      ? '<strong>本章导读</strong>' + esc(guide.oneLine)
      : '<strong>本章结构</strong>共 ' + map.length + ' 节，点击展开快速定位';

    slot.innerHTML = '<div class="ch-map is-collapsed">'
      + '<div class="ch-map-head">'
      + '  <div class="ch-map-lead">' + leadText + '</div>'
      + '  <button type="button" class="ch-map-toggle" aria-expanded="false">展开结构 (' + map.length + ')</button>'
      + '</div>'
      + '<div class="ch-map-nodes" role="list">' + nodesHtml + '</div>'
      + '</div>';
  }

  // ---------------------------- 纯净段落：仅挂载高亮与按需浮现条 ----------
  function decorateParagraphs(bookKey, chData, chEl) {
    var paras = chEl.querySelectorAll('.reading-paragraph');
    var notes = getNotes();
    var aiChats = getAiChats();

    for (var i = 0; i < paras.length; i++) {
      var pEl = paras[i];
      var idx = parseInt(pEl.getAttribute('data-para-idx'), 10);
      var pNotes = notes.filter(function (c) {
        return c.bookKey === bookKey && c.chapterN === chData.n && c.paraIndex === idx;
      });
      var aiRec = aiChats[anchorKey(bookKey, chData.n, idx)];
      var aiCount = aiRec && Array.isArray(aiRec.messages) ? aiRec.messages.length : 0;
      pEl.classList.toggle('has-ai-chat', aiCount > 0);
      pEl.classList.toggle('has-note', pNotes.length > 0);
      var markEl = pEl.querySelector('.para-mark-badge');
      var markParts = [];
      if (aiCount > 0) markParts.push('伴读 ' + aiCount);
      if (pNotes.length > 0) markParts.push('笔记 ' + pNotes.length);
      if (markParts.length) {
        if (!markEl) {
          markEl = document.createElement('span');
          markEl.className = 'para-mark-badge';
          markEl.setAttribute('aria-hidden', 'true');
          pEl.insertBefore(markEl, pEl.firstChild);
        }
        markEl.textContent = markParts.join(' · ');
      } else if (markEl) {
        markEl.remove();
      }
      var relatedCount = state.crossIndex ? relatedCountFor(anchorKey(bookKey, chData.n, idx)) : 0;

      // 移除旧版常驻 footer（若存在）
      var oldFoot = pEl.querySelector('.para-footer');
      if (oldFoot) oldFoot.remove();

      var bar = pEl.querySelector('.para-inline-bar');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'para-inline-bar';
        var noteEl = pEl.querySelector('.paragraph-note');
        if (noteEl) pEl.insertBefore(bar, noteEl);
        else pEl.appendChild(bar);
      }

      bar.innerHTML = ''
        + '<button type="button" class="para-act-btn' + (aiCount ? ' has-ai' : '') + '" data-act="ai" data-para="' + idx + '">' + (aiCount ? 'AI 伴读 ' + aiCount : 'AI 伴读') + '</button>'
        + '<button type="button" class="para-act-btn" data-act="probe" data-para="' + idx + '">思考题</button>'
        + '<button type="button" class="para-act-btn" data-act="echo" data-para="' + idx + '">相关原文' + (relatedCount ? ' ' + relatedCount : '') + '</button>'
        + '<button type="button" class="para-act-btn" data-act="pick" data-para="' + idx + '">' + (pNotes.length ? '笔记 ' + pNotes.length : '写笔记') + '</button>'
        + '<button type="button" class="para-act-btn" data-act="bookmark" data-para="' + idx + '">书签图</button>'
        + '<button type="button" class="para-act-btn" data-act="blur" data-para="' + idx + '">收起</button>';

      applyHighlightsToPara(pEl, pNotes);
    }
  }

  function applyHighlightsToPara(pEl, pNotes) {
    var srcEl = pEl.querySelector('.para-src');
    if (!srcEl) return;
    var existing = srcEl.querySelectorAll('mark.gx-hl');
    for (var i = 0; i < existing.length; i++) {
      var mk = existing[i];
      var parent = mk.parentNode;
      while (mk.firstChild) parent.insertBefore(mk.firstChild, mk);
      parent.removeChild(mk);
      parent.normalize();
    }
    if (!pNotes || !pNotes.length) return;

    for (var c = 0; c < pNotes.length; c++) {
      var item = pNotes[c];
      if (!item.quote || item.quote.length < 2) continue;
      highlightTextInNode(srcEl, item.quote, item.id);
    }
  }

  function highlightTextInNode(rootEl, quote, cardId) {
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (node.parentElement && node.parentElement.closest('rt, mark.gx-hl')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);

    var shortQ = quote.replace(/\s+/g, '');
    if (!shortQ) return;

    for (var i = 0; i < nodes.length; i++) {
      var text = nodes[i].nodeValue;
      var pos = text.indexOf(quote);
      if (pos < 0 && shortQ.length <= 24) pos = text.indexOf(shortQ);
      if (pos >= 0) {
        var matchLen = text.indexOf(quote) >= 0 ? quote.length : shortQ.length;
        try {
          var range = document.createRange();
          range.setStart(nodes[i], pos);
          range.setEnd(nodes[i], pos + matchLen);
          var mark = document.createElement('mark');
          mark.className = 'gx-hl';
          mark.setAttribute('data-card-id', cardId);
          mark.title = '点击查看该句笔记';
          range.surroundContents(mark);
          return;
        } catch (e) {}
      }
    }
  }

  // ----------------------------------------- 移动端点句摘录（保护 ruby） ----
  function enterSentencePickMode(pEl, bookKey, chN, paraIdx) {
    exitSentencePickMode();
    var srcEl = pEl.querySelector('.para-src');
    if (!srcEl) return;
    srcEl._origHtml = srcEl.innerHTML;
    state.sentencePickKey = anchorKey(bookKey, chN, paraIdx);

    var html = srcEl.innerHTML;
    var segments = [];
    var buf = '';
    var inTag = false;
    var inRt = false;
    for (var i = 0; i < html.length; i++) {
      var ch = html[i];
      if (ch === '<') {
        inTag = true;
        if (html.slice(i, i + 3).toLowerCase() === '<rt') inRt = true;
        if (html.slice(i, i + 5).toLowerCase() === '</rt>') inRt = false;
      }
      buf += ch;
      if (ch === '>') { inTag = false; continue; }
      if (!inTag && !inRt && /[。！？；]/.test(ch)) {
        segments.push(buf);
        buf = '';
      }
    }
    if (buf.trim()) segments.push(buf);

    if (segments.length <= 1) {
      srcEl._origHtml = null;
      state.sentencePickKey = null;
      openNoteWithQuote(bookKey, chN, paraIdx, stripRubyFromElement(srcEl));
      return;
    }

    var hint = document.createElement('div');
    hint.className = 'sent-pick-hint';
    hint.innerHTML = '<span>轻点下面任意一句即可摘录记笔记</span><button type="button" class="cp-icon-btn" data-cancel-pick="1">取消</button>';
    pEl.insertBefore(hint, srcEl);

    srcEl.innerHTML = segments.map(function (seg, idx) {
      return '<span class="sent-seg" data-seg-idx="' + idx + '">' + seg + '</span>';
    }).join('');
  }

  function exitSentencePickMode() {
    if (!state.sentencePickKey) return;
    var parts = state.sentencePickKey.split(':');
    var pEl = document.querySelector('.reading-paragraph[data-book="' + parts[0] + '"][data-ch="' + parts[1] + '"][data-para-idx="' + parts[2] + '"]');
    if (pEl) {
      var hint = pEl.querySelector('.sent-pick-hint');
      if (hint) hint.remove();
      var srcEl = pEl.querySelector('.para-src');
      if (srcEl && srcEl._origHtml != null) {
        srcEl.innerHTML = srcEl._origHtml;
        srcEl._origHtml = null;
        var notes = getNotes().filter(function (c) {
          return c.bookKey === parts[0] && c.chapterN === Number(parts[1]) && c.paraIndex === Number(parts[2]);
        });
        applyHighlightsToPara(pEl, notes);
      }
    }
    state.sentencePickKey = null;
  }

  // -------------------------------------- 思考与笔记抽屉（三页签） --------
  function ensureReaderShell() {
    if ($('companionPanel')) return;
    var layout = document.querySelector('.layout');
    if (!layout) return;

    var backdrop = document.createElement('div');
    backdrop.className = 'companion-backdrop';
    backdrop.id = 'companionBackdrop';
    document.body.appendChild(backdrop);

    var panel = document.createElement('aside');
    panel.className = 'companion-panel';
    panel.id = 'companionPanel';
    panel.setAttribute('aria-label', '思考与笔记');
    panel.innerHTML = ''
      + '<div class="cp-resize" id="cpResize" role="separator" aria-orientation="vertical" aria-label="拖动调整面板宽度 · 双击复位默认宽度"><span class="cp-resize-grip" aria-hidden="true"><svg viewBox="0 0 20 12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 6h14.8"/><path d="M7.2 1.6 2.6 6l4.6 4.4"/><path d="M12.8 1.6 17.4 6l-4.6 4.4"/></svg></span></div>'
      + '<div class="cp-grab" id="cpGrab" title="切换高度"><span></span></div>'
      + '<div class="cp-head">'
      + '  <div class="cp-title-wrap">'
      + '    <div class="cp-title" id="cpTitle">案头边批</div>'
      + '    <div class="cp-sub" id="cpSub">轻点左侧段落联动批注与伴读</div>'
      + '  </div>'
      + '  <div class="cp-head-acts">'
      + '    <button type="button" class="cp-icon-btn" id="cpSnapBtn" style="display:none">全屏</button>'
      + '    <button type="button" class="cp-icon-btn" id="cpCloseBtn" aria-label="收起边批">收起</button>'
      + '  </div>'
      + '</div>'
      + '<div class="cp-tabs cp-tabs--5" role="tablist">'
      + '  <button type="button" class="cp-tab active" data-cp-tab="gloss" role="tab">译注</button>'
      + '  <button type="button" class="cp-tab" data-cp-tab="ai" role="tab">伴读</button>'
      + '  <button type="button" class="cp-tab" data-cp-tab="probe" role="tab">思考</button>'
      + '  <button type="button" class="cp-tab" data-cp-tab="note" role="tab">笔记</button>'
      + '  <button type="button" class="cp-tab" data-cp-tab="echo" role="tab">对照</button>'
      + '</div>'
      + '<div class="cp-body" id="cpBody"></div>';

    layout.appendChild(panel);

    var pop = document.createElement('div');
    pop.className = 'sel-popover';
    pop.id = 'selPopover';
    pop.innerHTML = ''
      + '<button type="button" data-sel-act="note">写笔记</button>'
      + '<button type="button" data-sel-act="ai">AI 伴读</button>'
      + '<button type="button" data-sel-act="echo">相关原文</button>'
      + '<button type="button" data-sel-act="probe">思考题</button>';
    document.body.appendChild(pop);

    var wrap = document.querySelector('.content .wrap');
    if (wrap && !wrap.querySelector('.compare-workspace')) {
      var ws = document.createElement('div');
      ws.className = 'compare-workspace';
      var mainCol = document.createElement('div');
      mainCol.className = 'compare-main';
      while (wrap.firstChild) mainCol.appendChild(wrap.firstChild);

      var cmpPane = document.createElement('aside');
      cmpPane.className = 'compare-pane';
      cmpPane.id = 'comparePane';
      cmpPane.setAttribute('aria-label', '同屏对照');

      ws.appendChild(mainCol);
      ws.appendChild(cmpPane);
      wrap.appendChild(ws);
    }

    bindCompanionEvents();
  }

  function clearParagraphFocus() {
    var allP = document.querySelectorAll('.reading-paragraph.is-focused');
    for (var i = 0; i < allP.length; i++) allP[i].classList.remove('is-focused');
  }

  function focusParagraph(bookKey, chN, paraIdx, opts) {
    opts = opts || {};
    var reader = window.GuoxueReader;
    if (!reader) return;
    stopAi();
    var data = reader.getData();
    var ch = data && data.chapters ? data.chapters[chN - 1] : null;
    if (!ch) return;

    state.activeFocus = {
      bookKey: bookKey,
      bookName: data.meta.book,
      chapterN: chN,
      chapterLabel: ch.label || ch.title || ('第' + chN + '章'),
      paraIndex: paraIdx,
    };

    clearParagraphFocus();
    var pEl = document.querySelector('.reading-paragraph[data-book="' + bookKey + '"][data-ch="' + chN + '"][data-para-idx="' + paraIdx + '"]');
    if (pEl) {
      pEl.classList.add('is-focused');
      if (opts.scroll) {
        pEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        pEl.classList.remove('pulse');
        void pEl.offsetWidth;
        pEl.classList.add('pulse');
      }
    }

    var chEl = document.getElementById('ch-' + chN);
    if (chEl) {
      var nodes = chEl.querySelectorAll('.ch-map-node');
      for (var k = 0; k < nodes.length; k++) {
        nodes[k].classList.toggle('active', Number(nodes[k].getAttribute('data-map-para')) === paraIdx);
      }
    }

    if (opts.tab) state.activeTab = opts.tab;
    if (opts.open === true) setCompanionOpen(true);
    if (state.companionOpen) renderCompanion();
  }

  function enterAutoCollapsedSidebar(explicitPrev) {
    if (isMobile()) return;
    if (state.panelPrevSidebarCollapsed === null) {
      state.sidebarTouchedInAutoPanel = false;
      if (typeof explicitPrev === 'boolean') {
        state.panelPrevSidebarCollapsed = explicitPrev;
      } else if (window.GuoxueReader && window.GuoxueReader.isSidebarCollapsed) {
        state.panelPrevSidebarCollapsed = window.GuoxueReader.isSidebarCollapsed();
      } else {
        state.panelPrevSidebarCollapsed = false;
      }
    }
    if (!state.sidebarTouchedInAutoPanel && window.GuoxueReader && window.GuoxueReader.setSidebarCollapsed) {
      window.GuoxueReader.setSidebarCollapsed(true, { persist: false });
    }
  }

  function maybeRestoreAutoCollapsedSidebar() {
    if (state.companionOpen || state.compareTarget) return;
    if (!isMobile() && !state.sidebarTouchedInAutoPanel && state.panelPrevSidebarCollapsed !== null) {
      if (window.GuoxueReader && window.GuoxueReader.setSidebarCollapsed) {
        window.GuoxueReader.setSidebarCollapsed(state.panelPrevSidebarCollapsed, { persist: false });
      }
    }
    state.panelPrevSidebarCollapsed = null;
    state.sidebarTouchedInAutoPanel = false;
  }

  function setCompanionOpen(open, opts) {
    opts = opts || {};
    var next = !!open;
    if (!next) stopAi();
    if (next) {
      enterAutoCollapsedSidebar();
    }
    state.companionOpen = next;
    if (next && !isMobile() && state.compareTarget) {
      closeCompare();
    }
    document.body.classList.toggle('companion-open', state.companionOpen);
    var toggleBtn = $('companionToggleBtn');
    if (toggleBtn) {
      toggleBtn.classList.toggle('is-open', state.companionOpen);
      toggleBtn.setAttribute('aria-pressed', state.companionOpen ? 'true' : 'false');
    }
    if (opts.persist && !isMobile()) {
      try { localStorage.setItem('guoxue_cp_pref', next ? 'open' : 'closed'); } catch (e) {}
    }
    var snapBtn = $('cpSnapBtn');
    if (snapBtn) snapBtn.style.display = isMobile() ? 'inline-flex' : 'none';
    if (!state.companionOpen) {
      if (state.sheetFull) setSheetFull(false);
      maybeRestoreAutoCollapsedSidebar();
    }
  }

  function setSheetFull(full, opts) {
    opts = opts || {};
    var next = !!full;
    state.sheetFull = next;
    var p = $('companionPanel');
    if (p) p.classList.toggle('is-full', next);
    document.body.classList.toggle('cp-fullscreen', next);
    var sb = $('cpSnapBtn');
    if (sb) sb.textContent = next ? '退出全屏' : '全屏';

    // 原生全屏必须由点击手势触发；focusin / 原生退出同步时只改 CSS 态
    if (!isMobile() || opts.cssOnly || opts.fromNative) return;
    var api = window.GuoxueReader;
    if (!api) return;
    if (next) {
      if (api.enterFullscreen) api.enterFullscreen();
    } else if (api.isFullscreen && api.isFullscreen() && api.exitFullscreen) {
      api.exitFullscreen();
    }
  }

  function syncSheetWithNativeFullscreen() {
    if (!document.body.classList.contains('cp-fullscreen')) return;
    var api = window.GuoxueReader;
    if (api && api.isFullscreen && api.isFullscreen()) return;
    setSheetFull(false, { fromNative: true });
  }

  // 宽度夹取：受左右边界约束，同时不超过视口 55%，保证正文列仍有可读空间
  function clampCpWidth(w) {
    var max = Math.min(CP_W_MAX, Math.round(window.innerWidth * 0.55));
    if (max < CP_W_MIN) max = CP_W_MIN;
    return Math.round(Math.min(Math.max(w, CP_W_MIN), max));
  }

  // 仅做视觉应用：夹取后写入 CSS 变量，不动偏好值（w=null 回退默认宽度）
  function paintCpWidth(w) {
    var p = $('companionPanel');
    if (!p) return;
    if (w == null || !isFinite(w)) p.style.removeProperty('--cp-w');
    else p.style.setProperty('--cp-w', clampCpWidth(w) + 'px');
  }

  // 仅记录偏好宽度并落盘：视口缩小只影响视觉，不覆盖用户的选择
  function storeCpWidth(w, persist) {
    state.cpWidth = (w == null || !isFinite(w)) ? null : clampCpWidth(w);
    if (persist) lsSetJson(LS_CP_W, state.cpWidth);
  }

  // 左侧拖拽把手：桌面端横向拖拽调整面板宽度（向左=变宽）
  function bindCpResize() {
    var handle = $('cpResize');
    if (!handle) return;

    var saved = lsGetJson(LS_CP_W, null);
    if (typeof saved === 'number' && saved > 0) {
      paintCpWidth(saved);
      storeCpWidth(saved, false);
    }

    var dragging = false;
    var startX = 0;
    var startW = 0;

    function onMove(e) {
      if (!dragging) return;
      var w = clampCpWidth(startW + (startX - e.clientX));
      paintCpWidth(w);
      storeCpWidth(w, false);
      e.preventDefault();
    }
    function onUp() {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('is-active');
      document.body.classList.remove('cp-resizing');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      storeCpWidth(state.cpWidth, true);
    }

    handle.addEventListener('pointerdown', function (e) {
      if (isMobile() || e.button !== 0) return;
      var p = $('companionPanel');
      if (!p) return;
      dragging = true;
      startX = e.clientX;
      startW = p.getBoundingClientRect().width;
      handle.classList.add('is-active');
      document.body.classList.add('cp-resizing');
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      e.preventDefault();
    });

    handle.addEventListener('dblclick', function () {
      paintCpWidth(null);
      storeCpWidth(null, true);
      toast('已恢复默认宽度');
    });

    // 视口变化时重新夹取，避免面板挤掉正文可读宽度
    window.addEventListener('resize', function () {
      if (state.cpWidth != null) paintCpWidth(state.cpWidth);
    });
  }

  function getFocusedContext() {
    var reader = window.GuoxueReader;
    if (!reader) return null;
    var data = reader.getData();
    if (!data || !data.chapters) return null;

    var f = state.activeFocus;
    if (!f) {
      var curN = reader.getCurrentChapter() || 1;
      var ch0 = data.chapters[curN - 1] || data.chapters[0];
      f = {
        bookKey: reader.getBookKey(),
        bookName: data.meta.book,
        chapterN: ch0.n,
        chapterLabel: ch0.label || ch0.title,
        paraIndex: 0,
      };
      state.activeFocus = f;
    }

    var ch = data.chapters[f.chapterN - 1];
    if (!ch) return null;
    var rawPara = (ch.paras && ch.paras[f.paraIndex]) || '';
    var text = stripHtmlStr(rawPara);
    var rr = reader.normalizeReading ? reader.normalizeReading(ch) : { paragraphs: [] };
    var rp = (rr.paragraphs && rr.paragraphs[f.paraIndex]) || {};
    return {
      bookKey: f.bookKey,
      bookName: f.bookName,
      chapterN: f.chapterN,
      chapterLabel: f.chapterLabel,
      paraIndex: f.paraIndex,
      text: text,
      translation: rp.translation || '',
      notes: rp.notes || '',
      insight: rp.insight || '',
      question: rp.question || '',
    };
  }

  function fetchAiConfig() {
    if (state.aiConfig) return Promise.resolve(state.aiConfig);
    if (state.aiConfigLoading) return state.aiConfigLoading;
    state.aiConfigLoading = fetch('/api/ai-config')
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (cfg) {
        state.aiConfigLoading = null;
        state.aiConfig = cfg;
        return cfg;
      }, function () {
        state.aiConfigLoading = null;
        state.aiConfig = {
          enabled: false,
          reason: 'unavailable',
          providerName: '',
          model: '',
        };
        return state.aiConfig;
      });
    return state.aiConfigLoading;
  }

  function stopAi() {
    if (state.aiAbort) {
      state.aiAbort.abort();
      state.aiAbort = null;
    }
    var genBtn = $('cpAiGenerateBtn');
    var stopBtn = $('cpAiStopBtn');
    if (genBtn) genBtn.disabled = false;
    if (stopBtn) { stopBtn.disabled = true; stopBtn.hidden = true; }
  }

  function renderAiMessagesHtml(history) {
    var html = '';
    for (var i = 0; i < history.length; i++) {
      var h = history[i];
      var timeStr = formatShortTime(h.createdAt);
      if (h.role === 'user') {
        html += '<div class="cp-ai-msg is-user">'
          + '<div class="cp-ai-msg-head">'
          + '  <span class="cp-ai-role is-user">我</span>'
          + (timeStr ? '  <span class="cp-ai-time">' + esc(timeStr) + '</span>' : '')
          + '</div>'
          + '<div class="cp-ai-msg-body">' + esc(h.content || '') + '</div>'
          + '</div>';
      } else {
        var modeLabel = h.mode && AI_MODE_LABELS[h.mode] ? AI_MODE_LABELS[h.mode] : '';
        html += '<div class="cp-ai-msg is-assistant">'
          + '<div class="cp-ai-msg-head">'
          + '  <span class="cp-ai-role">伴读' + (modeLabel ? ' · ' + esc(modeLabel) : '') + '</span>'
          + (timeStr ? '  <span class="cp-ai-time">' + esc(timeStr) + '</span>' : '')
          + '  <button type="button" class="cp-ai-excerpt-btn" data-ai-excerpt="' + i + '">摘录为笔记</button>'
          + '</div>'
          + '<div class="cp-ai-msg-body">' + renderAiMarkdown(h.content) + '</div>'
          + '</div>';
      }
    }
    return html;
  }

  function renderAiTab(body, ctx) {
    if (!state.aiConfig) {
      body.innerHTML = '<p class="cp-prose">正在检查 AI 伴读配置…</p>';
      fetchAiConfig().then(function () {
        if (state.activeTab === 'ai') renderCompanion();
      });
      return;
    }

    if (!state.aiConfig.enabled) {
      var reason = state.aiConfig.reason;
      var msg = reason === 'disabled'
        ? 'AI 伴读已在服务端关闭。'
        : reason === 'unavailable'
          ? '无法获取 AI 配置，请稍后重试。'
          : '服务端尚未配置 AI_API_KEY，当前为纯本地深读模式。';
      body.innerHTML = '<div class="cp-ai-disabled">' + esc(msg) + '</div>';
      return;
    }

    var k = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var thread = getAiThread(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var history = thread && Array.isArray(thread.messages) ? thread.messages : [];
    if (state.aiModeAnchorKey !== k) {
      if (thread && thread.mode && AI_MODE_LABELS[thread.mode]) {
        state.aiMode = thread.mode;
      }
      state.aiModeAnchorKey = k;
    }
    var historyHtml = renderAiMessagesHtml(history);

    var modes = [
      { id: 'probe', name: '启发追问', hint: '不给定论，反问一句', title: '不直接给结论或重复翻译，提出 1-2 个贴近现实的追问，帮你自己想透。' },
      { id: 'cross', name: '跨书对照', hint: '找他书句段互参', title: '结合站内其他经典的相关句段对比异同，点出相通之处，再留一个思考题。' },
      { id: 'quiz', name: '情境自测', hint: '出两难题让你判断', title: '设计一个贴近现实的两难问题请读者思考，先不公布唯一答案。' },
      { id: 'apply', name: '生活印证', hint: '指误区，给可行小法', title: '指出日常场景中的常见误区，给出一个可试行的小方法。' },
      { id: 'scenario', wide: true, name: '职场推演', hint: '带队 · 识人 · 决策取舍', title: '面向职场与管理者场景，提炼 1 条可执行做法、1 个误区与反思问题。' },
    ];
    var modeHtml = '';
    for (var m = 0; m < modes.length; m++) {
      modeHtml += '<button type="button" class="cp-ai-mode'
        + (modes[m].wide ? ' cp-ai-mode--wide' : '')
        + (modes[m].id === state.aiMode ? ' active' : '')
        + '" data-ai-mode="' + modes[m].id + '" title="' + esc(modes[m].title) + '">'
        + '<span class="cp-ai-mode-name">' + modes[m].name + '</span>'
        + '<span class="cp-ai-mode-hint">' + modes[m].hint + '</span></button>';
    }

    var quickHtml = '<div class="cp-ai-quick" id="cpAiQuickBar">'
      + AI_WORKPLACE_PROMPTS.map(function (q) {
        return '<button type="button" class="cp-ai-quick-btn" data-ai-quick="' + esc(q) + '">' + esc(q) + '</button>';
      }).join('')
      + '</div>';

    var skippedAuto = state.aiSkipAutoKey === k;
    var emptyText = skippedAuto
      ? '已清空本段对话。输入追问或点击下方「开始伴读」即可重新开始。'
      : '正在根据当前段落准备伴读引导…';
    var threadStatusHtml = '<div class="cp-ai-thread-bar">'
      + '<span id="cpAiThreadInfo">' + (history.length
        ? '已续接本段对话（共 ' + history.length + ' 条 · 自动保存在本机并随账号同步）'
        : '本段主对话流会自动保留并随账号同步') + '</span>'
      + '<button type="button" class="cp-ai-history-link" id="cpAiOpenHistoryBtn">全部伴读记录</button>'
      + '</div>';

    body.innerHTML = ''
      + '<div class="cp-quote">' + esc(ctx.text) + '</div>'
      + '<div class="cp-sec"><div class="cp-sec-h"><span>AI 伴读 · '
      + esc(state.aiConfig.providerName || 'AI') + '</span><span class="cp-ai-quota" id="cpAiQuotaText">'
      + esc(formatAiQuotaLabel() || (state.aiConfig.model || '')) + '</span></div>'
      + '<div class="cp-ai-modes" role="group" aria-label="伴读模式">' + modeHtml + '</div>'
      + threadStatusHtml
      + '<div class="cp-ai-output" id="cpAiOutput" role="status" aria-live="polite">'
      + (historyHtml || '<div class="cp-ai-empty">' + emptyText + '</div>')
      + '</div></div>'
      + '<div class="cp-sec"><div class="cp-sec-h"><span>我的追问</span></div>'
      + quickHtml
      + '<textarea class="cp-textarea cp-ai-input" id="cpAiInput" placeholder="例如：这段话在带团队或做取舍时有什么提醒？"></textarea>'
      + '<div class="cp-btn-row">'
      + '  <button type="button" class="btn cp-btn-primary" id="cpAiGenerateBtn">' + (history.length ? '继续追问' : '开始伴读') + '</button>'
      + '  <button type="button" class="btn ghost" id="cpAiStopBtn" hidden disabled>停止</button>'
      + '  <button type="button" class="btn ghost" id="cpAiSaveBtn">归档</button>'
      + '  <button type="button" class="btn ghost" id="cpAiClearBtn">清空</button>'
      + '</div>'
      + '<div class="cp-ai-hint">Ctrl / Cmd + Enter 快捷发送</div></div>';

    if (history.length && body) body.scrollTop = body.scrollHeight;

    if (!history.length && !skippedAuto && !state.aiAbort) fetchSocratic(ctx, '');
  }

  function formatAiQuotaLabel() {
    var acc = window.GuoxueAccount;
    if (!acc || !acc.getEntitlements) return '';
    var ent = acc.getEntitlements();
    if (!ent) return '';
    if (ent.unlimited) return (ent.isPro ? 'Pro · 不限次' : '不限次');
    var rem = ent.remainingToday != null ? ent.remainingToday : 0;
    var label = '今日 ' + rem + '/' + ent.dailyLimit + ' 次';
    if (ent.aiCredits > 0) label += ' · 加油包 +' + ent.aiCredits;
    if (ent.isPro) label = 'Pro · ' + label;
    return label;
  }

  function updateAiQuotaUi() {
    var el = $('cpAiQuotaText');
    if (!el) return;
    var txt = formatAiQuotaLabel();
    if (txt) el.textContent = txt;
  }

  function fetchSocratic(ctx, userMessage) {
    var out = $('cpAiOutput');
    var input = $('cpAiInput');
    var genBtn = $('cpAiGenerateBtn');
    var stopBtn = $('cpAiStopBtn');
    if (!out || !input) return;
    var inputValueAtStart = input.value;

    var asked = String(userMessage || '').trim();
    var activeMode = state.aiMode || 'probe';
    var promptMessage = asked || AI_MODE_PROMPTS[activeMode] || AI_MODE_PROMPTS.probe;
    var k = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    state.aiSkipAutoKey = '';
    var fullHistory = getAiMessages(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var history = fullHistory.slice(-8).map(function (item) {
      return { role: item.role, content: item.content };
    }); // 仅给模型做上下文，完整对话仍保留

    var payload = {
      mode: activeMode,
      bookName: ctx.bookName,
      chapterLabel: ctx.chapterLabel,
      paraText: ctx.text,
      translation: ctx.translation,
      insight: ctx.insight,
      relatedPassages: [],
      userMessage: promptMessage,
      history: history,
    };

    var emptyTip = out.querySelector('.cp-ai-empty');
    if (emptyTip) emptyTip.remove();
    if (asked) {
      var uMsg = document.createElement('div');
      uMsg.className = 'cp-ai-msg is-user';
      uMsg.innerHTML = '<div class="cp-ai-msg-head"><span class="cp-ai-role is-user">我</span></div>'
        + '<div class="cp-ai-msg-body">' + esc(asked) + '</div>';
      out.appendChild(uMsg);
    }
    var aMsg = document.createElement('div');
    aMsg.className = 'cp-ai-msg is-assistant';
    aMsg.innerHTML = ''
      + '<div class="cp-ai-loading" role="status">'
      + '  <span class="cp-ai-dots"><i></i><i></i><i></i></span>'
      + '  <span class="cp-ai-loading-text">正在连接模型…</span>'
      + '  <span class="cp-ai-loading-sec">0s</span>'
      + '</div>';
    out.appendChild(aMsg);
    out.scrollTop = out.scrollHeight;

    var loadingEl = aMsg.querySelector('.cp-ai-loading');
    var loadingTxt = aMsg.querySelector('.cp-ai-loading-text');
    var loadingSec = aMsg.querySelector('.cp-ai-loading-sec');
    var startedAt = Date.now();
    var gotFirst = false;
    function removeLoading() {
      if (loadingEl && loadingEl.parentNode) loadingEl.parentNode.removeChild(loadingEl);
      loadingEl = null;
    }
    var loadingTimer = setInterval(function () {
      var sec = Math.floor((Date.now() - startedAt) / 1000);
      if (loadingSec) loadingSec.textContent = sec + 's';
      var tip = sec < 3 ? '正在连接模型…'
        : sec < 8 ? '正在翻阅相关经文…'
        : sec < 20 ? '正在比对义理，组织回答…'
        : '模型响应较慢，仍在生成…';
      if (loadingTxt && loadingTxt.textContent !== tip) loadingTxt.textContent = tip;
    }, 500);

    var controller = new AbortController();
    state.aiAbort = controller;
    if (genBtn) { genBtn.disabled = true; genBtn.textContent = '伴读中…'; }
    if (stopBtn) { stopBtn.hidden = false; stopBtn.disabled = false; }
    var answer = '';
    var failed = false;

    function friendlyAiError(value) {
      var msg = String(value || '').trim();
      if (!msg || /TimeoutError|aborted due to timeout/i.test(msg)) {
        return 'AI 服务响应超时，请稍后重试';
      }
      return msg;
    }
    function renderAiError(message, code, quotaObj) {
      if (code === 'AI_QUOTA_EXCEEDED') {
        var acc = window.GuoxueAccount;
        var ent = quotaObj || (acc && acc.getEntitlements ? acc.getEntitlements() : null);
        var showLogin = ent && !ent.authenticated && ent.configured;
        var trialLimit = (state.aiConfig && state.aiConfig.limits && typeof state.aiConfig.limits.trial === 'number')
          ? state.aiConfig.limits.trial : 0;
        var canClaimTrial = ent && ent.authenticated && ent.configured
          && !ent.isPro && !ent.trialGranted && trialLimit > 0;
        aMsg.innerHTML = (answer ? renderAiMarkdown(answer) : '')
          + '<div class="cp-ai-upgrade">'
          + '  <div class="cp-ai-upgrade-msg">' + esc(friendlyAiError(message)) + '</div>'
          + '  <div class="cp-ai-upgrade-acts">'
          + (showLogin ? '<button type="button" class="btn ghost" data-ai-open-auth="1">登录账号</button>' : '')
          + (canClaimTrial ? '<button type="button" class="btn cp-btn-primary" data-ai-claim-trial="1">免费领取 ' + esc(String(trialLimit)) + ' 次 Pro 体验</button>' : '')
          + '    <a class="btn' + (canClaimTrial || showLogin ? ' ghost' : '') + '" href="/account">前往用户中心兑换 Pro</a>'
          + '  </div>'
          + (canClaimTrial ? '  <div class="cp-ai-upgrade-hint">首次用尽可免费领取，每个账号限一次；领取后可立即继续伴读。</div>' : '')
          + '</div>';
        if (canClaimTrial && acc && acc.claimTrialCredit) {
          var claimBtn = aMsg.querySelector('[data-ai-claim-trial]');
          if (claimBtn) {
            claimBtn.addEventListener('click', function () {
              var label = '免费领取 ' + trialLimit + ' 次 Pro 体验';
              claimBtn.disabled = true;
              claimBtn.textContent = '领取中…';
              acc.claimTrialCredit().then(function (res) {
                if (!res || res.error) {
                  if (claimBtn.isConnected) { claimBtn.disabled = false; claimBtn.textContent = label; }
                  return;
                }
                updateAiQuotaUi();
                var hintEl = aMsg.querySelector('.cp-ai-upgrade-hint');
                if (hintEl) hintEl.textContent = res.message || '已到账，可继续伴读';
                if (claimBtn.parentNode) claimBtn.parentNode.removeChild(claimBtn);
              });
            });
          }
        }
        return;
      }
      aMsg.innerHTML = (answer ? renderAiMarkdown(answer) : '')
        + '<div class="cp-ai-error">' + esc(friendlyAiError(message)) + '</div>';
    }

    var tokenPromise = (window.GuoxueAccount && window.GuoxueAccount.getAccessToken)
      ? window.GuoxueAccount.getAccessToken()
      : Promise.resolve('');

    // 跨书相关段落由服务端按需计算，注入系统提示词
    var relatedPromise = state.crossIndex
      ? fetchRelated(k, '')
      : fetchCrossIndex().then(function () { return fetchRelated(k, ''); });

    Promise.all([tokenPromise, relatedPromise]).then(function (arr) {
      var token = arr[0];
      var related = arr[1] || [];
      payload.relatedPassages = related.map(function (p) {
        return {
          bookName: p.bookName || '',
          chapterLabel: p.chapterLabel || '',
          text: stripHtmlStr(p.text || ''),
          translation: stripHtmlStr(p.translation || ''),
        };
      });
      var headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      return fetch('/api/socratic', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    }).then(function (res) {
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (j.quota && window.GuoxueAccount && window.GuoxueAccount.setEntitlements) {
            window.GuoxueAccount.setEntitlements(j.quota);
            updateAiQuotaUi();
          }
          var msg = j.error || ('HTTP ' + res.status);
          var err = new Error(msg);
          err.userMessage = friendlyAiError(msg);
          err.code = j.code || '';
          err.quota = j.quota || null;
          throw err;
        });
      }
      if (!res.body || !res.body.getReader) {
        throw new Error('当前浏览器不支持流式读取');
      }
      var reader = res.body.getReader();
      var decoder = new TextDecoder('utf-8');
      var buffer = '';
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          buffer += decoder.decode(r.value, { stream: true });
          var lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (var j = 0; j < lines.length; j++) {
            var line = lines[j].trim();
            if (!line || line.indexOf('data:') !== 0) continue;
            var dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            var obj = null;
            try { obj = JSON.parse(dataStr); } catch (e) { continue; }
            if (obj.quota && window.GuoxueAccount && window.GuoxueAccount.setEntitlements) {
              window.GuoxueAccount.setEntitlements(obj.quota);
              updateAiQuotaUi();
            }
            if (obj.error) {
              failed = true;
              removeLoading();
              renderAiError(obj.error, obj.code, obj.quota);
            } else if (!failed && typeof obj.delta === 'string') {
              if (!gotFirst) { gotFirst = true; removeLoading(); }
              answer += obj.delta;
              aMsg.innerHTML = '<div class="cp-ai-msg-body">' + renderAiMarkdown(answer) + '</div>';
              out.scrollTop = out.scrollHeight;
            }
          }
          return pump();
        });
      }
      return pump();
    }).then(function () {
      if (failed || !answer.trim()) return;
      var nowIso = new Date().toISOString();
      var added = asked
        ? [
            { role: 'user', content: asked, mode: activeMode, createdAt: nowIso },
            { role: 'assistant', content: answer, mode: activeMode, createdAt: nowIso },
          ]
        : [{ role: 'assistant', content: answer, mode: activeMode, createdAt: nowIso }];
      var savedThread = appendAiMessages(ctx, added, activeMode);
      var curFocus = state.activeFocus;
      if (savedThread && state.companionOpen && state.activeTab === 'ai' && curFocus
        && anchorKey(curFocus.bookKey, curFocus.chapterN, curFocus.paraIndex) === k) {
        var curOut = $('cpAiOutput');
        if (curOut) {
          curOut.innerHTML = renderAiMessagesHtml(savedThread.messages || []);
          curOut.scrollTop = curOut.scrollHeight;
        }
        var infoEl = $('cpAiThreadInfo');
        if (infoEl) {
          infoEl.textContent = '已续接本段对话（共 ' + savedThread.messages.length + ' 条 · 自动保存在本机并随账号同步）';
        }
      }
    }).catch(function (err) {
      failed = true;
      removeLoading();
      if (err && err.name === 'AbortError') {
        var cleanPartial = cleanAiText(answer);
        if (cleanPartial) {
          var stopIso = new Date().toISOString();
          var partialAdded = asked
            ? [
                { role: 'user', content: asked, mode: activeMode, createdAt: stopIso },
                { role: 'assistant', content: cleanPartial, mode: activeMode, createdAt: stopIso },
              ]
            : [{ role: 'assistant', content: cleanPartial, mode: activeMode, createdAt: stopIso }];
          appendAiMessages(ctx, partialAdded, activeMode);
        }
        answer += '\n（已停止）';
        aMsg.innerHTML = '<div class="cp-ai-msg-body">' + renderAiMarkdown(answer) + '</div>';
      } else {
        renderAiError(err && err.userMessage ? err.userMessage : err && err.message, err && err.code, err && err.quota);
      }
    }).then(function () {
      clearInterval(loadingTimer);
      removeLoading();
      if (state.aiAbort === controller) state.aiAbort = null;
      var hasMsgs = getAiMessages(ctx.bookKey, ctx.chapterN, ctx.paraIndex).length > 0;
      if (genBtn) {
        genBtn.disabled = false;
        genBtn.textContent = hasMsgs ? '继续追问' : '开始伴读';
      }
      if (stopBtn) { stopBtn.disabled = true; stopBtn.hidden = true; }
      // 仅在用户没有续写新内容时清空输入框，避免异步完成时误删正在输入的草稿
      if (input && input.value === inputValueAtStart) input.value = '';
      updateAiQuotaUi();
    });
  }

  // 记录上次渲染对应的「段落 + 页签」。后台事件（同步应用、数据加载等）触发的
  // 重渲染若锚点未变，则保留当前滚动位置，避免边批内容被弹回顶部。
  var cpRenderKey = '';

  // 快照伴读面板内所有带 id 输入控件的值 / 光标 / 焦点，用于重渲染后还原
  function snapshotPanelFields() {
    var body = $('cpBody');
    var snap = null;
    if (body) {
      var fields = body.querySelectorAll('input, textarea, select');
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        if (!f.id) continue;
        if (!snap) snap = {};
        snap[f.id] = {
          v: f.value,
          s: (typeof f.selectionStart === 'number') ? f.selectionStart : null,
          e: (typeof f.selectionEnd === 'number') ? f.selectionEnd : null,
          focus: document.activeElement === f,
        };
      }
    }
    return snap;
  }

  function restorePanelFields(snap) {
    if (!snap) return;
    for (var id in snap) {
      if (!Object.prototype.hasOwnProperty.call(snap, id)) continue;
      var el = document.getElementById(id);
      if (!el) continue;
      var s = snap[id];
      el.value = s.v;
      if (s.focus) {
        try { el.focus({ preventScroll: true }); } catch (err) { el.focus(); }
        if (s.s != null) {
          try { el.setSelectionRange(s.s, s.e != null ? s.e : s.s); } catch (err) {}
        }
      }
    }
  }

  function renderCompanion(opts) {
    var body = $('cpBody');
    if (!body) return;
    var ctx = getFocusedContext();
    if (!ctx) {
      body.innerHTML = '<p class="cp-prose">请先打开任意章节，轻点段落即可开始。</p>';
      return;
    }

    $('cpTitle').textContent = ctx.bookName + ' · ' + ctx.chapterLabel;
    $('cpSub').textContent = '第 ' + (ctx.paraIndex + 1) + ' 段';

    var tabs = document.querySelectorAll('.cp-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-cp-tab') === state.activeTab);
    }

    var nextKey = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex) + '\n' + state.activeTab;
    var keepScroll = nextKey === cpRenderKey;
    var prevScroll = body.scrollTop;
    // 同一「段落 + 页签」下的后台重渲染（同步心跳、数据就绪等）不能丢用户正在输入的草稿：
    // 先快照再渲染后还原；显式重置（如笔记保存后清空）通过 opts.resetFields 跳过。
    var panelSnapshot = (keepScroll && !(opts && opts.resetFields)) ? snapshotPanelFields() : null;

    if (state.activeTab === 'gloss') renderGlossTab(body, ctx);
    else if (state.activeTab === 'probe') renderProbeTab(body, ctx);
    else if (state.activeTab === 'echo') renderEchoTab(body, ctx);
    else if (state.activeTab === 'ai') renderAiTab(body, ctx);
    else renderNoteTab(body, ctx);

    if (panelSnapshot) {
      restorePanelFields(panelSnapshot);
      body.scrollTop = prevScroll;
    } else {
      body.scrollTop = keepScroll ? prevScroll : 0;
    }
    cpRenderKey = nextKey;
  }

  function renderGlossTab(body, ctx) {
    var reader = window.GuoxueReader;
    var data = reader && reader.getData ? reader.getData() : null;
    var ch = data && data.chapters ? data.chapters[ctx.chapterN - 1] : null;
    var totalParas = (ch && Array.isArray(ch.paras)) ? ch.paras.length : 1;
    var panels = (ch && ch.panels && typeof ch.panels === 'object') ? ch.panels : {};

    var html = '<div class="cp-quote">' + esc(ctx.text || '（本段暂无原文）') + '</div>';

    if (ctx.translation) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>本段译文</span></div>'
        + '<p class="cp-prose">' + esc(ctx.translation) + '</p></div>';
    } else if (Array.isArray(panels.yi) && panels.yi.length) {
      var yiList = panels.yi.slice(0, 6).map(function (it) {
        if (!it || typeof it !== 'object') return '';
        return '<div class="cp-gloss-row">'
          + (it.src ? '<div class="cp-gloss-src">' + esc(stripHtmlStr(it.src)) + '</div>' : '')
          + (it.tr ? '<div class="cp-gloss-tr">' + esc(stripHtmlStr(it.tr)) + '</div>' : '')
          + '</div>';
      }).join('');
      if (yiList) {
        html += '<div class="cp-sec"><div class="cp-sec-h"><span>本章译文</span></div>' + yiList + '</div>';
      }
    }

    if (ctx.insight) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>本段要义</span></div>'
        + '<p class="cp-prose">' + esc(ctx.insight) + '</p></div>';
    }

    if (ctx.notes) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>随句注释</span></div>'
        + '<p class="cp-prose">' + esc(ctx.notes) + '</p></div>';
    } else if (Array.isArray(panels.zhu) && panels.zhu.length) {
      var zhuList = panels.zhu.slice(0, 8).map(function (z) {
        if (!z || typeof z !== 'object') return '';
        return '<div class="cp-zhu-item"><b>' + esc(stripHtmlStr(z.term || '')) + '</b>：' + esc(stripHtmlStr(z.text || '')) + '</div>';
      }).join('');
      if (zhuList) {
        html += '<div class="cp-sec"><div class="cp-sec-h"><span>本章注释</span></div>' + zhuList + '</div>';
      }
    }

    if (!ctx.insight && !ctx.translation && panels.chuan && Array.isArray(panels.chuan.paras) && panels.chuan.paras.length) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>章旨串讲</span></div>'
        + '<p class="cp-prose">' + esc(stripHtmlStr(panels.chuan.paras[0])) + '</p></div>';
    } else if (Array.isArray(panels.dao) && panels.dao.length) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>导读提示</span></div>'
        + '<p class="cp-prose">' + esc(stripHtmlStr(panels.dao[0])) + '</p></div>';
    }

    var aiMsgs = getAiMessages(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var aiLabel = aiMsgs.length ? ('续聊 AI 伴读（' + aiMsgs.length + '）→') : 'AI 伴读此句 →';
    html += '<div class="cp-gloss-actions">'
      + '<button type="button" class="btn cp-btn-primary" data-cp-jump="ai">' + esc(aiLabel) + '</button>'
      + '<button type="button" class="btn ghost" data-cp-jump="note">写下笔记</button>'
      + '</div>';

    if (totalParas > 1) {
      html += '<div class="cp-para-nav">'
        + '<button type="button" class="cp-para-btn" data-cp-para-step="-1"' + (ctx.paraIndex <= 0 ? ' disabled' : '') + '>← 上一段</button>'
        + '<span class="cp-para-cnt">' + (ctx.paraIndex + 1) + ' / ' + totalParas + '</span>'
        + '<button type="button" class="cp-para-btn" data-cp-para-step="1"' + (ctx.paraIndex >= totalParas - 1 ? ' disabled' : '') + '>下一段 →</button>'
        + '</div>';
    }

    body.innerHTML = html;
  }

  function renderProbeTab(body, ctx) {
    var reflects = getReflects();
    var k = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var ref = reflects[k] || { answer: '' };

    var html = '<div class="cp-quote">' + esc(ctx.text) + '</div>';
    if (ctx.insight) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>本段要义</span></div>'
        + '<p class="cp-prose">' + esc(ctx.insight) + '</p></div>';
    } else if (ctx.translation) {
      html += '<div class="cp-sec"><div class="cp-sec-h"><span>白话译文</span></div>'
        + '<p class="cp-prose">' + esc(ctx.translation) + '</p></div>';
    }

    var qText = ctx.question || '如果把这段话放到眼下正在经历的一件事上，最值得警醒或借鉴的一点是什么？';
    html += '<div class="cp-sec"><div class="cp-sec-h"><span>思考题</span></div>'
      + '<div class="cp-question">' + esc(qText) + '</div></div>';

    html += '<div class="cp-sec"><div class="cp-sec-h"><span>写下我的思考</span></div>'
      + '<textarea class="cp-textarea" id="cpReflectInput" placeholder="试着用自己的话回答上面的问题，写下体会或疑惑……">' + esc(ref.answer || '') + '</textarea>'
      + '<div class="cp-btn-row">'
      + '  <button type="button" class="btn ghost" id="cpSaveReflectBtn">保存思考</button>'
      + '  <button type="button" class="btn" id="cpReflectToCardBtn">存为我的笔记</button>'
      + '</div></div>';

    body.innerHTML = html;
  }

  function renderEchoTab(body, ctx) {
    if (!state.crossIndex) {
      body.innerHTML = '<p class="cp-prose">正在整理全站相关原文…</p>';
      fetchCrossIndex().then(function () {
        if (state.activeTab === 'echo' && state.companionOpen) renderCompanion();
      });
      return;
    }

    var pid = anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex);
    var searchQ = state.echoQuery || '';
    var cids = conceptsOf(pid);
    var conceptLine = cids.length ? cids.map(themeNameById).join(' · ') : '全书检索';

    body.innerHTML = '<div class="cp-sec" style="padding-bottom:10px;margin-bottom:10px">'
      + '<div class="cp-sec-h"><span>跨书相关原文</span><span style="font-weight:400;color:var(--muted)">' + esc(conceptLine) + '</span></div>'
      + '<input type="search" class="cp-input" id="cpEchoSearch" value="' + esc(searchQ) + '" placeholder="在全部书目中搜索原句、主题或词句…">'
      + '</div>'
      + '<div id="cpEchoList"><p class="cp-prose" style="color:var(--muted)">正在检索相关原文…</p></div>';

    var listEl = body.querySelector('#cpEchoList');
    var seq = (state._echoSeq = (state._echoSeq || 0) + 1);
    fetchRelated(pid, searchQ).then(function (matches) {
      if (seq !== state._echoSeq || !listEl || !listEl.isConnected) return;
      if (!matches.length) {
        state.lastEchoItems = [];
        listEl.innerHTML = '<p class="cp-prose" style="color:var(--muted)">暂无直接匹配的其他书句段，可尝试在上方输入关键词（如「止」「诚」「心」「德」）检索全站经典。</p>';
        return;
      }
      state.lastEchoItems = matches.map(function (p) {
        var reasonTxt = p.shared && p.shared.length
          ? '共有主题：' + p.shared.map(themeNameById).join(' · ')
          : (searchQ ? '关键词检索：' + searchQ : '相关义理互参');
        return {
          bookKey: p.bookKey,
          bookName: p.bookName,
          chapterN: p.chapterN,
          chapterLabel: p.chapterLabel,
          paraIndex: p.paraIndex,
          reason: reasonTxt,
        };
      });
      listEl.innerHTML = matches.map(function (p, idx) {
        var tagsTxt = p.shared && p.shared.length ? p.shared.map(themeNameById).join(' · ') : p.cat;
        return '<div class="echo-item">'
          + '<div class="echo-meta"><span class="echo-book">《' + esc(p.bookName) + '》· ' + esc(p.chapterLabel) + '</span><span>' + esc(tagsTxt) + '</span></div>'
          + '<div class="echo-src">' + esc(p.text) + '</div>'
          + (p.insight ? '<div class="echo-tr"><span class="echo-tr-label">要义</span>' + esc(p.insight) + '</div>' : '')
          + (p.translation ? '<div class="echo-tr"><span class="echo-tr-label">译文</span>' + esc(p.translation) + '</div>' : '')
          + '<div class="echo-acts">'
          + '  <button type="button" class="btn" data-echo-compare="' + idx + '">同屏对照</button>'
          + '  <button type="button" class="btn ghost" data-echo-jump="' + esc(p.bookKey) + ':' + p.chapterN + ':' + p.paraIndex + '">前往阅读</button>'
          + '</div></div>';
      }).join('');
    });
  }

  function renderNoteTab(body, ctx) {
    var quote = state.draftQuote || ctx.text;
    var notes = getNotes().filter(function (c) {
      return c.bookKey === ctx.bookKey && c.chapterN === ctx.chapterN && c.paraIndex === ctx.paraIndex;
    });

    var noteCids = conceptsOf(anchorKey(ctx.bookKey, ctx.chapterN, ctx.paraIndex));
    var suggestedTags = noteCids.length
      ? noteCids.map(themeNameById).slice(0, 3)
      : ['修身', '体会', '疑问'];

    var html = '<div class="cp-sec">'
      + '<div class="cp-sec-h"><span>摘录原句</span>'
      + (isMobile() ? '<button type="button" class="cp-icon-btn" id="cpTriggerPickBtn">重选句段</button>' : '')
      + '</div>'
      + '<div class="cp-quote" id="cpDraftQuote">' + esc(quote) + '</div>'
      + '<textarea class="cp-textarea" id="cpNoteInput" placeholder="写下这一句给你的体会、疑问或现实对照……"></textarea>'
      + '<input type="text" class="cp-input" id="cpTagsInput" style="margin-top:8px" placeholder="标签（空格分隔，可选）">'
      + '<div class="tag-suggest">' + suggestedTags.map(function (tg) {
          return '<button type="button" data-add-tag="' + esc(tg) + '">+' + esc(tg) + '</button>';
        }).join('') + '</div>'
      + '<div class="cp-btn-row"><button type="button" class="btn" id="cpSaveCardBtn">保存到我的笔记</button></div>'
      + '</div>';

    html += '<div class="cp-sec"><div class="cp-sec-h"><span>本段已有笔记（' + notes.length + '）</span>'
      + '<button type="button" class="cp-icon-btn" id="cpOpenAllCardsBtn">全部笔记</button></div>';

    if (!notes.length) {
      html += '<p class="cp-prose" style="color:var(--muted)">本段还没有笔记。写下的思考会自动保存在「我的笔记」里。</p>';
    } else {
      html += notes.map(function (c) {
        var tagsHtml = (c.tags && c.tags.length) ? c.tags.map(function (t) { return '#' + t; }).join(' ') : '';
        return '<div class="mini-card">'
          + '<div class="mini-card-quote">「' + esc(c.quote) + '」</div>'
          + '<div class="mini-card-note note-body">' + renderNoteHtml(c.note) + '</div>'
          + '<div class="mini-card-foot"><span>' + esc(tagsHtml ? tagsHtml + ' · ' : '') + esc((c.createdAt || '').slice(0, 10)) + '</span>'
          + '<button type="button" class="mini-card-del" data-del-card="' + esc(c.id) + '">删除</button></div>'
          + '</div>';
      }).join('');
    }
    html += '</div>';
    body.innerHTML = html;
  }

  // ------------------------------------------- 按需同屏对照组件 ----------
  function bookTitleByKey(bookKey) {
    var books = getKnownBooks();
    for (var i = 0; i < books.length; i++) {
      if (books[i].key === bookKey) return books[i].book;
    }
    return bookKey;
  }

  function openCompare(bookKey, chapterN, paraIndex, opts) {
    opts = opts || {};
    if (!bookKey) return;

    var explicitPrev = typeof opts.prevSidebarCollapsed === 'boolean' ? opts.prevSidebarCollapsed : undefined;
    enterAutoCollapsedSidebar(explicitPrev);

    var items = Array.isArray(opts.items) && opts.items.length
      ? opts.items
      : [{
          bookKey: bookKey,
          bookName: opts.bookName || bookTitleByKey(bookKey),
          chapterN: chapterN || 1,
          chapterLabel: opts.chapterLabel || '',
          paraIndex: paraIndex != null ? paraIndex : null,
          reason: opts.reason || '相关原文互参',
        }];
    var currentIndex = typeof opts.currentIndex === 'number'
      ? Math.min(Math.max(opts.currentIndex, 0), items.length - 1)
      : 0;
    var activeItem = items[currentIndex] || items[0];

    state.compareTarget = {
      bookKey: activeItem.bookKey,
      bookName: activeItem.bookName || bookTitleByKey(activeItem.bookKey),
      chapterN: activeItem.chapterN || 1,
      chapterLabel: activeItem.chapterLabel || '',
      paraIndex: activeItem.paraIndex != null ? activeItem.paraIndex : null,
      reason: activeItem.reason || opts.reason || '相关原文互参',
      items: items,
      currentIndex: currentIndex,
      collapsed: false,
      showTr: true,
    };
    if (state.companionOpen) {
      setCompanionOpen(false);
    }
    document.body.classList.add('compare-open');
    renderComparePane();
  }

  function closeCompare() {
    if (!state.compareTarget && !document.body.classList.contains('compare-open')) return;
    state.compareTarget = null;
    document.body.classList.remove('compare-open');
    maybeRestoreAutoCollapsedSidebar();
  }

  function renderComparePane() {
    var pane = $('comparePane');
    if (!pane || !state.compareTarget) return;
    var t = state.compareTarget;
    var totalMatches = t.items ? t.items.length : 1;
    var bName = t.bookName || bookTitleByKey(t.bookKey);
    var chTitleTxt = t.chapterLabel ? (' · ' + t.chapterLabel) : (' · 第' + (t.chapterN || 1) + '章');

    pane.classList.toggle('is-collapsed', !!t.collapsed);
    pane.innerHTML = '<div class="cmp-bar">'
      + '<div class="cmp-bar-top">'
      + '  <div class="cmp-head-meta">'
      + '    <div class="cmp-head-title" id="cmpHeadTitle">对照：《' + esc(bName) + '》' + esc(chTitleTxt) + '</div>'
      + '    <div class="cmp-head-sub" id="cmpHeadSub">' + esc(t.reason || '相关原文互参') + '</div>'
      + '  </div>'
      + '  <div class="cmp-head-win">'
      + '    <button type="button" class="cp-icon-btn cmp-collapse-btn" id="cmpCollapseBtn">' + (t.collapsed ? '展开' : '收起') + '</button>'
      + '    <button type="button" class="cp-icon-btn" id="cmpCloseBtn">退出</button>'
      + '  </div>'
      + '</div>'
      + '<div class="cmp-head-acts">'
      + (totalMatches > 1
          ? '<div class="cmp-match-nav">'
            + '<button type="button" class="cp-icon-btn" id="cmpPrevMatch" title="上一条关联原文" aria-label="上一条关联原文">‹</button>'
            + '<span class="cmp-match-cnt">' + (t.currentIndex + 1) + '/' + totalMatches + '</span>'
            + '<button type="button" class="cp-icon-btn" id="cmpNextMatch" title="下一条关联原文" aria-label="下一条关联原文">›</button>'
            + '</div>'
          : '')
      + '  <div class="cmp-tool-btns">'
      + '    <button type="button" class="cp-icon-btn" id="cmpSwapBtn" title="将对照章节切为主读，原主读移入对照">互换主读</button>'
      + '    <button type="button" class="cp-icon-btn" id="cmpTrBtn">' + (t.showTr ? '藏译' : '显译') + '</button>'
      + '    <button type="button" class="cp-icon-btn" id="cmpSavePairBtn">存为笔记</button>'
      + '  </div>'
      + '</div>'
      + '</div>'
      + '<div class="cmp-body" id="cmpBody"><p class="cp-prose">正在载入…</p></div>';

    fetchBookData(t.bookKey).then(function (bookData) {
      if (!state.compareTarget || state.compareTarget.bookKey !== t.bookKey || state.compareTarget.chapterN !== t.chapterN) return;
      var ch = bookData.chapters[Math.min(Math.max((t.chapterN || 1) - 1, 0), bookData.chapters.length - 1)];
      if (!ch) return;
      var resolvedTitle = '对照：《' + bookData.meta.book + '》 · ' + (ch.label || ch.title || ('第' + ch.n + '章'));
      var titleEl = $('cmpHeadTitle');
      if (titleEl) titleEl.textContent = resolvedTitle;

      var r = ch.reading || {};
      var parasHtml = (ch.paras || []).map(function (pHtml, idx) {
        var rp = (r.paragraphs && r.paragraphs[idx]) || {};
        var tr = rp.translation || (r.translations && r.translations[idx]) || '';
        var isTarget = t.paraIndex === idx;
        return '<div class="cmp-para' + (isTarget ? ' is-target' : '') + '" data-cmp-para="' + idx + '">'
          + '<div>' + pHtml + '</div>'
          + (t.showTr && tr ? '<div class="cmp-tr">' + esc(tr) + '</div>' : '')
          + '</div>';
      }).join('');
      var cmpBody = $('cmpBody');
      if (cmpBody) {
        cmpBody.innerHTML = '<div class="cmp-ch-title">《' + esc(bookData.meta.book) + '》· ' + esc(ch.label || ch.title) + '</div>' + parasHtml;
        if (t.paraIndex != null) {
          var targetNode = cmpBody.querySelector('[data-cmp-para="' + t.paraIndex + '"]');
          if (targetNode) {
            setTimeout(function () {
              cmpBody.scrollTop = Math.max(0, targetNode.offsetTop - 24);
            }, 20);
          }
        }
      }
    }).catch(function () {
      var cmpBody = $('cmpBody');
      if (cmpBody) cmpBody.innerHTML = '<p class="cp-prose">载入对照章节失败，请重试。</p>';
    });
  }

  // -------------------------------------- 全站弹窗：我的笔记 & 伴读 & 主题 ----
  function setModalActiveTab(tabId) {
    var tabs = document.querySelectorAll('#dmTabs .dm-tab');
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute('data-dm-tab') === tabId;
      tabs[i].classList.toggle('active', active);
      tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function closeDmMoreMenu() {
    var d = $('dmMoreMenu');
    if (d && d.open) d.removeAttribute('open');
  }

  function ensureGlobalModals() {
    if ($('deepModalMask')) return;
    var mask = document.createElement('div');
    mask.className = 'deep-modal-mask';
    mask.id = 'deepModalMask';
    mask.innerHTML = '<div class="deep-modal" role="dialog" aria-modal="true" aria-label="笔记与研读记录">'
      + '<div class="dm-head">'
      + '  <div class="dm-head-main">'
      + '    <div class="dm-tabs" id="dmTabs" role="tablist">'
      + '      <button type="button" class="dm-tab active" data-dm-tab="notes" role="tab" aria-selected="true">我的笔记</button>'
      + '      <button type="button" class="dm-tab" data-dm-tab="ai" role="tab" aria-selected="false">伴读记录</button>'
      + '      <button type="button" class="dm-tab" data-dm-tab="themes" role="tab" aria-selected="false">主题索引</button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="dm-actions" id="dmHeadActions">'
      + '    <details class="dm-more" id="dmMoreMenu">'
      + '      <summary class="btn ghost" id="dmExportSummary">导出 ▾</summary>'
      + '      <div class="dm-more-menu" role="menu">'
      + '        <button type="button" class="dm-menu-item" id="cbExportMdBtn" role="menuitem">导出 Markdown</button>'
      + '        <button type="button" class="dm-menu-item" id="cbExportKbBtn" role="menuitem">双链知识库导出</button>'
      + '        <div class="dm-menu-sep" aria-hidden="true"></div>'
      + '        <button type="button" class="dm-menu-item" id="cbExportJsonBtn" role="menuitem">备份 JSON</button>'
      + '        <label class="dm-menu-item" role="menuitem">导入备份…<input type="file" id="cbImportInput" accept=".json,application/json" hidden></label>'
      + '      </div>'
      + '    </details>'
      + '    <button type="button" class="dm-close-btn" id="dmCloseBtn" aria-label="关闭">×</button>'
      + '  </div>'
      + '</div>'
      + '<div class="dm-sync-strip" id="dmSyncStrip" hidden><div class="dm-sync dm-sync--compact" id="dmSyncBar"></div></div>'
      + '<div class="dm-toolbar" id="dmToolbar"></div>'
      + '<div class="dm-kb-gate" id="dmKbGate" hidden></div>'
      + '<div class="dm-body" id="dmBody"></div>'
      + '</div>';
    document.body.appendChild(mask);

    mask.addEventListener('click', function (e) {
      if (e.target === mask) { closeDmMoreMenu(); closeGlobalModal(); return; }
      var more = $('dmMoreMenu');
      if (more && more.open && !more.contains(e.target)) closeDmMoreMenu();
    });
    $('dmTabs').addEventListener('click', function (e) {
      var tab = e.target.closest('[data-dm-tab]');
      if (!tab) return;
      closeDmMoreMenu();
      var tid = tab.getAttribute('data-dm-tab');
      if (tid === 'notes') openMyNotes();
      else if (tid === 'ai') openAiHistoryModal();
      else if (tid === 'themes') openThemeIndex();
    });
    $('dmCloseBtn').addEventListener('click', closeGlobalModal);
  }

  function closeGlobalModal() {
    closeDmMoreMenu();
    var mask = $('deepModalMask');
    if (mask) mask.classList.remove('open');
    if ($('dmKbGate')) $('dmKbGate').hidden = true;
  }

  function openMyNotes(filterTag) {
    ensureGlobalModals();
    state.refreshAiHistoryList = null;
    var mask = $('deepModalMask');
    mask.classList.add('open');
    setModalActiveTab('notes');
    if ($('dmMoreMenu')) $('dmMoreMenu').hidden = false;
    closeDmMoreMenu();
    if ($('dmSyncStrip')) $('dmSyncStrip').hidden = false;
    if (window.GuoxueAccount && $('dmSyncBar')) window.GuoxueAccount.mountSyncBar($('dmSyncBar'));

    if ($('dmKbGate')) $('dmKbGate').hidden = true;

    $('dmToolbar').style.display = 'flex';
    $('dmToolbar').innerHTML = ''
      + '<input type="search" id="cbSearchInput" placeholder="搜索笔记、原句或 #标签…" value="' + esc(filterTag || '') + '">'
      + '<select id="cbBookFilter"><option value="all">全部书目</option></select>';

    // 动态读取全部书目填充筛选框（兼容任意新增书籍）
    fetchBooksList().then(function (books) {
      var sel = $('cbBookFilter');
      if (!sel) return;
      var curVal = sel.value || 'all';
      sel.innerHTML = '<option value="all">全部书目</option>' + books.map(function (b) {
        return '<option value="' + esc(b.key) + '">' + esc(b.book) + '</option>';
      }).join('');
      sel.value = curVal;
    });

    function renderList() {
      var q = ($('cbSearchInput').value || '').trim().toLowerCase().replace(/^#/, '');
      var bf = $('cbBookFilter').value;
      var all = getNotes();
      var filtered = all.filter(function (c) {
        if (bf !== 'all' && c.bookKey !== bf) return false;
        if (q) {
          var hay = (c.quote + ' ' + c.note + ' ' + (c.tags || []).join(' ') + ' ' + c.bookName + ' ' + c.chapterLabel).toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });

      var body = $('dmBody');
      if (!filtered.length) {
        body.innerHTML = '<p class="cp-prose" style="color:var(--muted);text-align:center;padding:36px 12px">'
          + (all.length ? '没有符合筛选条件的笔记。' : '还没有笔记。阅读时划选经文，或轻点段落选择「写笔记」，思考便会记录在这里。')
          + '</p>';
        return;
      }

      body.innerHTML = '<div class="cardbox-grid">' + filtered.map(function (c) {
        var jumpHref = '/' + esc(c.bookKey) + '/#ch-' + c.chapterN;
        var compareHtml = c.compareRef
          ? '<div class="cb-card-links">对照：<span>《' + esc(c.compareRef.bookName) + '》' + esc(c.compareRef.chapterLabel) + '</span></div>'
          : '';

        return '<article class="cb-card">'
          + '<div class="cb-card-top">'
          + '  <a href="' + jumpHref + '" class="cb-card-loc" data-cb-jump="' + esc(c.bookKey) + ':' + c.chapterN + ':' + c.paraIndex + '">《' + esc(c.bookName) + '》· ' + esc(c.chapterLabel) + ' · 第' + (c.paraIndex + 1) + '段</a>'
          + '</div>'
          + '<div class="cb-card-quote">「' + esc(c.quote) + '」</div>'
          + '<div class="cb-card-note note-body">' + renderNoteHtml(c.note) + '</div>'
          + (c.tags && c.tags.length ? '<div class="cb-card-tags">' + esc(c.tags.map(function (t) { return '#' + t; }).join('  ')) + '</div>' : '')
          + compareHtml
          + '<div class="cb-card-foot">'
          + '  <span>' + esc((c.createdAt || '').slice(0, 10)) + '</span>'
          + '  <button type="button" data-cb-del="' + esc(c.id) + '">删除</button>'
          + '</div>'
          + '</article>';
      }).join('') + '</div>';
    }

    renderList();
    state.refreshNotesList = renderList;

    $('cbSearchInput').oninput = renderList;
    $('cbBookFilter').onchange = renderList;
    $('cbExportMdBtn').onclick = function () { closeDmMoreMenu(); exportAllMarkdown(); };
    $('cbExportKbBtn').onclick = function () {
      closeDmMoreMenu();
      var acc = window.GuoxueAccount;
      var ent = acc && acc.getEntitlements ? acc.getEntitlements() : null;
      if (ent && ent.canUseProFeatures) {
        exportKnowledgeBaseMarkdown({ sampleOnly: false });
        return;
      }
      var gate = $('dmKbGate');
      if (!gate) { exportKnowledgeBaseMarkdown({ sampleOnly: true }); return; }
      gate.hidden = false;
      gate.innerHTML = ''
        + '<div class="dm-kb-gate-copy">'
        + '  <strong>双链知识库导出（Obsidian / Notion / 飞书）为修身智囊 Pro 工具</strong>'
        + '  <span>普通 Markdown 与 JSON 备份永久免费；双链版导出为多文件 Obsidian 库（.zip），自动生成 <code>[[书名/章节]]</code>、<code>[[母题]]</code> 双向链接、Callout 卡片与母题聚合索引，解压后可直接生成反向链接与关系图谱。</span>'
        + '</div>'
        + '<div class="dm-kb-gate-acts">'
        + '  <button type="button" class="btn ghost" id="dmKbSampleBtn">导出示例（前 3 条）</button>'
        + '  <a class="btn" href="/account">前往用户中心激活</a>'
        + '  <button type="button" class="btn ghost" id="dmKbCloseBtn">收起</button>'
        + '</div>';
      $('dmKbSampleBtn').onclick = function () {
        exportKnowledgeBaseMarkdown({ sampleOnly: true });
      };
      $('dmKbCloseBtn').onclick = function () {
        gate.hidden = true;
      };
    };
    $('cbExportJsonBtn').onclick = function () { closeDmMoreMenu(); exportAllJson(); };
    $('cbImportInput').onchange = function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var arr = JSON.parse(String(fr.result || '[]'));
          if (!Array.isArray(arr)) throw new Error('格式无效');
          var cur = getNotes();
          var seen = {};
          cur.forEach(function (x) { seen[x.id] = true; });
          var added = 0;
          arr.forEach(function (x) {
            if (x && x.id && !seen[x.id]) { cur.unshift(x); seen[x.id] = true; added++; }
          });
          saveNotes(cur);
          renderList();
          toast('已导入 ' + added + ' 条笔记');
        } catch (err) {
          toast('导入失败：JSON 格式不正确');
        }
      };
      fr.readAsText(file);
    };

    $('dmBody').onclick = function (e) {
      var t = e.target;
      var delBtn = t.closest('[data-cb-del]');
      if (delBtn) {
        var did = delBtn.getAttribute('data-cb-del');
        saveNotes(getNotes().filter(function (x) { return x.id !== did; }));
        renderList();
        if (state.companionOpen && state.activeTab === 'note') renderCompanion();
        refreshVisibleParagraphs();
        return;
      }
      var jmp = t.closest('[data-cb-jump]');
      if (jmp) {
        e.preventDefault();
        var parts = jmp.getAttribute('data-cb-jump').split(':');
        jumpToBookParagraph(parts[0], Number(parts[1]), Number(parts[2]));
        closeGlobalModal();
      }
    };
  }

  function openAiHistoryModal(initialQuery) {
    ensureGlobalModals();
    state.refreshNotesList = null;
    var mask = $('deepModalMask');
    mask.classList.add('open');
    setModalActiveTab('ai');
    if ($('dmMoreMenu')) $('dmMoreMenu').hidden = true;
    closeDmMoreMenu();
    if ($('dmSyncStrip')) $('dmSyncStrip').hidden = false;
    if (window.GuoxueAccount && $('dmSyncBar')) window.GuoxueAccount.mountSyncBar($('dmSyncBar'));

    if ($('dmKbGate')) $('dmKbGate').hidden = true;

    $('dmToolbar').style.display = 'flex';
    $('dmToolbar').innerHTML = ''
      + '<input type="search" id="ahSearchInput" placeholder="搜索原句、我的追问或 AI 回答…" value="' + esc(initialQuery || '') + '">'
      + '<select id="ahBookFilter"><option value="all">全部书目</option></select>';

    fetchBooksList().then(function (books) {
      var sel = $('ahBookFilter');
      if (!sel) return;
      var curVal = sel.value || 'all';
      sel.innerHTML = '<option value="all">全部书目</option>' + books.map(function (b) {
        return '<option value="' + esc(b.key) + '">' + esc(b.book) + '</option>';
      }).join('');
      sel.value = curVal;
    });

    function buildTurnPreview(rec) {
      var msgs = Array.isArray(rec.messages) ? rec.messages : [];
      var lastUser = null;
      var lastAssistant = null;
      for (var i = msgs.length - 1; i >= 0; i--) {
        if (!lastAssistant && msgs[i].role === 'assistant') lastAssistant = msgs[i];
        if (!lastUser && msgs[i].role === 'user') lastUser = msgs[i];
        if (lastAssistant && lastUser) break;
      }
      var html = '';
      if (lastUser && lastUser.content) {
        var uTxt = String(lastUser.content).replace(/\s+/g, ' ').trim();
        if (uTxt.length > 90) uTxt = uTxt.slice(0, 90) + '…';
        html += '<div class="ah-turn is-user"><span class="ah-turn-role">我</span><span>' + esc(uTxt) + '</span></div>';
      }
      if (lastAssistant && lastAssistant.content) {
        var aTxt = cleanAiText(lastAssistant.content).replace(/\s+/g, ' ').trim();
        if (aTxt.length > 160) aTxt = aTxt.slice(0, 160) + '…';
        html += '<div class="ah-turn is-assistant"><span class="ah-turn-role">伴读</span><span>' + esc(aTxt) + '</span></div>';
      }
      return html;
    }

    function renderAiHistoryList() {
      var q = ($('ahSearchInput') && $('ahSearchInput').value || '').trim().toLowerCase();
      var bf = ($('ahBookFilter') && $('ahBookFilter').value) || 'all';
      var map = getAiChats();
      var keys = Object.keys(map);
      var list = [];
      for (var i = 0; i < keys.length; i++) {
        var rec = map[keys[i]];
        if (!rec || !Array.isArray(rec.messages) || !rec.messages.length) continue;
        rec._k = keys[i];
        list.push(rec);
      }
      list.sort(function (a, b) {
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });

      var filtered = list.filter(function (rec) {
        if (bf !== 'all' && rec.bookKey !== bf) return false;
        if (q) {
          var msgsText = rec.messages.map(function (m) { return m.content || ''; }).join(' ');
          var hay = ((rec.bookName || '') + ' ' + (rec.chapterLabel || '') + ' ' + (rec.quote || '') + ' ' + msgsText).toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });

      var body = $('dmBody');
      if (!filtered.length) {
        body.innerHTML = '<p class="cp-prose" style="color:var(--muted);text-align:center;padding:36px 12px">'
          + (list.length ? '没有符合筛选条件的 AI 伴读记录。' : '还没有 AI 伴读记录。在阅读页打开任意段落的「AI 伴读」后，完整对话会自动归档在这里，便于随时回查与续聊。')
          + '</p>';
        return;
      }

      body.innerHTML = '<div class="cardbox-grid">' + filtered.map(function (rec) {
        var bName = rec.bookName || bookTitleByKey(rec.bookKey);
        var chLbl = rec.chapterLabel || ('第' + (rec.chapterN || 1) + '章');
        var pNum = (rec.paraIndex || 0) + 1;
        var jumpHref = '/' + esc(rec.bookKey) + '/#ch-' + (rec.chapterN || 1);
        var modeName = rec.mode && AI_MODE_LABELS[rec.mode] ? AI_MODE_LABELS[rec.mode] : '伴读';
        var timeLbl = formatShortTime(rec.updatedAt);

        return '<article class="cb-card ah-card">'
          + '<div class="cb-card-top">'
          + '  <a href="' + jumpHref + '" class="cb-card-loc" data-ah-jump="' + esc(rec.bookKey) + ':' + (rec.chapterN || 1) + ':' + (rec.paraIndex || 0) + '">《' + esc(bName) + '》· ' + esc(chLbl) + ' · 第' + pNum + '段</a>'
          + '  <span class="ah-meta">' + esc(modeName) + ' · ' + rec.messages.length + ' 条</span>'
          + '</div>'
          + (rec.quote ? '<div class="cb-card-quote">「' + esc(rec.quote) + '」</div>' : '')
          + '<div class="ah-preview">' + buildTurnPreview(rec) + '</div>'
          + '<div class="cb-card-foot">'
          + '  <span class="ah-time">' + esc(timeLbl || '') + '</span>'
          + '  <div class="ah-acts">'
          + '    <button type="button" class="ah-act-primary" data-ah-jump="' + esc(rec.bookKey) + ':' + (rec.chapterN || 1) + ':' + (rec.paraIndex || 0) + '">继续伴读</button>'
          + '    <button type="button" data-ah-excerpt="' + esc(rec._k) + '">摘录末条</button>'
          + '    <button type="button" data-ah-del="' + esc(rec._k) + '">删除</button>'
          + '  </div>'
          + '</div>'
          + '</article>';
      }).join('') + '</div>';
    }

    renderAiHistoryList();
    state.refreshAiHistoryList = renderAiHistoryList;

    $('ahSearchInput').oninput = renderAiHistoryList;
    $('ahBookFilter').onchange = renderAiHistoryList;

    $('dmBody').onclick = function (e) {
      var t = e.target;
      var delBtn = t.closest('[data-ah-del]');
      if (delBtn) {
        var dk = delBtn.getAttribute('data-ah-del');
        if (!deleteAiThreadByKey(dk)) { toast('未能删除本机伴读记录'); return; }
        if (state.activeFocus && anchorKey(state.activeFocus.bookKey, state.activeFocus.chapterN, state.activeFocus.paraIndex) === dk) {
          state.aiSkipAutoKey = dk;
          if (state.companionOpen && state.activeTab === 'ai') renderCompanion();
        }
        renderAiHistoryList();
        toast('已删除本机伴读记录');
        return;
      }
      var exBtn = t.closest('[data-ah-excerpt]');
      if (exBtn) {
        var ek = exBtn.getAttribute('data-ah-excerpt');
        var recEx = getAiChats()[ek];
        if (!recEx || !Array.isArray(recEx.messages)) return;
        var msgsEx = recEx.messages;
        var lastAsstIdx = -1;
        for (var i = msgsEx.length - 1; i >= 0; i--) {
          if (msgsEx[i].role === 'assistant' && cleanAiText(msgsEx[i].content)) {
            lastAsstIdx = i;
            break;
          }
        }
        if (lastAsstIdx < 0) { toast('该对话暂无可摘录的伴读回答'); return; }
        var asstMsg = msgsEx[lastAsstIdx];
        var prevUserMsg = (lastAsstIdx > 0 && msgsEx[lastAsstIdx - 1].role === 'user') ? msgsEx[lastAsstIdx - 1] : null;
        var cleanAns = cleanAiText(asstMsg.content);
        var noteBody = prevUserMsg && String(prevUserMsg.content || '').trim()
          ? '我：' + String(prevUserMsg.content).trim() + '\n\n伴读：' + cleanAns
          : cleanAns;
        var modeTag = asstMsg.mode && AI_MODE_LABELS[asstMsg.mode] ? AI_MODE_LABELS[asstMsg.mode] : '';
        addNote({
          bookKey: recEx.bookKey,
          bookName: recEx.bookName || bookTitleByKey(recEx.bookKey),
          chapterN: recEx.chapterN || 1,
          chapterLabel: recEx.chapterLabel || ('第' + (recEx.chapterN || 1) + '章'),
          paraIndex: recEx.paraIndex || 0,
          quote: recEx.quote || '',
          note: noteBody.slice(0, 50000),
          tags: modeTag ? ['AI 伴读', modeTag] : ['AI 伴读'],
        });
        toast('已摘录到我的笔记');
        return;
      }
      var jmp = t.closest('[data-ah-jump]');
      if (jmp) {
        e.preventDefault();
        var parts = jmp.getAttribute('data-ah-jump').split(':');
        closeGlobalModal();
        jumpToBookParagraph(parts[0], Number(parts[1]), Number(parts[2]), { tab: 'ai' });
      }
    };
  }

  function openThemeIndex() {
    ensureGlobalModals();
    state.refreshNotesList = null;
    state.refreshAiHistoryList = null;
    var mask = $('deepModalMask');
    mask.classList.add('open');
    setModalActiveTab('themes');
    if ($('dmMoreMenu')) $('dmMoreMenu').hidden = true;
    closeDmMoreMenu();
    if ($('dmSyncStrip')) $('dmSyncStrip').hidden = true;
    if ($('dmKbGate')) $('dmKbGate').hidden = true;
    $('dmToolbar').style.display = 'none';
    $('dmBody').innerHTML = '<p class="cp-prose">正在梳理站内全部书籍的共有主题…</p>';

    fetchCrossIndex().then(function (idx) {
      var concepts = idx.concepts || [];
      var selectedId = concepts[0] ? concepts[0].id : '';
      var bookNameMap = {};
      (idx.books || []).forEach(function (b) { bookNameMap[b.key] = b.book; });
      var themeSeq = 0;

      // 骨架渲染：母题卡片网格即时可见，经文清单按需拉取正文后填充
      function renderThemesModal() {
        var cur = concepts.filter(function (c) { return c.id === selectedId; })[0] || concepts[0];
        var grid = '<div class="concept-map-grid">' + concepts.map(function (c) {
          var bNames = (c.books || []).map(function (bk) { return bookNameMap[bk] || bk; }).join(' · ');
          return '<button type="button" class="cm-card' + (cur && c.id === cur.id ? ' active' : '') + '" data-cm-id="' + esc(c.id) + '">'
            + '<div class="cm-head"><span class="cm-name">' + esc(c.name) + '</span><span class="cm-cat">' + esc(c.category) + '</span></div>'
            + '<div class="cm-desc">' + esc(c.desc) + '</div>'
            + '<div class="cm-books">收录于：' + esc(bNames || '站内典籍') + '</div>'
            + '</button>';
        }).join('') + '</div>';

        if (!cur) {
          state.lastThemeItems = [];
          $('dmBody').innerHTML = grid;
          return;
        }

        state.lastThemeItems = [];
        $('dmBody').innerHTML = grid + '<div id="dmThemeList"><p class="cp-prose">正在检索「' + esc(cur.name) + '」相关经文…</p></div>';

        var mySeq = ++themeSeq;
        fetchPassages((cur.passageIds || []).slice(0, 18)).then(function (hits) {
          if (mySeq !== themeSeq) return;
          var host = $('dmThemeList');
          if (!host) return;
          state.lastThemeItems = hits.map(function (p) {
            return {
              bookKey: p.bookKey,
              bookName: p.bookName,
              chapterN: p.chapterN,
              chapterLabel: p.chapterLabel,
              paraIndex: p.paraIndex,
              reason: '主题索引：' + cur.name,
            };
          });
          if (!hits.length) {
            host.innerHTML = '<p class="cp-prose">暂无收录经文。</p>';
            return;
          }
          host.innerHTML = '<div class="cp-sec"><div class="cp-sec-h"><span>「' + esc(cur.name) + '」相关经文（' + hits.length + ' 处）</span></div>'
            + hits.map(function (p, hIdx) {
                return '<div class="echo-item">'
                  + '<div class="echo-meta"><span class="echo-book">《' + esc(p.bookName) + '》· ' + esc(p.chapterLabel) + '</span><span>第 ' + (p.paraIndex + 1) + ' 段</span></div>'
                  + '<div class="echo-src">' + esc(p.text) + '</div>'
                  + (p.insight ? '<div class="echo-tr"><span class="echo-tr-label">要义</span>' + esc(p.insight) + '</div>' : '')
                  + (p.translation ? '<div class="echo-tr"><span class="echo-tr-label">译文</span>' + esc(p.translation) + '</div>' : '')
                  + '<div class="echo-acts">'
                  + (window.GuoxueReader ? '<button type="button" class="btn" data-cm-compare="' + hIdx + '">同屏对照</button>' : '')
                  + '<button type="button" class="btn ghost" data-cm-jump="' + esc(p.bookKey) + ':' + p.chapterN + ':' + p.paraIndex + '">前往阅读</button>'
                  + '</div></div>';
              }).join('')
            + '</div>';
        });
      }

      renderThemesModal();

      $('dmBody').onclick = function (e) {
        var cm = e.target.closest('[data-cm-id]');
        if (cm) {
          selectedId = cm.getAttribute('data-cm-id');
          renderThemesModal();
          return;
        }
        var cmp = e.target.closest('[data-cm-compare]');
        if (cmp) {
          var idx1 = Number(cmp.getAttribute('data-cm-compare'));
          var list = state.lastThemeItems || [];
          var picked = list[idx1];
          closeGlobalModal();
          if (picked) {
            openCompare(picked.bookKey, picked.chapterN, picked.paraIndex, {
              items: list,
              currentIndex: idx1,
              reason: picked.reason,
            });
          }
          return;
        }
        var jmp = e.target.closest('[data-cm-jump]');
        if (jmp) {
          var p2 = jmp.getAttribute('data-cm-jump').split(':');
          closeGlobalModal();
          jumpToBookParagraph(p2[0], Number(p2[1]), Number(p2[2]));
        }
      };
    });
  }

  function jumpToBookParagraph(bookKey, chN, paraIdx, opts) {
    opts = opts || {};
    var reader = window.GuoxueReader;
    if (reader && reader.getBookKey() === bookKey) {
      reader.showChapter(chN, { flash: true });
      setTimeout(function () {
        var fOpts = { scroll: true, open: true };
        if (opts.tab) fOpts.tab = opts.tab;
        focusParagraph(bookKey, chN, paraIdx || 0, fOpts);
      }, 60);
      return;
    }
    try {
      sessionStorage.setItem(LS_JUMP, JSON.stringify({
        bookKey: bookKey,
        chapterN: chN,
        paraIndex: paraIdx || 0,
        tab: opts.tab || '',
      }));
    } catch (e) {}
    window.location.href = '/' + bookKey + '/#ch-' + chN;
  }

  // ----------------------------------------- 导出 Markdown & JSON --------
  function exportAllMarkdown() {
    fetchBooksList().then(function (books) {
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

      // 动态遍历当前书库全部书籍的章末省察手记（新增书籍自动包含）
      var hasLegacy = false;
      books.forEach(function (b) {
        try {
          var raw = localStorage.getItem(b.key + '_sheng_') || localStorage.getItem(b.key + '_sheng_v1');
          if (!raw) return;
          var obj = JSON.parse(raw);
          Object.keys(obj).forEach(function (chN) {
            if (obj[chN] && String(obj[chN]).trim()) {
              if (!hasLegacy) { lines.push('## 二、各章省察手记', ''); hasLegacy = true; }
              lines.push('- **《' + b.book + '》第 ' + chN + ' 章**：' + String(obj[chN]).trim());
            }
          });
        } catch (e) {}
      });

      if (!notes.length && !hasLegacy) { toast('暂无可导出的笔记'); return; }
      downloadFile(lines.join('\n'), '国学共读我的笔记.md', 'text/markdown;charset=utf-8');
      toast('已导出 Markdown 笔记');
    });
  }

  function exportKnowledgeBaseMarkdown(opts) {
    var sampleOnly = !!(opts && opts.sampleOnly);
    if (!window.GuoxueKbExport) { toast('导出模块未加载，请刷新重试'); return; }
    Promise.all([fetchBooksList(), fetchCrossIndex()]).then(function (res) {
      var books = res[0] || [];
      var idx = res[1] || { passages: [] };
      var notesAll = getNotes();
      var reflects = getReflects();

      var shengList = [];
      books.forEach(function (b) {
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

      if (!notesAll.length && !shengList.length) {
        toast('暂无可导出的笔记或省察记录');
        return;
      }

      var notes = sampleOnly ? notesAll.slice(0, 3) : notesAll;
      var shengs = sampleOnly ? shengList.slice(0, 2) : shengList;

      var files = window.GuoxueKbExport.buildVaultFiles({
        notes: notes,
        shengList: shengs,
        reflects: reflects,
        crossIndex: idx,
        books: books,
        sampleOnly: sampleOnly,
      });
      var fname = sampleOnly ? '国学共读-知识库示例.zip' : '国学共读-知识库.zip';
      window.GuoxueKbExport.downloadVaultZip(files, fname);
      toast(sampleOnly ? '已导出双链知识库示例（前 3 条）' : '已导出完整双链知识库（Obsidian 库）');
    });
  }

  function exportAllJson() {
    var notes = getNotes();
    if (!notes.length) { toast('暂无笔记可备份'); return; }
    downloadFile(JSON.stringify(notes, null, 2), 'guoxue-notes-backup.json', 'application/json;charset=utf-8');
    toast('已备份 ' + notes.length + ' 条笔记');
  }

  function downloadFile(content, filename, mime) {
    var blob = new Blob([content], { type: mime });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  // ----------------------------------------- 笔记写入 & 事件绑定 ---------
  function openNoteWithQuote(bookKey, chN, paraIdx, quote) {
    state.draftQuote = quote || '';
    focusParagraph(bookKey, chN, paraIdx, { tab: 'note', open: true });
    setTimeout(function () {
      var ta = $('cpNoteInput');
      if (ta) {
        try { ta.focus({ preventScroll: true }); } catch (e) { ta.focus(); }
      }
    }, 80);
  }

  function refreshVisibleParagraphs() {
    var reader = window.GuoxueReader;
    if (!reader || !reader.getData()) return;
    var bookKey = reader.getBookKey();
    var chs = reader.getData().chapters || [];
    var arts = document.querySelectorAll('article.chapter');
    for (var i = 0; i < arts.length; i++) {
      var n = parseInt(arts[i].getAttribute('data-chapter'), 10);
      var chData = chs[n - 1];
      if (chData) {
        var slot = arts[i].querySelector('.ch-map-slot');
        if (slot && !slot.querySelector('.ch-map')) {
          renderChapterMap(bookKey, chData, arts[i]);
        }
        decorateParagraphs(bookKey, chData, arts[i]);
      }
    }
  }

  function addNote(payload) {
    var list = getNotes();
    var note = {
      id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      bookKey: payload.bookKey,
      bookName: payload.bookName,
      chapterN: payload.chapterN,
      chapterLabel: payload.chapterLabel,
      paraIndex: payload.paraIndex,
      quote: payload.quote,
      note: payload.note,
      tags: payload.tags || [],
      compareRef: payload.compareRef || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    list.unshift(note);
    saveNotes(list);
    refreshVisibleParagraphs();
    return note;
  }

  function bindCompanionEvents() {
    var backdrop = $('companionBackdrop');
    if (backdrop) backdrop.addEventListener('click', function () {
      if (document.body.classList.contains('compare-open')) closeCompare();
      else setCompanionOpen(false);
    });
    if ($('cpCloseBtn')) $('cpCloseBtn').addEventListener('click', function () { setCompanionOpen(false, { persist: true }); });
    var topCpBtn = $('companionToggleBtn');
    if (topCpBtn) topCpBtn.addEventListener('click', function () {
      var next = !state.companionOpen;
      setCompanionOpen(next, { persist: true });
      if (next) renderCompanion();
    });
    if ($('cpSnapBtn')) $('cpSnapBtn').addEventListener('click', function () { setSheetFull(!state.sheetFull); });
    if ($('cpGrab')) $('cpGrab').addEventListener('click', function () { setSheetFull(!state.sheetFull); });
    document.addEventListener('fullscreenchange', syncSheetWithNativeFullscreen);
    document.addEventListener('webkitfullscreenchange', syncSheetWithNativeFullscreen);
    bindCpResize();

    var cpPanel = $('companionPanel');
    if (cpPanel) {
      cpPanel.addEventListener('focusin', function (e) {
        if (isMobile() && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) {
          setSheetFull(true, { cssOnly: true });
        }
      });

      cpPanel.addEventListener('click', function (e) {
        var t = e.target;
        var jump = t.closest('[data-cp-jump]');
        if (jump) {
          stopAi();
          state.activeTab = jump.getAttribute('data-cp-jump');
          renderCompanion();
          return;
        }
        var pStep = t.closest('[data-cp-para-step]');
        if (pStep && !pStep.disabled) {
          var ctxStep = getFocusedContext();
          if (ctxStep) {
            var delta = Number(pStep.getAttribute('data-cp-para-step')) || 0;
            focusParagraph(ctxStep.bookKey, ctxStep.chapterN, Math.max(0, ctxStep.paraIndex + delta), { scroll: true, tab: 'gloss' });
          }
          return;
        }
        var tab = t.closest('[data-cp-tab]');
        if (tab) {
          stopAi();
          state.activeTab = tab.getAttribute('data-cp-tab');
          renderCompanion();
          return;
        }
        var aiModeBtn = t.closest('[data-ai-mode]');
        if (aiModeBtn) {
          state.aiMode = aiModeBtn.getAttribute('data-ai-mode');
          var modeEls = document.querySelectorAll('[data-ai-mode]');
          for (var mi = 0; mi < modeEls.length; mi++) {
            modeEls[mi].classList.toggle('active', modeEls[mi] === aiModeBtn);
          }
          return;
        }
        var aiQuickBtn = t.closest('[data-ai-quick]');
        if (aiQuickBtn) {
          var ctxQuick = getFocusedContext();
          if (!ctxQuick) return;
          state.aiMode = 'scenario';
          var mBtns = document.querySelectorAll('[data-ai-mode]');
          for (var qmi = 0; qmi < mBtns.length; qmi++) {
            mBtns[qmi].classList.toggle('active', mBtns[qmi].getAttribute('data-ai-mode') === 'scenario');
          }
          fetchSocratic(ctxQuick, aiQuickBtn.getAttribute('data-ai-quick') || '');
          return;
        }
        var aiAuthBtn = t.closest('[data-ai-open-auth]');
        if (aiAuthBtn) {
          if (window.GuoxueAccount && window.GuoxueAccount.openAuth) window.GuoxueAccount.openAuth();
          return;
        }
        if (t.id === 'cpAiGenerateBtn') {
          var ctxAi = getFocusedContext();
          if (!ctxAi) return;
          fetchSocratic(ctxAi, ($('cpAiInput') && $('cpAiInput').value || '').trim());
          return;
        }
        if (t.id === 'cpAiStopBtn') {
          stopAi();
          return;
        }
        if (t.id === 'cpAiOpenHistoryBtn') {
          location.href = '/account?tab=ai';
          return;
        }
        var aiExcerptBtn = t.closest('[data-ai-excerpt]');
        if (aiExcerptBtn) {
          var ctxEx = getFocusedContext();
          if (!ctxEx) return;
          var msgIdx = Number(aiExcerptBtn.getAttribute('data-ai-excerpt'));
          var msgsEx = getAiMessages(ctxEx.bookKey, ctxEx.chapterN, ctxEx.paraIndex);
          var asstEx = msgsEx[msgIdx];
          if (!asstEx || asstEx.role !== 'assistant') return;
          var cleanEx = cleanAiText(asstEx.content);
          if (!cleanEx) { toast('该条回复暂无可摘录内容'); return; }
          var prevUserEx = (msgIdx > 0 && msgsEx[msgIdx - 1].role === 'user') ? msgsEx[msgIdx - 1] : null;
          var excerptText = prevUserEx && String(prevUserEx.content || '').trim()
            ? '我：' + String(prevUserEx.content).trim() + '\n\n伴读：' + cleanEx
            : cleanEx;
          var exModeTag = asstEx.mode && AI_MODE_LABELS[asstEx.mode] ? AI_MODE_LABELS[asstEx.mode] : '';
          addNote({
            bookKey: ctxEx.bookKey,
            bookName: ctxEx.bookName,
            chapterN: ctxEx.chapterN,
            chapterLabel: ctxEx.chapterLabel,
            paraIndex: ctxEx.paraIndex,
            quote: ctxEx.text,
            note: excerptText.slice(0, 50000),
            tags: exModeTag ? ['AI 伴读', exModeTag] : ['AI 伴读'],
          });
          aiExcerptBtn.textContent = '已摘录 ✓';
          aiExcerptBtn.classList.add('is-saved');
          clearTimeout(aiExcerptBtn._savedTm);
          aiExcerptBtn._savedTm = setTimeout(function () {
            aiExcerptBtn.textContent = '摘录为笔记';
            aiExcerptBtn.classList.remove('is-saved');
          }, 1800);
          toast('已摘录到我的笔记');
          return;
        }
        if (t.id === 'cpAiClearBtn') {
          var clearBtn = $('cpAiClearBtn');
          if (!clearBtn) return;
          if (!clearBtn.getAttribute('data-armed')) {
            clearBtn.setAttribute('data-armed', '1');
            clearBtn.textContent = '确认清空？';
            clearTimeout(clearBtn._armTm);
            clearBtn._armTm = setTimeout(function () {
              if (!clearBtn) return;
              clearBtn.removeAttribute('data-armed');
              clearBtn.textContent = '清空';
            }, 4000);
            return;
          }
          clearTimeout(clearBtn._armTm);
          clearBtn.removeAttribute('data-armed');
          stopAi();
          var fAi = state.activeFocus;
          if (fAi) {
            var dkAi = anchorKey(fAi.bookKey, fAi.chapterN, fAi.paraIndex);
            state.aiSkipAutoKey = dkAi;
            if (getAiMessages(fAi.bookKey, fAi.chapterN, fAi.paraIndex).length && !deleteAiThreadByKey(dkAi)) {
              toast('未能清空本机伴读对话');
              return;
            }
          }
          renderCompanion();
          toast('已清空本机伴读对话');
          return;
        }
        if (t.id === 'cpAiSaveBtn') {
          var ctxAiSave = getFocusedContext();
          if (!ctxAiSave) return;
          var histSave = getAiMessages(ctxAiSave.bookKey, ctxAiSave.chapterN, ctxAiSave.paraIndex);
          var partsSave = [];
          var lastAnswerSave = '';
          for (var hi = 0; hi < histSave.length; hi++) {
            var hSave = histSave[hi];
            var txtSave = cleanAiText(hSave.content);
            if (!txtSave) continue;
            partsSave.push((hSave.role === 'user' ? '我：' : '伴读：') + txtSave);
            if (hSave.role === 'assistant') lastAnswerSave = txtSave;
          }
          var outAi = $('cpAiOutput');
          var liveMsgsSave = outAi ? outAi.querySelectorAll('.cp-ai-msg.is-assistant .cp-ai-msg-body') : [];
          var liveMsgSave = liveMsgsSave.length ? liveMsgsSave[liveMsgsSave.length - 1] : null;
          var liveTextSave = liveMsgSave ? cleanAiText(liveMsgSave.textContent) : '';
          if (liveTextSave && (!lastAnswerSave || liveTextSave.indexOf(lastAnswerSave) !== 0)) {
            partsSave.push('伴读：' + liveTextSave);
          }
          if (!partsSave.length) {
            toast(state.aiAbort ? 'AI 伴读还在生成中，请稍后再存' : '还没有可归档的伴读对话');
            return;
          }
          var noteTextSave = partsSave.join('\n\n').slice(0, 50000);
          var notesSave = getNotes();
          var aiNoteFound = null;
          for (var ni = 0; ni < notesSave.length; ni++) {
            var oneNote = notesSave[ni];
            if (oneNote.bookKey === ctxAiSave.bookKey
              && oneNote.chapterN === ctxAiSave.chapterN
              && oneNote.paraIndex === ctxAiSave.paraIndex
              && oneNote.tags && oneNote.tags.indexOf('AI 伴读') >= 0
              && oneNote.tags.indexOf('对话归档') >= 0) {
              aiNoteFound = oneNote;
              break;
            }
          }
          if (aiNoteFound) {
            aiNoteFound.note = noteTextSave;
            aiNoteFound.updatedAt = new Date().toISOString();
            saveNotes(notesSave);
            refreshVisibleParagraphs();
          } else {
            addNote({
              bookKey: ctxAiSave.bookKey, bookName: ctxAiSave.bookName,
              chapterN: ctxAiSave.chapterN, chapterLabel: ctxAiSave.chapterLabel,
              paraIndex: ctxAiSave.paraIndex, quote: ctxAiSave.text,
              note: noteTextSave, tags: ['AI 伴读', '对话归档'],
            });
          }
          var saveBtnAi = $('cpAiSaveBtn');
          if (saveBtnAi) {
            saveBtnAi.textContent = '已归档 ✓';
            saveBtnAi.classList.add('is-saved');
            clearTimeout(saveBtnAi._savedTm);
            saveBtnAi._savedTm = setTimeout(function () {
              saveBtnAi.textContent = '归档';
              saveBtnAi.classList.remove('is-saved');
            }, 1800);
          }
          toast('整段对话已归档到我的笔记');
          return;
        }
        if (t.id === 'cpSaveReflectBtn' || t.id === 'cpReflectToCardBtn') {
          var ctx2 = getFocusedContext();
          var val = ($('cpReflectInput') && $('cpReflectInput').value || '').trim();
          if (!ctx2) return;
          var rMap = getReflects();
          var k2 = anchorKey(ctx2.bookKey, ctx2.chapterN, ctx2.paraIndex);
          rMap[k2] = rMap[k2] || {};
          rMap[k2].answer = val;
          rMap[k2].updatedAt = new Date().toISOString();
          saveReflects(rMap);
          if (t.id === 'cpReflectToCardBtn') {
            if (!val) { toast('请先写下一点思考内容'); return; }
            addNote({
              bookKey: ctx2.bookKey, bookName: ctx2.bookName,
              chapterN: ctx2.chapterN, chapterLabel: ctx2.chapterLabel,
              paraIndex: ctx2.paraIndex, quote: ctx2.text,
              note: val, tags: ['思考'],
            });
            toast('已存入我的笔记');
          } else {
            toast('已保存思考');
          }
          return;
        }
        var cmpBtn = t.closest('[data-echo-compare]');
        if (cmpBtn) {
          var idxEcho = Number(cmpBtn.getAttribute('data-echo-compare'));
          var echoList = state.lastEchoItems || [];
          var echoPicked = echoList[idxEcho];
          if (echoPicked) {
            openCompare(echoPicked.bookKey, echoPicked.chapterN, echoPicked.paraIndex, {
              items: echoList,
              currentIndex: idxEcho,
              reason: echoPicked.reason,
            });
          }
          return;
        }
        var jmpBtn = t.closest('[data-echo-jump]');
        if (jmpBtn) {
          var ps2 = jmpBtn.getAttribute('data-echo-jump').split(':');
          jumpToBookParagraph(ps2[0], Number(ps2[1]), Number(ps2[2]));
          return;
        }
        var addTagBtn = t.closest('[data-add-tag]');
        if (addTagBtn) {
          var inp = $('cpTagsInput');
          var tg = addTagBtn.getAttribute('data-add-tag');
          if (inp) {
            var curTags = inp.value.trim() ? inp.value.trim().split(/[\s,，]+/) : [];
            if (curTags.indexOf(tg) < 0) curTags.push(tg);
            inp.value = curTags.join(' ');
          }
          return;
        }
        if (t.id === 'cpTriggerPickBtn') {
          var ctx3 = getFocusedContext();
          if (ctx3) {
            var pEl = document.querySelector('.reading-paragraph[data-book="' + ctx3.bookKey + '"][data-ch="' + ctx3.chapterN + '"][data-para-idx="' + ctx3.paraIndex + '"]');
            if (pEl) {
              setCompanionOpen(false);
              enterSentencePickMode(pEl, ctx3.bookKey, ctx3.chapterN, ctx3.paraIndex);
            }
          }
          return;
        }
        if (t.id === 'cpSaveCardBtn') {
          var ctx4 = getFocusedContext();
          var noteVal = ($('cpNoteInput') && $('cpNoteInput').value || '').trim();
          if (!ctx4 || !noteVal) { toast('请先写下一点笔记内容'); return; }
          var rawTags = ($('cpTagsInput') && $('cpTagsInput').value || '').trim();
          var tags = rawTags ? rawTags.replace(/#/g, '').split(/[\s,，]+/).filter(Boolean) : [];
          addNote({
            bookKey: ctx4.bookKey, bookName: ctx4.bookName,
            chapterN: ctx4.chapterN, chapterLabel: ctx4.chapterLabel,
            paraIndex: ctx4.paraIndex, quote: state.draftQuote || ctx4.text,
            note: noteVal, tags: tags,
          });
          state.draftQuote = '';
          toast('已保存到我的笔记');
          renderCompanion({ resetFields: true });
          return;
        }
        if (t.id === 'cpOpenAllCardsBtn') { location.href = '/account?tab=notes'; return; }
        var delBtn = t.closest('[data-del-card]');
        if (delBtn) {
          var id = delBtn.getAttribute('data-del-card');
          saveNotes(getNotes().filter(function (x) { return x.id !== id; }));
          refreshVisibleParagraphs();
          renderCompanion();
          toast('已删除笔记');
        }
      });

      cpPanel.addEventListener('input', function (e) {
        if (e.target.id === 'cpEchoSearch') {
          state.echoQuery = e.target.value;
          clearTimeout(state._echoTm);
          state._echoTm = setTimeout(function () {
            var pos = e.target.selectionStart;
            renderCompanion();
            var inp = $('cpEchoSearch');
            if (inp) {
              try { inp.focus({ preventScroll: true }); } catch (err) { inp.focus(); }
              try { inp.setSelectionRange(pos, pos); } catch (err) {}
            }
          }, 180);
        }
      });

      cpPanel.addEventListener('keydown', function (e) {
        if (e.target && e.target.id === 'cpAiInput' && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          var genBtn = $('cpAiGenerateBtn');
          if (genBtn && !genBtn.disabled) genBtn.click();
        }
      });
    }

    // 同屏对照事件
    var cmpPane = $('comparePane');
    if (cmpPane) {
      cmpPane.addEventListener('click', function (e) {
        var t = e.target;
        if (t.id === 'cmpCloseBtn') closeCompare();
        else if (t.id === 'cmpPrevMatch' && state.compareTarget && state.compareTarget.items && state.compareTarget.items.length > 1) {
          var len1 = state.compareTarget.items.length;
          var prevIdx = (state.compareTarget.currentIndex - 1 + len1) % len1;
          var prevItem = state.compareTarget.items[prevIdx];
          state.compareTarget.currentIndex = prevIdx;
          state.compareTarget.bookKey = prevItem.bookKey;
          state.compareTarget.bookName = prevItem.bookName || bookTitleByKey(prevItem.bookKey);
          state.compareTarget.chapterN = prevItem.chapterN || 1;
          state.compareTarget.chapterLabel = prevItem.chapterLabel || '';
          state.compareTarget.paraIndex = prevItem.paraIndex != null ? prevItem.paraIndex : null;
          state.compareTarget.reason = prevItem.reason || state.compareTarget.reason;
          renderComparePane();
        } else if (t.id === 'cmpNextMatch' && state.compareTarget && state.compareTarget.items && state.compareTarget.items.length > 1) {
          var len2 = state.compareTarget.items.length;
          var nextIdx = (state.compareTarget.currentIndex + 1) % len2;
          var nextItem = state.compareTarget.items[nextIdx];
          state.compareTarget.currentIndex = nextIdx;
          state.compareTarget.bookKey = nextItem.bookKey;
          state.compareTarget.bookName = nextItem.bookName || bookTitleByKey(nextItem.bookKey);
          state.compareTarget.chapterN = nextItem.chapterN || 1;
          state.compareTarget.chapterLabel = nextItem.chapterLabel || '';
          state.compareTarget.paraIndex = nextItem.paraIndex != null ? nextItem.paraIndex : null;
          state.compareTarget.reason = nextItem.reason || state.compareTarget.reason;
          renderComparePane();
        } else if (t.id === 'cmpCollapseBtn' && state.compareTarget) {
          state.compareTarget.collapsed = !state.compareTarget.collapsed;
          renderComparePane();
        } else if (t.id === 'cmpSwapBtn' && state.compareTarget) {
          var reader = window.GuoxueReader;
          if (!reader) return;
          var curBook = reader.getBookKey();
          var curBookData = reader.getData();
          var curCh = reader.getCurrentChapter() || 1;
          var curChObj = curBookData && curBookData.chapters ? curBookData.chapters[curCh - 1] : null;
          var curPara = state.activeFocus && state.activeFocus.bookKey === curBook && state.activeFocus.chapterN === curCh
            ? state.activeFocus.paraIndex
            : 0;
          var tgtBook = state.compareTarget.bookKey;
          var tgtCh = state.compareTarget.chapterN || 1;
          var tgtPara = state.compareTarget.paraIndex;
          if (tgtBook === curBook) {
            state.compareTarget.chapterN = curCh;
            state.compareTarget.chapterLabel = (curChObj && (curChObj.label || curChObj.title)) || '';
            state.compareTarget.paraIndex = curPara;
            if (state.compareTarget.items && state.compareTarget.items[state.compareTarget.currentIndex]) {
              state.compareTarget.items[state.compareTarget.currentIndex] = {
                bookKey: curBook,
                bookName: (curBookData && curBookData.meta && curBookData.meta.book) || curBook,
                chapterN: curCh,
                chapterLabel: state.compareTarget.chapterLabel,
                paraIndex: curPara,
                reason: state.compareTarget.reason,
              };
            }
            reader.showChapter(tgtCh, { flash: true });
            if (tgtPara != null) {
              setTimeout(function () {
                focusParagraph(curBook, tgtCh, tgtPara, { scroll: true, open: false });
              }, 60);
            }
            renderComparePane();
            toast('已互换主读与对照章节');
          } else {
            try {
              sessionStorage.setItem(LS_COMPARE_SWAP, JSON.stringify({
                compareBookKey: curBook,
                compareBookName: (curBookData && curBookData.meta && curBookData.meta.book) || curBook,
                compareChapterN: curCh,
                compareChapterLabel: (curChObj && (curChObj.label || curChObj.title)) || '',
                compareParaIndex: curPara,
                reason: state.compareTarget.reason,
                prevSidebarCollapsed: state.panelPrevSidebarCollapsed,
              }));
            } catch (err) {}
            window.location.href = '/' + tgtBook + '/#ch-' + tgtCh;
          }
        } else if (t.id === 'cmpTrBtn' && state.compareTarget) {
          state.compareTarget.showTr = !state.compareTarget.showTr;
          renderComparePane();
        } else if (t.id === 'cmpSavePairBtn' && state.compareTarget) {
          var ctx = getFocusedContext();
          var targetData = state.bookCache[state.compareTarget.bookKey];
          if (!ctx || !targetData) return;
          var targetCh = targetData.chapters[(state.compareTarget.chapterN || 1) - 1];
          var targetPara = targetCh && targetCh.paras[state.compareTarget.paraIndex || 0];
          var targetClean = stripHtmlStr(targetPara || '');
          addNote({
            bookKey: ctx.bookKey, bookName: ctx.bookName,
            chapterN: ctx.chapterN, chapterLabel: ctx.chapterLabel,
            paraIndex: ctx.paraIndex, quote: ctx.text,
            note: '【同屏对照】《' + targetData.meta.book + '·' + (targetCh ? targetCh.label : '') + '》：「' + targetClean.slice(0, 120) + '」',
            tags: ['同屏对照', targetData.meta.book],
            compareRef: {
              bookKey: state.compareTarget.bookKey,
              bookName: targetData.meta.book,
              chapterN: state.compareTarget.chapterN,
              chapterLabel: targetCh ? targetCh.label : '',
            },
          });
          toast('已存为对照笔记');
        }
      });
    }

    // 桌面划词浮窗监听
    var selPop = $('selPopover');
    var pendingSel = null;
    function checkSelection() {
      var sel = window.getSelection();
      if (!sel || sel.isCollapsed) { if (selPop) selPop.classList.remove('open'); return; }
      var text = String(sel).replace(/\s+/g, ' ').trim();
      if (text.length < 2 || text.length > 260) { if (selPop) selPop.classList.remove('open'); return; }
      var anchor = sel.anchorNode && sel.anchorNode.parentElement ? sel.anchorNode.parentElement.closest('.reading-paragraph') : null;
      var focus = sel.focusNode && sel.focusNode.parentElement ? sel.focusNode.parentElement.closest('.reading-paragraph') : null;
      if (!anchor || anchor !== focus || !sel.anchorNode.parentElement.closest('.para-src')) {
        if (selPop) selPop.classList.remove('open');
        return;
      }
      var rect = sel.getRangeAt(0).getBoundingClientRect();
      pendingSel = {
        bookKey: anchor.getAttribute('data-book'),
        chapterN: Number(anchor.getAttribute('data-ch')),
        paraIndex: Number(anchor.getAttribute('data-para-idx')),
        quote: text,
      };
      selPop.style.left = Math.max(12, Math.min(window.innerWidth - 280, rect.left + rect.width / 2 - 130)) + 'px';
      selPop.style.top = Math.max(12, rect.top - 44) + 'px';
      selPop.classList.add('open');
    }
    document.addEventListener('mouseup', function () { setTimeout(checkSelection, 20); });
    document.addEventListener('mousedown', function (e) {
      if (selPop && !selPop.contains(e.target)) selPop.classList.remove('open');
    });
    if (selPop) {
      selPop.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-sel-act]');
        if (!btn || !pendingSel) return;
        var act = btn.getAttribute('data-sel-act');
        selPop.classList.remove('open');
        if (act === 'note') {
          openNoteWithQuote(pendingSel.bookKey, pendingSel.chapterN, pendingSel.paraIndex, pendingSel.quote);
        } else if (act === 'ai') {
          focusParagraph(pendingSel.bookKey, pendingSel.chapterN, pendingSel.paraIndex, { tab: 'ai', open: true });
        } else if (act === 'echo') {
          state.echoQuery = '';
          focusParagraph(pendingSel.bookKey, pendingSel.chapterN, pendingSel.paraIndex, { tab: 'echo', open: true });
        } else if (act === 'probe') {
          focusParagraph(pendingSel.bookKey, pendingSel.chapterN, pendingSel.paraIndex, { tab: 'probe', open: true });
        }
      });
    }

    // 主文档委托：导读折叠、轻点段落浮现、高亮点击、点句摘录、工具按钮
    document.body.addEventListener('click', function (e) {
      var t = e.target;

      if (t.id === 'tpCompanionBtn') {
        if (window.GuoxueReader) window.GuoxueReader.openTools(false);
        setCompanionOpen(!state.companionOpen);
        if (state.companionOpen) renderCompanion();
        return;
      }
      if (t.id === 'sbCardBox' || t.id === 'tpCardBoxBtn') {
        if (window.GuoxueReader) {
          window.GuoxueReader.openTools(false);
          window.GuoxueReader.openToc(false);
        }
        location.href = '/account?tab=notes';
        return;
      }
      if (t.id === 'tpAiHistoryBtn') {
        if (window.GuoxueReader) {
          window.GuoxueReader.openTools(false);
          window.GuoxueReader.openToc(false);
        }
        location.href = '/account?tab=ai';
        return;
      }
      if (t.id === 'tpConceptBtn') {
        if (window.GuoxueReader) {
          window.GuoxueReader.openTools(false);
          window.GuoxueReader.openToc(false);
        }
        location.href = '/topics';
        return;
      }

      var mapToggle = t.closest('.ch-map-toggle');
      if (mapToggle) {
        var box = mapToggle.closest('.ch-map');
        var isCol = box.classList.toggle('is-collapsed');
        var cnt = box.querySelectorAll('.ch-map-node').length;
        mapToggle.textContent = isCol ? '展开结构 (' + cnt + ')' : '收起结构';
        mapToggle.setAttribute('aria-expanded', isCol ? 'false' : 'true');
        return;
      }

      var mapNode = t.closest('.ch-map-node');
      if (mapNode) {
        var chArt = mapNode.closest('article.chapter');
        var chN = chArt ? Number(chArt.getAttribute('data-chapter')) : 1;
        var pIdx = Number(mapNode.getAttribute('data-map-para'));
        focusParagraph(window.GuoxueReader.getBookKey(), chN, pIdx, { scroll: true, tab: 'probe', open: !isMobile() });
        var bx = mapNode.closest('.ch-map');
        if (bx) {
          bx.classList.add('is-collapsed');
          var tgBtn = bx.querySelector('.ch-map-toggle');
          if (tgBtn) {
            tgBtn.textContent = '展开结构 (' + bx.querySelectorAll('.ch-map-node').length + ')';
            tgBtn.setAttribute('aria-expanded', 'false');
          }
        }
        return;
      }

      if (t.closest('[data-cancel-pick]')) {
        exitSentencePickMode();
        return;
      }

      var seg = t.closest('.sent-seg');
      if (seg && state.sentencePickKey) {
        var quoteTxt = stripRubyFromElement(seg);
        var parts = state.sentencePickKey.split(':');
        exitSentencePickMode();
        openNoteWithQuote(parts[0], Number(parts[1]), Number(parts[2]), quoteTxt);
        return;
      }

      var hl = t.closest('mark.gx-hl');
      if (hl) {
        var pEl = hl.closest('.reading-paragraph');
        if (pEl) {
          focusParagraph(pEl.getAttribute('data-book'), Number(pEl.getAttribute('data-ch')), Number(pEl.getAttribute('data-para-idx')), { tab: 'note', open: true });
        }
        return;
      }

      var actBtn = t.closest('.para-act-btn');
      if (actBtn) {
        var pWrap = actBtn.closest('.reading-paragraph');
        if (!pWrap) return;
        var bk = pWrap.getAttribute('data-book');
        var chNum = Number(pWrap.getAttribute('data-ch'));
        var pNum = Number(pWrap.getAttribute('data-para-idx'));
        var act = actBtn.getAttribute('data-act');

        if (act === 'ai') {
          focusParagraph(bk, chNum, pNum, { tab: 'ai', open: true });
        } else if (act === 'probe') {
          focusParagraph(bk, chNum, pNum, { tab: 'probe', open: true });
        } else if (act === 'echo') {
          state.echoQuery = '';
          focusParagraph(bk, chNum, pNum, { tab: 'echo', open: true });
        } else if (act === 'pick') {
          if (isMobile()) {
            enterSentencePickMode(pWrap, bk, chNum, pNum);
          } else {
            openNoteWithQuote(bk, chNum, pNum, stripRubyFromElement(pWrap.querySelector('.para-src')));
          }
        } else if (act === 'bookmark') {
          if (window.GuoxueBookmark) {
            var bmData = (window.GuoxueReader && window.GuoxueReader.getData) ? window.GuoxueReader.getData() : null;
            var bmCh = bmData && bmData.chapters ? bmData.chapters[chNum - 1] : null;
            var bmNote = (bmCh && bmCh.reading && bmCh.reading.paragraphs && bmCh.reading.paragraphs[pNum] && bmCh.reading.paragraphs[pNum].insight)
              ? String(bmCh.reading.paragraphs[pNum].insight).replace(/<[^>]+>/g, '').trim()
              : '';
            window.GuoxueBookmark.open({
              quote: stripRubyFromElement(pWrap.querySelector('.para-src')),
              bookName: (bmData && bmData.meta && bmData.meta.book) || bk,
              chapterLabel: (bmCh && (bmCh.label || bmCh.title)) || ('第' + chNum + '章'),
              seal: (bmCh && bmCh.seal) || (bmData && bmData.meta && bmData.meta.favchar) || '',
              note: bmNote,
              url: location.origin + '/' + bk + '/#ch-' + chNum + '-p-' + pNum
            });
          }
        } else if (act === 'blur') {
          clearParagraphFocus();
        }
        return;
      }

      // 轻点正文段落：仅当没有划词选区且不是通假注音点击时，才浮现单段操作条
      var srcHit = t.closest('.para-src');
      if (srcHit && !t.closest('ruby.tj')) {
        var selObj = window.getSelection();
        if (selObj && !selObj.isCollapsed && String(selObj).trim().length >= 2) return;
        var pHit = srcHit.closest('.reading-paragraph');
        if (pHit) {
          var alreadyFocused = pHit.classList.contains('is-focused');
          if (alreadyFocused && !state.companionOpen) {
            clearParagraphFocus();
          } else {
            focusParagraph(
              pHit.getAttribute('data-book'),
              Number(pHit.getAttribute('data-ch')),
              Number(pHit.getAttribute('data-para-idx')),
              { open: false }
            );
          }
        }
        return;
      }

      // 轻点非段落空白区域：顺手收起段落浮现条
      if (!t.closest('.reading-paragraph, .para-inline-bar, .sel-popover, .companion-panel, .compare-pane, .deep-modal, .tools-panel, .sidebar, .topbar, .ch-map, a, button, input, textarea, select, label, summary')) {
        var selBlank = window.getSelection();
        if (!selBlank || selBlank.isCollapsed) {
          clearParagraphFocus();
        }
      }
    });

    // 监听手动折叠目录状态
    document.addEventListener('guoxue:sidebarmanual', function () {
      if (state.companionOpen || state.compareTarget) state.sidebarTouchedInAutoPanel = true;
    });

    // 全局 Esc 分层收起（若当前焦点在输入框则先忽略，或仅当在弹窗/抽屉内关闭）
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (state.sentencePickKey) {
        exitSentencePickMode();
        e.preventDefault();
        return;
      }
      var mask = $('deepModalMask');
      if (mask && mask.classList.contains('open')) {
        var dmMore = $('dmMoreMenu');
        if (dmMore && dmMore.open) {
          closeDmMoreMenu();
          e.preventDefault();
          return;
        }
        closeGlobalModal();
        e.preventDefault();
        return;
      }
      var tp = $('toolsPanel');
      if (tp && tp.classList.contains('open') && window.GuoxueReader) {
        window.GuoxueReader.openTools(false);
        e.preventDefault();
        return;
      }
      if (document.body.classList.contains('toc-open') && window.GuoxueReader) {
        window.GuoxueReader.openToc(false);
        e.preventDefault();
        return;
      }
      if (state.companionOpen) {
        setCompanionOpen(false);
        e.preventDefault();
        return;
      }
      if (state.compareTarget) {
        closeCompare();
        e.preventDefault();
        return;
      }
      if (document.querySelector('.reading-paragraph.is-focused')) {
        clearParagraphFocus();
        e.preventDefault();
        return;
      }
      if (window.GuoxueReader && window.GuoxueReader.isFocusMode && window.GuoxueReader.isFocusMode()) {
        window.GuoxueReader.toggleFocus();
        e.preventDefault();
      }
    });
  }

  // ----------------------------------------- 首页初始化（统一顶栏由静态页面直出） ---
  function mountHomeFeatures() {
    // 兼容：若首页无统一三栏顶栏，仍保留旧入口兜底
    var oldNavLinks = document.querySelector('.nav .nav-links');
    if (oldNavLinks && !$('homeCardBoxBtn')) {
      var cardBtn = document.createElement('button');
      cardBtn.className = 'nav-link';
      cardBtn.id = 'homeCardBoxBtn';
      cardBtn.type = 'button';
      cardBtn.innerHTML = '我的笔记<span data-card-count></span>';
      cardBtn.addEventListener('click', function () { location.href = '/account?tab=notes'; });
      oldNavLinks.appendChild(cardBtn);
    }
    try { document.dispatchEvent(new CustomEvent('guoxue:home-nav-ready')); } catch (e) {}
    updateNoteCountBadges();
    fetchCrossIndex();
    try {
      var sp = new URLSearchParams(location.search);
      var openParam = sp.get('open');
      if (openParam === 'notes') location.replace('/account?tab=notes');
      else if (openParam === 'ai-history') location.replace('/account?tab=ai');
      else if (openParam === 'themes') location.replace('/topics');
    } catch (e) {}
  }

  // ----------------------------------------- 初始化生命周期 -------------
  // 云端同步应用后：刷新段落工具条状态、笔记计数；弹窗或伴读打开时重渲染
  document.addEventListener('guoxue:sync-applied', function () {
    updateNoteCountBadges();
    refreshVisibleParagraphs();
    if (state.companionOpen && state.activeTab === 'ai' && !state.aiAbort) {
      try { renderCompanion(); } catch (e) {}
    }
    var maskEl = $('deepModalMask');
    if (maskEl && maskEl.classList.contains('open')) {
      if (state.refreshNotesList) {
        try { state.refreshNotesList(); } catch (e) {}
      }
      if (state.refreshAiHistoryList) {
        try { state.refreshAiHistoryList(); } catch (e) {}
      }
    }
  });

  document.addEventListener('guoxue:readerready', function () {
    ensureReaderShell();
    updateNoteCountBadges();
    refreshVisibleParagraphs();
    fetchCrossIndex().then(function () {
      refreshVisibleParagraphs();
      if (state.companionOpen) renderCompanion();
    });

    try {
      var rawJump = sessionStorage.getItem(LS_JUMP);
      if (rawJump) {
        var jmp = JSON.parse(rawJump);
        sessionStorage.removeItem(LS_JUMP);
        if (jmp && jmp.bookKey === window.GuoxueReader.getBookKey()) {
          setTimeout(function () {
            if (!document.getElementById('ch-' + jmp.chapterN) && window.GuoxueReader.showChapter) {
              window.GuoxueReader.showChapter(jmp.chapterN, { flash: true });
            }
            var jOpts = { scroll: true, open: jmp.tab ? true : !isMobile() };
            if (jmp.tab) jOpts.tab = jmp.tab;
            focusParagraph(jmp.bookKey, jmp.chapterN, jmp.paraIndex || 0, jOpts);
          }, 150);
        }
      }
      var rawSwap = sessionStorage.getItem(LS_COMPARE_SWAP);
      if (rawSwap) {
        var swap = JSON.parse(rawSwap);
        sessionStorage.removeItem(LS_COMPARE_SWAP);
        if (swap && swap.compareBookKey) {
          setTimeout(function () {
            openCompare(swap.compareBookKey, swap.compareChapterN || 1, swap.compareParaIndex != null ? swap.compareParaIndex : null, {
              bookName: swap.compareBookName,
              chapterLabel: swap.compareChapterLabel,
              reason: swap.reason || '互换前主读',
              prevSidebarCollapsed: typeof swap.prevSidebarCollapsed === 'boolean' ? swap.prevSidebarCollapsed : false,
            });
          }, 80);
        }
      }
    } catch (e) {}
  });

  document.addEventListener('guoxue:chapterrendered', function (e) {
    var d = e.detail;
    if (!d) return;
    renderChapterMap(d.book, d.chapterData, d.element);
    decorateParagraphs(d.book, d.chapterData, d.element);
  });

  document.addEventListener('guoxue:viewchange', function (e) {
    var d = e.detail;
    if (!d) return;
    exitSentencePickMode();
    if (d.view === 'ch' && d.chapter) {
      if (!state.activeFocus || state.activeFocus.chapterN !== d.chapter) {
        stopAi();
        // 切章时清掉上一章遗留的段落选中态与结构卡片高亮，避免跨章残留
        clearParagraphFocus();
        var leftoverMap = document.querySelectorAll('.ch-map-node.active');
        for (var mi = 0; mi < leftoverMap.length; mi++) leftoverMap[mi].classList.remove('active');
        state.activeFocus = {
          bookKey: d.book,
          bookName: window.GuoxueReader.getData().meta.book,
          chapterN: d.chapter,
          chapterLabel: (d.chapterData && (d.chapterData.label || d.chapterData.title)) || ('第' + d.chapter + '章'),
          paraIndex: 0,
        };
      }
      // 宽屏双栏沉浸阅读：进入章节时默认展开右侧宣纸边批栏（除非用户显式收起）
      if (!isMobile() && window.innerWidth >= 1200 && !state.companionOpen && !state.compareTarget) {
        var cpPref = null;
        try { cpPref = localStorage.getItem('guoxue_cp_pref'); } catch (err) {}
        if (cpPref !== 'closed') setCompanionOpen(true);
      }
      if (state.companionOpen) renderCompanion();
    } else {
      // 离开章节（封面 / 研读）时同样不保留正文段落选中态
      clearParagraphFocus();
      if (d.view === 'cover' && state.companionOpen && !isMobile()) {
        // 封面保持开阔仪式感，不覆盖右侧边批
        setCompanionOpen(false);
      }
    }
  });

  function init() {
    if (!document.body.getAttribute('data-book')) {
      mountHomeFeatures();
    } else if (window.GuoxueReader) {
      document.dispatchEvent(new CustomEvent('guoxue:readerready'));
    }
  }

  window.GuoxueDeepReading = {
    openMyNotes: openMyNotes,
    openAiHistoryModal: openAiHistoryModal,
    openThemeIndex: openThemeIndex,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

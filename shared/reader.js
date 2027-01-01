/* 国学经典共读 · 统一阅读器（数据驱动版）
 * 每本书一个 <book>/index.html 壳 + <book>/data.json 数据 + study.html 研读页。
 * 由 /shared/reader.css 提供全部样式。
 */
(function () {
  'use strict';

  var BOOK = document.body.getAttribute('data-book') || location.pathname.split('/')[1] || 'guoxue';
  var DATA_URL = '/' + BOOK + '/data.json';
  var MANIFEST_URL = '/' + BOOK + '/manifest.json';
  var BOOKS_URL = '/books.json';
  var STUDY_URL = '/' + BOOK + '/study.html';

  var data = null, books = [];
  var isSharded = false;
  var fullDataLoaded = false;
  var fullDataPromise = null;
  var chapterPromises = {};
  var glossActiveTerm = null;
  var POS_KEY = 'guoxue_pos_v1';
  var CN = ['一','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四',
    '十五','十六','十七','十八','十九','二十','二十一','二十二','二十三','二十四','二十五',
    '二十六','二十七','二十八','二十九','三十','三十一','三十二','三十三','三十四','三十五',
    '三十六','三十七','三十八','三十九','四十','四十一','四十二','四十三','四十四','四十五',
    '四十六','四十七','四十八','四十九','五十','五十一','五十二','五十三','五十四','五十五',
    '五十六','五十七','五十八','五十九','六十','六十一','六十二','六十三','六十四','六十五',
    '六十六','六十七','六十八','六十九','七十'];

  // ------------------------------------------------------------ utils ----
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function currentBook() {
    var m = data && data.meta ? data.meta : {};
    return { key: BOOK, book: m.book, subtitle: m.subtitle, favchar: m.favchar, theme: m.theme };
  }
  function coverMarkup(book, opts) {
    return window.BookCover && window.BookCover.html ? window.BookCover.html(book, opts) : '';
  }
  function stripTags(html) {
    return html.replace(/<rt>[\s\S]*?<\/rt>/g, '')
      .replace(/<[^>]+>/g, '').replace(/\s+/g, '');
  }
  function lsGet(k) {
    try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; }
  }
  function lsSet(k, v) {
    try { window.localStorage.setItem(k, v); } catch (e) { return false; }
    if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty(k);
    return true;
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseDate(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parseDate(s); d.setDate(d.getDate() + n); return d; }
  function mdStr(d) { return (d.getMonth() + 1) + '月' + d.getDate() + '日'; }

  var toastTimer = null;
  function toast(msg, ms) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2200);
  }

  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg || '已复制'); } catch (e) { toast('复制失败'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || '已复制'); }, fallback);
    } else fallback();
  }

  // ------------------------------------------------------------- state ---
  var V = {};              // book vars (LS_KEY etc.)
  var TOTAL = 0;
  var currentChapter = 1;  // 当前章（分页视图 / 记录用）
  var rendered = {};       // n -> true（章 DOM 已渲染）
  var searchIndex = [];
  var preserveImmersiveNav = false; // 通过沉浸底部链接跳转时保持底栏收起

  function lsKey(name) { return (V[name] || BOOK + '_' + name); }
  var LS_LAST, LS_SHENG, LS_READ, LS_DWELL, LS_PY, LS_THEME, LS_PAGED, LS_PAL, LS_FOCUS, LS_SB, LS_GLOSS;

  function initKeys() {
    LS_LAST = lsKey('LAST_KEY') || (BOOK + '_last_v1');
    LS_SHENG = lsKey('SHENG_KEY') || (BOOK + '_sheng_v1');
    LS_READ = BOOK + '_read_v1';
    LS_DWELL = BOOK + '_dwell_v1';
    LS_PY = BOOK + '_py';
    LS_GLOSS = BOOK + '_gloss';
    LS_PAGED = BOOK + '_paged';
    LS_FOCUS = BOOK + '_focus';
    LS_THEME = 'guoxue_theme';
    LS_PAL = 'guoxue_pal';
    LS_SB = 'guoxue_sb_collapsed';
  }

  function anshenIndex() {
    if (!data || !data.anshen || !data.anshen.length) return 0;
    var now = new Date();
    var dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
    return ((dayOfYear % data.anshen.length) + data.anshen.length) % data.anshen.length;
  }

  function readSet() {
    try { return JSON.parse(lsGet(LS_READ) || '{}'); } catch (e) { return {}; }
  }
  function countRead(r) {
    r = r || readSet();
    var c = 0;
    for (var i = 1; i <= TOTAL; i++) {
      if (r[i]) c++;
    }
    return c;
  }
  function emitReadChanged() {
    try {
      document.dispatchEvent(new CustomEvent('guoxue:reading-stats-changed', {
        detail: { book: BOOK, readCount: countRead() }
      }));
    } catch (e) {}
  }
  function markRead(n, opts) {
    opts = opts || {};
    var r = readSet();
    var changed = false;
    if (!r[n]) {
      r[n] = 1;
      lsSet(LS_READ, JSON.stringify(r));
      changed = true;
    }
    syncTocMarks();
    syncReadButtons(n);
    refreshCoverProgressOnly();
    if (changed) {
      emitReadChanged();
      if (opts.toast) toast(opts.toast, 2200);
    }
  }
  function toggleRead(n) {
    var r = readSet();
    if (r[n]) {
      delete r[n];
      lsSet(LS_READ, JSON.stringify(r));
      toast('已取消本章已读标记', 1800);
    } else {
      r[n] = 1;
      lsSet(LS_READ, JSON.stringify(r));
      toast('已标为已读', 1800);
    }
    syncTocMarks();
    syncReadButtons(n);
    refreshCoverProgressOnly();
    emitReadChanged();
  }
  function isChapterRead(n) {
    return !!readSet()[n];
  }
  function syncReadButtons(n) {
    var targetN = n || currentChapter;
    var r = readSet();
    var btns = document.querySelectorAll('.read-toggle-btn[data-n]');
    for (var i = 0; i < btns.length; i++) {
      var bn = parseInt(btns[i].getAttribute('data-n'), 10);
      var on = !!r[bn];
      btns[i].classList.toggle('is-read', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      btns[i].textContent = on ? '已读 ✓' : '标为已读';
    }
    var pagerBtn = $('pagerReadBtn');
    if (pagerBtn) {
      var pon = !!r[targetN];
      pagerBtn.classList.toggle('is-read', pon);
      pagerBtn.setAttribute('aria-pressed', pon ? 'true' : 'false');
      pagerBtn.textContent = pon ? '本章已读 ✓' : '标为已读';
      pagerBtn.setAttribute('data-n', String(targetN));
    }
    var psBtn = $('psToggleRead');
    if (psBtn) {
      var pson = !!r[currentChapter];
      psBtn.classList.toggle('is-read', pson);
      psBtn.textContent = pson ? '已读 ✓' : '标为已读';
    }
  }

  // -------- 轻量真实阅读进度：动态时长（60s–300s）+ 滚动 >= 75% --------
  var dwellMapCache = null;
  var dwellState = { chapter: 0, maxScroll: 0, lastActivity: Date.now(), timer: null, saveTick: 0 };

  function loadDwellMap() {
    if (dwellMapCache) return dwellMapCache;
    try { dwellMapCache = JSON.parse(lsGet(LS_DWELL) || '{}') || {}; } catch (e) { dwellMapCache = {}; }
    return dwellMapCache;
  }
  function saveDwellMap() {
    if (!dwellMapCache) return;
    lsSet(LS_DWELL, JSON.stringify(dwellMapCache));
  }
  function chapterMinDwellSec(c) {
    if (!c) return 60;
    var cc = typeof c.charCount === 'number' && c.charCount > 0 ? c.charCount : chapterCharCount(c);
    var est = Math.round((cc / 180) * 60);
    return Math.min(300, Math.max(60, est));
  }
  function computeChapterScrollRatio(n) {
    var art = $('ch-' + n);
    if (!art) return 0;
    if (bodyClass('paged')) {
      var rect = art.getBoundingClientRect();
      var totalH = Math.max(art.scrollHeight, rect.height);
      var vh = window.innerHeight || document.documentElement.clientHeight || 720;
      if (totalH <= vh + 48) return 1;
      var seen = Math.min(totalH, Math.max(0, vh - rect.top));
      return Math.max(0, Math.min(1, seen / totalH));
    }
    var r2 = art.getBoundingClientRect();
    var h2 = Math.max(art.scrollHeight, r2.height);
    var vh2 = window.innerHeight || document.documentElement.clientHeight || 720;
    if (h2 <= vh2 + 48) return 1;
    var seen2 = Math.min(h2, Math.max(0, vh2 - r2.top));
    return Math.max(0, Math.min(1, seen2 / h2));
  }
  function markUserActive() {
    dwellState.lastActivity = Date.now();
  }
  function updateDwellScrollHint() {
    var hint = $('pagerReadHint');
    if (!hint) return;
    var n = currentChapter;
    if (isChapterRead(n)) {
      hint.textContent = '已记入阅读进度，也可点击取消';
      return;
    }
    var c = data && data.chapters ? data.chapters[n - 1] : null;
    if (!c || c._stub) { hint.textContent = ''; return; }
    var req = chapterMinDwellSec(c);
    var dm = loadDwellMap();
    var sec = dm[n] || 0;
    var left = Math.max(0, req - sec);
    if (left > 0) {
      var mins = Math.ceil(left / 60);
      hint.textContent = left >= 60 ? ('静读约 ' + mins + ' 分钟并读过正文大半自动记已读') : ('再静读 ' + left + ' 秒并滚过正文自动记已读');
    } else if (dwellState.maxScroll < 0.75) {
      hint.textContent = '滚过正文大半即自动记为已读';
    } else {
      hint.textContent = '';
    }
  }
  function maybeAutoMarkRead(n) {
    if (!n || isChapterRead(n)) return;
    var c = data && data.chapters ? data.chapters[n - 1] : null;
    if (!c || c._stub) return;
    var req = chapterMinDwellSec(c);
    var dm = loadDwellMap();
    var sec = dm[n] || 0;
    var ratio = Math.max(dwellState.maxScroll, computeChapterScrollRatio(n));
    dwellState.maxScroll = ratio;
    if (sec >= req && ratio >= 0.75) {
      markRead(n, { toast: '本章已记为已读' });
    }
  }
  function startDwellTracker() {
    if (dwellState.timer) clearInterval(dwellState.timer);
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, markUserActive, { passive: true });
    });
    dwellState.timer = setInterval(function () {
      if (currentView() !== 'ch') return;
      if (document.hidden) return;
      if (Date.now() - dwellState.lastActivity > 90000) return;
      var n = currentChapter;
      if (dwellState.chapter !== n) {
        dwellState.chapter = n;
        dwellState.maxScroll = computeChapterScrollRatio(n);
      } else {
        dwellState.maxScroll = Math.max(dwellState.maxScroll, computeChapterScrollRatio(n));
      }
      if (!isChapterRead(n)) {
        var dm = loadDwellMap();
        dm[n] = (dm[n] || 0) + 1;
        dwellState.saveTick++;
        if (dwellState.saveTick >= 5) {
          dwellState.saveTick = 0;
          saveDwellMap();
        }
        maybeAutoMarkRead(n);
      }
      updateDwellScrollHint();
    }, 1000);
    window.addEventListener('beforeunload', saveDwellMap);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveDwellMap();
    });
  }

  // ------------------------------------------------------ html builders --
  function shellHtml() {
    var m = data.meta;
    return ''
      + '<div class="layout">'
      + '<div id="tocBackdrop"></div>'
      + '<aside class="sidebar">'
      + '  <div class="sidebar-head">'
      + '    <div class="sb-head-row">'
      + '      <div class="sb-book">'
      + '        <a class="sb-cover" href="#cover" title="回到本书封面">' + coverMarkup(currentBook(), { size: 'mini' }) + '</a>'
      + '        <div class="sb-text">'
      + '          <a class="sb-title" href="#cover" title="回到本书封面">' + esc(m.book) + '</a>'
      + '          <div class="sb-meta">共' + esc(cnNum(TOTAL)) + '章 · 随缘展卷</div>'
      + '        </div>'
      + '      </div>'
      + '      <button class="sb-icon-btn sb-collapse-btn" id="sbCollapseBtn" type="button" title="收起目录" aria-label="收起目录">'
      + '        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9.5" y1="4" x2="9.5" y2="20"/><path d="M15.5 9.5L13 12l2.5 2.5"/></svg>'
      + '      </button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="sb-quick-nav" aria-label="快捷入口">'
      + '    <a href="/" class="sb-qn-btn">首页</a>'
      + '    <a href="#cover" class="sb-qn-btn">封面</a>'
      + '    <a href="#study" class="sb-qn-btn">研读</a>'
      + '    <button type="button" class="sb-qn-btn" id="sbReadBtn">续读</button>'
      + '    <button type="button" class="sb-qn-btn" id="sbToolsBtn">设置</button>'
      + '  </div>'
      + '  <a href="#study" class="study-nav"><span class="sn-ico">研</span><span class="sn-t">研读专区</span><span class="sn-ar">›</span></a>'
      + '  <button type="button" class="study-nav sb-notes-nav" id="sbCardBox"><span class="sn-ico">记</span><span class="sn-t">我的笔记 <span class="sb-card-cnt" id="sbCardCnt"></span></span><span class="sn-ar">›</span></button>'
      + '  <div class="search-box"><div class="search-field">'
      + '    <svg class="sicon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M19.5 19.5l-4-4"/></svg>'
      + '    <input id="searchInput" type="search" placeholder="搜索经文 / 译文 / 注解" autocomplete="off">'
      + '  </div></div>'
      + '  <ul class="search-results" id="searchResults"></ul>'
      + '  <details class="toc-details" id="tocDetails" open><summary>目 录</summary>'
      + '    <nav class="toc" id="toc"><ol id="tocList">' + tocHtml() + '</ol></nav>'
      + '  </details>'
      + '  <div class="sidebar-foot">' + String(m.sidebar_foot || '').replace(/一天一章[^<·。]*[·。]?/g, '').trim() + '</div>'
      + '</aside>'
      + '<div class="content">'
      + '  <header class="topbar"><div class="topbar-inner">'
      + '    <button class="sb-icon-btn sb-expand-btn" id="sbToggleBtn" type="button" title="展开目录" aria-label="展开目录" aria-expanded="true">'
      + '      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9.5" y1="4" x2="9.5" y2="20"/><path d="M13.5 9.5L16 12l-2.5 2.5"/></svg>'
      + '    </button>'
      + '    <nav class="crumbs">'
      + '      <a class="home-link" href="/" title="返回国学经典共读首页" aria-label="返回国学经典共读首页">'
      + '        <span class="home-mark" aria-hidden="true">学</span><span class="home-name">国学经典共读</span>'
      + '      </a>'
      + '      <span class="sep">/</span><a href="#cover" class="cur">' + esc(m.book) + '</a></nav>'
      + '    <div class="top-actions">'
      + '      <button class="btn ghost nav-btn" id="homeBtn" title="回到本书封面">封面</button>'
      + '      <button class="btn ghost nav-btn" id="studyBtn" title="研读专区">研读</button>'
      + '      <button class="btn nav-btn" id="readNavBtn" title="回到正文阅读">正文</button>'
      + '      <span class="top-sep" aria-hidden="true"></span>'
      + '      <button class="btn ghost" id="companionToggleBtn" type="button" title="展开或收起右侧边批与伴读" aria-pressed="false">边批</button>'
      + '      <button class="btn ghost" id="focusBtn" type="button" title="沉浸阅读（Esc 退出）" aria-pressed="false">沉浸</button>'
      + '      <details class="pal-pick" id="palPickTop">'
      + '        <summary class="btn ghost" id="palBtnTop" title="主题配色"><span class="pal-dot" aria-hidden="true"></span>配色</summary>'
      + '        <div class="pal-menu" id="palMenuTop" role="menu"></div>'
      + '      </details>'
      + '      <button class="btn ghost" id="themeBtn" type="button" title="夜览开关" aria-pressed="false">夜览</button>'
      + '      <button class="btn ghost" id="toolsBtn" title="设置与更多工具">设置</button>'
      + '    </div>'
      + '  </div></header>'
      + '  <div class="readbar" id="readbar"></div>'
      + '  <div class="mobile-ctx-bar" id="mobileCtxBar" aria-live="polite"><span class="mobile-ctx-book">' + esc(m.book) + '</span><span class="mobile-ctx-ch" id="mobileCtxCh">封面</span></div>'
      + '  <nav class="bottom-nav" id="bottomNav" aria-label="阅读快捷栏">'
      + '    <button class="bn-item" id="bnToc" type="button"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="14" y2="18"/></svg><span class="bn-lbl">目录</span></button>'
      + '    <button class="bn-item" id="bnGloss" type="button" aria-pressed="false"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 0-3 3z" stroke-linejoin="round"/><line x1="8" y1="9" x2="15.5" y2="9"/><line x1="8" y1="13" x2="13.5" y2="13"/></svg><span class="bn-lbl">译注</span></button>'
      + '    <button class="bn-item" id="bnProgress" type="button" aria-expanded="false" aria-controls="progressSheet"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3.2 2"/></svg><span class="bn-lbl" id="bnProgressLbl">进度</span></button>'
      + '    <button class="bn-item" id="bnCompanion" type="button"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5z" stroke-linejoin="round"/></svg><span class="bn-lbl">伴读</span></button>'
      + '  </nav>'
      + '  <button class="nav-handle" id="navHandle" type="button" aria-label="显示底部导航" aria-controls="bottomNav"><span></span></button>'
      + '  <nav class="flow-nav" id="flowNav" aria-label="沉浸阅读顺序导航" title="拖动可停靠到左侧或右侧">'
      + '    <a class="flow-link" id="flowPrev" href="#cover">← 封面</a>'
      + '    <span class="flow-info" id="flowInfo">封面</span>'
      + '    <a class="flow-link" id="flowNext" href="#study">研读 →</a>'
      + '    <button class="flow-exit" id="flowExit" type="button" title="退出沉浸阅读（Esc）">退出</button>'
      + '  </nav>'
      + '  <div class="wrap">'
      + coverHtml()
      + '    <section class="study view" data-view="study" id="study">'
      + '      <div id="studyBody"></div>'
      + '      <div class="study-foot"><a href="#cover" class="btn ghost">回到封面</a><span class="hint">研读内容随书加载</span></div>'
      + '    </section>'
      + '    <section id="chapters"></section>'
      + '    <nav class="pager" id="pager">'
      + '      <div class="pager-row">'
      + '        <button class="btn ghost" id="pPrev"><svg class="par" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg><span class="plabel">上一章</span></button>'
      + '        <span class="pager-info" id="pagerInfo"></span>'
      + '        <button class="btn" id="pNext"><span class="plabel">下一章</span><svg class="par" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg></button>'
      + '      </div>'
      + '      <div class="pager-read-wrap">'
      + '        <button class="btn ghost read-toggle-btn" id="pagerReadBtn" type="button" data-n="1" aria-pressed="false">标为已读</button>'
      + '        <span class="pager-read-hint" id="pagerReadHint"></span>'
      + '      </div>'
      + '    </nav>'
      + '  </div>'
      + '</div></div>'
      + '<div class="tools-mask" id="toolsMask"></div>'
      + '<div class="tools-panel" id="toolsPanel" role="dialog" aria-label="工具箱">'
      + '  <div class="sheet-grab" aria-hidden="true"><span></span></div>'
      + '  <div class="tp-head"><span>工具箱</span><button class="tp-close" id="toolsClose" type="button" aria-label="关闭">×</button></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">思考与笔记</div>'
      + '    <div class="tp-deep-grid">'
      + '      <button class="btn ghost" id="tpCompanionBtn" type="button">思考与笔记</button>'
      + '      <button class="btn ghost" id="tpAiHistoryBtn" type="button">伴读记录</button>'
      + '      <button class="btn ghost" id="tpConceptBtn" type="button">主题索引</button>'
      + '      <button class="btn ghost" id="tpCardBoxBtn" type="button">我的笔记</button>'
      + '    </div>'
      + '    <div class="tp-row"><span class="tp-label">云端同步<small id="acctCloudHint">登录后可多端同步</small></span>'
      + '      <button class="btn ghost" id="acctCloudBtn" type="button">登录</button></div>'
      + '    <button class="btn block" id="exportSheng" type="button">导出本书省察手记</button>'
      + '    <div class="tp-note">本地优先保存；登录后可多端同步，未登录数据只留在本机。</div>'
      + '    <div class="tp-note" id="exportTip"></div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">阅读设置</div>'
      + '    <div class="tp-row"><span class="tp-label">疑难字注音<small>开：显示拼音 · 关：隐藏</small></span>'
      + '      <button class="tp-switch" id="pyBtn" type="button" role="switch" aria-checked="true" aria-label="疑难字注音"><span class="tp-switch-txt">开</span><i></i></button></div>'
      + '    <div class="tp-row"><span class="tp-label">句内词释<small>点击正文虚线难词即看原书释义</small></span>'
      + '      <button class="tp-switch" id="glossBtn" type="button" role="switch" aria-checked="true" aria-label="句内词释"><span class="tp-switch-txt">开</span><i></i></button></div>'
      + '    <div class="tp-row desk-hide"><span class="tp-label">夜间模式<small>开：夜览 · 关：日间</small></span>'
      + '      <button class="tp-switch" id="themeBtn2" type="button" role="switch" aria-checked="false" aria-label="夜间模式"><span class="tp-switch-txt">日间</span><i></i></button></div>'
      + '    <div class="tp-row tp-col desk-hide"><span>主题配色</span><div class="pal-swatches" id="palSwatches"></div></div>'
      + '    <div class="tp-row"><span class="tp-label">分页阅读<small>开：分页 · 关：连续</small></span>'
      + '      <button class="tp-switch" id="modeBtn" type="button" role="switch" aria-checked="true" aria-label="分页阅读"><span class="tp-switch-txt">分页</span><i></i></button></div>'
      + '    <div class="tp-row desk-hide"><span class="tp-label">沉浸阅读<small>开：只留正文 · 关：显示完整</small></span>'
      + '      <button class="tp-switch" id="focusBtn2" type="button" role="switch" aria-checked="false" aria-label="沉浸阅读"><span class="tp-switch-txt">关闭</span><i></i></button></div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">今日安心签</div>'
      + '    <div class="tp-anshen" id="tpAnshenText"></div>'
      + '    <button class="btn block ghost" id="shareAnshen" type="button">分享这句</button></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">应用安装</div>'
      + '    <div class="tp-row"><span>国学共读 APP</span><button class="btn ghost" type="button" data-pwa-install>安装 <span class="pwa-app-suffix">APP</span></button></div>'
      + '    <div class="tp-note" data-pwa-note>安装后可从主屏幕打开，并支持离线阅读。</div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">更多经典</div><div class="tp-books" id="tpBooks"></div></div>'
      + '</div>'
      + '<div class="sheet-mask" id="progressMask"></div>'
      + '<div class="progress-sheet" id="progressSheet" role="dialog" aria-label="章节进度与快捷操作">'
      + '  <div class="sheet-grab" aria-hidden="true"><span></span></div>'
      + '  <div class="ps-head"><span class="ps-title" id="psTitle">阅读进度</span><button type="button" class="tp-close" id="psClose" aria-label="关闭">×</button></div>'
      + '  <div class="ps-meta"><span id="psChapterLbl"></span><span id="psPctLbl"></span></div>'
      + '  <input type="range" class="ps-range" id="psRange" min="1" max="' + Math.max(1, TOTAL) + '" value="1" aria-label="切换章节">'
      + '  <div class="ps-nav">'
      + '    <button type="button" class="btn ghost" id="psPrev">← 上一章</button>'
      + '    <button type="button" class="btn ghost read-toggle-btn" id="psToggleRead" aria-pressed="false">标为已读</button>'
      + '    <button type="button" class="btn ghost" id="psNext">下一章 →</button>'
      + '  </div>'
      + '  <div class="ps-actions">'
      + '    <button type="button" class="ps-act" id="psBookmark">金句书签</button>'
      + '    <button type="button" class="ps-act" id="psFocus">沉浸专注</button>'
      + '    <button type="button" class="ps-act" id="psStudy">研读专区</button>'
      + '    <button type="button" class="ps-act" id="psTools">阅读设置</button>'
      + '    <a class="ps-act" href="/">返回书架</a>'
      + '  </div>'
      + '</div>'
      + '<div class="gloss-pop" id="glossPop" role="dialog" aria-label="词条释义" hidden>'
      + '  <div class="gp-head"><b id="gpTerm"></b><button type="button" class="gp-close" id="gpClose" aria-label="关闭">×</button></div>'
      + '  <div class="gp-body" id="gpBody"></div>'
      + '  <div class="gp-foot"><button type="button" class="gp-more" id="gpMore">查看本章完整译注</button></div>'
      + '</div>'
      + '<div class="resume-bar" id="resumeBar" role="status" aria-live="polite" hidden>'
      + '  <span id="resumeBarTxt"></span>'
      + '  <button type="button" class="rb-btn" id="resumeBarTop">回章首</button>'
      + '  <button type="button" class="rb-x" id="resumeBarClose" aria-label="关闭">×</button>'
      + '</div>'
      + '<button class="backtop" id="backtop" title="回到顶部">↑</button>'
      + '<div class="toast" id="toast"></div>';
  }

  function cnNum(n) { return CN[n - 1] || String(n); }

  function tocHtml() {
    var html = '';
    for (var i = 0; i < data.chapters.length; i++) {
      var c = data.chapters[i];
      html += '<li><a href="#ch-' + c.n + '" data-n="' + c.n + '">'
        + '<span class="seal">' + esc(c.seal || cnNum(c.n)) + '</span>'
        + '<span class="t">' + esc(c.label) + '</span>'
        + '<span class="d">第' + esc(cnNum(c.n)) + '章</span></a></li>';
    }
    return html;
  }

  function coverHtml() {
    var m = data.meta;
    return ''
      + '<section class="cover view" data-view="cover" id="cover">'
      + '<section class="hero cover-hero">'
      + '  <div class="cover-art">' + coverMarkup(currentBook(), { size: 'large' }) + '</div>'
      + '  <div class="cover-copy">'
      + '    <h1>' + esc(m.book) + '</h1>'
      + '    <p class="sub">' + esc(m.subtitle) + '</p>'
      + '    <div class="rule"></div>'
      + '    <p class="intro">' + (m.intro || '') + '</p>'
      + '  </div>'
      + '</section>'
      + '<section class="plan">'
      + '  <div class="plan-head"><h2>阅读进度</h2><span class="chip" id="readChip"></span></div>'
      + '  <div class="plan-body">'
      + '    <p class="today-line" id="todayLine"></p>'
      + '    <div class="progress"><i id="progressBar"></i></div>'
      + '    <div class="plan-actions">'
      + '      <span class="hint" id="readProgressHint">静读并读过正文大半，或手动点击「标为已读」计入进度</span>'
      + '      <span class="spacer"></span>'
      + '      <button class="btn ghost" id="resumeBtn" hidden>继续阅读</button>'
      + '      <button class="btn" id="jumpBtn">从第一章开始</button>'
      + '    </div>'
      + '    <noscript><p class="noscript-tip" style="display:block">当前环境未启用脚本：需启用脚本才能阅读。</p></noscript>'
      + '  </div>'
      + '</section>'
      + '<section class="anshen-block">'
      + '  <div class="anshen-card" id="anshenCard">'
      + '    <div class="anshen-label">今日安心签</div>'
      + '    <div class="anshen-text" id="anshenText"></div>'
      + '    <button class="btn ghost anshen-share" id="anshenShare" type="button">分享这句</button>'
      + '  </div>'
      + '</section>'
      + '</section>';
  }

  // --------------------------------------------------------- chapter -----
  function panelYi(rows) {
    var h = '<div class="sentences">';
    for (var i = 0; i < rows.length; i++) {
      h += '<div class="srow"><div class="src">' + rows[i].src + '</div>'
        + '<div class="tr">' + esc(rows[i].tr) + '</div></div>';
    }
    return h + '</div>';
  }
  function panelZhu(items) {
    var h = '<ul class="zhu">';
    for (var i = 0; i < items.length; i++) {
      h += '<li><b>' + esc(items[i].term) + '</b>：' + esc(items[i].text) + '</li>';
    }
    return h + '</ul>';
  }
  function panelChuan(p) {
    var h = p.paras.map(function (t) { return '<p>' + t + '</p>'; }).join('');
    if (p.jzchain && p.jzchain.entries && p.jzchain.entries.length) {
      h += '<div class="jzchain"><div class="jzhead">' + esc(p.jzchain.head || '经证链') + '</div><ul class="jzlist">';
      var es = p.jzchain.entries;
      for (var i = 0; i < es.length; i++) {
        h += '<li><span class="jzbook">' + esc(es[i].book) + '</span>'
          + '<span class="jzpass">' + esc(es[i].pass) + '</span>'
          + '<span class="jznote">' + esc(es[i].note) + '</span></li>';
      }
      h += '</ul></div>';
    }
    return h || '<p class="nodata">暂无串讲。</p>';
  }
  function panelZz(p) {
    return '<p class="zz-head"><span class="zz-ref">' + esc(p.ref) + '</span></p>'
      + '<p class="zz">' + esc(p.text) + '</p>';
  }
  // 分批笔记（如「吴大哥」止学解说）：检出批次标题时按 批次 / 小标题 / 正文 三层排版。
  // 其余行的 paras 仍是普通散文，保持逐段 <p> 输出，不受影响。
  var JBATCH_RE = /^第\s*\d+\s*批/;
  function jieduParas(paras) {
    var hasBatch = false, i;
    for (i = 0; i < paras.length; i++) {
      if (JBATCH_RE.test(paras[i])) { hasBatch = true; break; }
    }
    if (!hasBatch) return paras.map(function (t) { return '<p>' + t + '</p>'; }).join('');
    var h = '<div class="jnotes">', open = false;
    for (i = 0; i < paras.length; i++) {
      var t = paras[i];
      if (JBATCH_RE.test(t)) {
        if (open) h += '</div>';
        h += '<div class="jbatch"><div class="jbatch-h">' + t + '</div>';
        open = true;
      } else if (open && /[：:]$/.test(stripTags(t)) && stripTags(t).length <= 12) {
        h += '<div class="jsub">' + t + '</div>';
      } else {
        h += '<p>' + t + '</p>';
      }
    }
    return h + (open ? '</div>' : '') + '</div>';
  }
  function panelJiedu(p) {
    var h = p.hint ? '<p class="jhint">' + esc(p.hint) + '</p>' : '';
    h += '<div class="jiedu">';
    for (var i = 0; i < p.rows.length; i++) {
      var r = p.rows[i];
      h += '<div class="jrow">'
        + '<div class="jhead">'
        + '<button class="jlabel" type="button" aria-expanded="false">' + esc(r.label) + '</button>'
        + (r.basis ? '<span class="jbasis">所本：' + esc(r.basis) + '</span>' : '')
        + '</div>'
        + '<div class="jbody">'
        + (r.intro ? '<div class="jintro">' + esc(r.intro) + '</div>' : '')
        + jieduParas(r.paras)
        + '</div></div>';
    }
    return h + '</div>';
  }
  function panelDao(paras) {
    return paras.map(function (t) { return '<p>' + t + '</p>'; }).join('') || '<p class="nodata">暂无导读。</p>';
  }
  function panelSheng(questions, n) {
    var h = '<div class="sheng-wrap"><ol class="sheng">';
    for (var i = 0; i < questions.length; i++) h += '<li>' + esc(questions[i]) + '</li>';
    h += '</ol><div class="sheng-note-box">'
      + '<label class="sheng-lab" for="shengNote-' + n + '">我的省察<span class="sheng-count" id="shengCount-' + n + '"></span></label>'
      + '<textarea class="sheng-note" id="shengNote-' + n + '" data-n="' + n + '" rows="3" placeholder="写下你今天的一句省察…"></textarea>'
      + '</div></div>';
    return h;
  }

  var PANEL_RENDER = {
    yi: function (p) { return panelYi(p); },
    zhu: function (p) { return panelZhu(p); },
    chuan: panelChuan,
    zz: panelZz,
    jiedu: panelJiedu,
    dao: function (p) { return panelDao(p); },
    sheng: function (p, c) { return panelSheng(p, c.n); }
  };

  function normalizeReading(c) {
    var r = c.reading || {}, n = c.paras.length, paragraphs = [];
    for (var i = 0; i < n; i++) {
      var p = (r.paragraphs && r.paragraphs[i]) || {};
      paragraphs.push({
        translation: p.translation || (r.translations && r.translations[i]) || '',
        notes: p.notes || (r.notes && r.notes[i]) || '',
        insight: p.insight || '',
        question: p.question || '',
        refs: p.refs || []
      });
    }
    return {
      guide: r.guide || { oneLine: '', map: [], anchors: [] },
      paragraphs: paragraphs,
      deepDive: r.deepDive || { sections: [] },
      commentaries: r.commentaries || r.commentary || [],
      practice: r.practice || [],
      resonance: r.resonance || []
    };
  }

  function setChapterNotes(art, show) {
    var notes = art.querySelectorAll('.paragraph-note');
    for (var i = 0; i < notes.length; i++) notes[i].hidden = !show;
  }

  // 底部「译注」按钮始终与当前章正文里译注的实际展开状态保持一致
  function syncGlossBtn() {
    var bng = $('bnGloss');
    if (!bng) return;
    var on = false;
    var art = currentView() === 'ch' ? $('ch-' + currentChapter) : null;
    if (art) {
      var rt = art.querySelector('.reading-toggle');
      var det = art.querySelector('details.det');
      on = (rt && rt.getAttribute('aria-expanded') === 'true') || !!(det && det.open);
    }
    bng.classList.toggle('active', on);
    bng.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function readingTextHtml(c) {
    var rr = normalizeReading(c), ids = [], body = '';
    for (var i = 0; i < c.paras.length; i++) {
      var tr = rr.paragraphs[i].translation, nt = rr.paragraphs[i].notes;
      var noteId = 'reading-note-' + c.n + '-' + i;
      var pAttr = ' class="reading-paragraph" id="para-' + esc(BOOK) + '-' + c.n + '-' + i + '" data-para-idx="' + i + '" data-book="' + esc(BOOK) + '" data-ch="' + c.n + '"';
      if (!tr && !nt) {
        body += '<div' + pAttr + '><p class="para-src">' + c.paras[i] + '</p></div>';
        continue;
      }
      ids.push(noteId);
      body += '<div' + pAttr + '><p class="para-src">' + c.paras[i] + '</p>'
        + '<div class="paragraph-note" id="' + noteId + '" hidden>'
        + (tr ? '<p class="paragraph-note-label">译文</p><p class="paragraph-translation">' + esc(tr) + '</p>' : '')
        + (nt ? '<p class="paragraph-terms">' + esc(nt) + '</p>' : '')
        + '</div></div>';
    }
    var h = ids.length
      ? '<div class="reading-toolbar"><button type="button" class="reading-toggle" aria-expanded="false" aria-controls="' + ids.join(' ') + '">显示译注</button></div>'
      : '';
    return h + '<div class="ch-text guided-text" id="reading-text-' + c.n + '" tabindex="-1">' + body + '</div>';
  }

  function deepDiveHtml(c) {
    var r = normalizeReading(c), prefix = 'deep-dive-' + c.n;
    function backlink(i) {
      if (i == null || i < 0 || i >= c.paras.length) return '';
      return '<a class="deep-para-link" href="#para-' + esc(BOOK) + '-' + c.n + '-' + i + '">回到第 ' + (i + 1) + ' 段</a>';
    }
    var sections = (r.deepDive.sections || []).map(function (s) {
      var anchor = s.para != null ? ' id="deep-' + c.n + '-para-' + s.para + '"' : '';
      return '<section class="study-block deep-section"' + anchor + '>'
        + '<h3 class="blk-title">' + esc(s.title) + backlink(s.para) + '</h3>'
        + '<div class="sbody">' + (s.paras || []).map(function (p) {
            return '<p class="sdesc">' + esc(p) + '</p>';
          }).join('') + '</div></section>';
    }).join('');
    var comm = (r.commentaries || []).map(function (topic) {
      var anchor = topic.para != null ? ' id="deep-' + c.n + '-comment-' + topic.para + '"' : '';
      return '<section class="study-block deep-section"' + anchor + '>'
        + '<h3 class="blk-title">' + esc(topic.title) + backlink(topic.para) + '</h3>'
        + '<div class="ssgrid"><div class="sscard">'
        + '<p class="sstheme">' + esc(topic.intro) + '</p>'
        + '<ul class="ssrefs">' + (topic.voices || []).map(function (v) {
            return '<li><span class="sbook">' + esc(v.author) + '</span>'
              + '<span class="spass">' + esc(v.quote) + '</span>'
              + '<span class="snote">' + esc(v.source) + ' · <a href="' + esc(v.url) + '" target="_blank" rel="noopener noreferrer">原文</a><br>'
              + esc(v.explanation) + '</span></li>';
          }).join('') + '</ul></div></div></section>';
    }).join('');
    var refSeen = {}, refLinks = [];
    for (var pi = 0; pi < r.paragraphs.length; pi++) {
      var refs = r.paragraphs[pi].refs || [];
      for (var ri = 0; ri < refs.length; ri++) {
        var ref = refs[ri], refKey = (ref.href || '') + '|' + (ref.label || '');
        if (!ref.label || !ref.href || refSeen[refKey]) continue;
        refSeen[refKey] = true;
        refLinks.push('<a class="deep-ref" href="' + esc(ref.href) + '">' + esc(ref.label) + ' ↗</a>');
      }
    }
    var refBlock = refLinks.length
      ? '<section class="study-block"><h3 class="blk-title">本章互参</h3><div class="deep-refs">' + refLinks.join('') + '</div></section>'
      : '';
    var res = (r.resonance || []).map(function (x) {
      var link = x.link ? '<a class="citem" href="' + esc(x.link.href) + '">' + esc(x.link.label) + ' ↗</a>' : '';
      return '<div class="concept"><div class="cterm">' + esc(x.title) + '</div>'
        + '<p class="cdef">' + esc(x.scene) + '</p>' + link + '</div>';
    }).join('');
    var practice = (r.practice || []).map(function (p) {
      return '<li>'
        + (p.title ? '<h4>' + esc(p.title) + '</h4>' : '')
        + (p.context ? '<p class="sheng-step"><b>情境</b>' + esc(p.context) + '</p>' : '')
        + '<p class="sheng-q">' + esc(p.question) + '</p>'
        + (p.action ? '<p class="sheng-step"><b>小行动</b>' + esc(p.action) + '</p>' : '')
        + backlink(p.para)
        + '</li>';
    }).join('');
    var notes = '<div class="sbody"><label class="reading-note-label" for="shengNote-' + c.n + '">我的省察</label>'
      + '<textarea class="sheng-note reading-notebook" id="shengNote-' + c.n + '" data-n="' + c.n + '" rows="6" placeholder="记下读到这里想到的事……"></textarea>'
      + '<div class="reading-note-meta"><span id="readingSave-' + c.n + '" role="status" aria-live="polite"></span><span>仅保存在当前浏览器</span></div></div>';
    var lead = data.meta && data.meta.showGuideLead && r.guide && r.guide.oneLine
      ? '<section class="study-block"><h3 class="blk-title">一句话导读</h3><div class="sbody"><p class="sdesc">' + esc(r.guide.oneLine) + '</p></div></section>'
      : '';
    var h = '<section class="deep-dive" id="' + prefix + '" aria-label="本章深读">'
      + '<header class="study-head">' + coverMarkup(currentBook(), { size: 'mini' }) + '<h2>深 读</h2><p class="study-sub">读懂，然后用到自己身上</p></header>'
      + lead + refBlock + sections + comm;
    if (res) h += '<section class="study-block"><h3 class="blk-title">现代处境</h3><div class="cgrid">' + res + '</div></section>';
    if (practice) h += '<section class="study-block"><h3 class="blk-title">今日省察</h3><ol class="sheng">' + practice + '</ol></section>';
    return h + '<section class="study-block"><h3 class="blk-title">我的省察</h3>' + notes + '</section></section>';
  }

  // --------------------------------------------------- chapter glossary --
  function buildChapterGlossary(c) {
    var map = {};
    var add = function (term, def) {
      var t = String(term || '').replace(/\s+/g, '').replace(/[「」『』“”"《》()（）]/g, '').trim();
      var d = String(def || '').trim();
      if (!t || !d || t.length < 2 || t.length > 8 || d.length < 2) return;
      if (!map[t]) map[t] = d;
    };
    var zhu = (c.panels && Array.isArray(c.panels.zhu)) ? c.panels.zhu : [];
    for (var i = 0; i < zhu.length; i++) {
      if (zhu[i]) add(zhu[i].term, zhu[i].text);
    }
    // 补充各段随句注释中的「词条：释义」（仅严格源自原书已校对数据）
    var rps = (c.reading && Array.isArray(c.reading.paragraphs)) ? c.reading.paragraphs : [];
    for (var j = 0; j < rps.length; j++) {
      var nt = rps[j] && rps[j].notes ? String(rps[j].notes) : '';
      if (!nt) continue;
      var parts = nt.split(/[；。\n]+/);
      for (var k = 0; k < parts.length; k++) {
        var seg = parts[k].trim();
        var m = seg.match(/^([\u4e00-\u9fa5]{2,6})[：:]\s*(.{4,})$/);
        if (m) add(m[1], m[2]);
      }
    }
    var list = Object.keys(map).map(function (t) { return { term: t, text: map[t] }; });
    list.sort(function (a, b) { return b.term.length - a.term.length; });
    return { map: map, list: list };
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function annotateParagraphHtml(rawHtml, glossary) {
    if (!glossary || !glossary.list || !glossary.list.length) return { html: rawHtml, count: 0 };
    var box = document.createElement('div');
    box.innerHTML = rawHtml;
    var terms = glossary.list.map(function (it) { return escapeRegExp(it.term); });
    if (!terms.length) return { html: rawHtml, count: 0 };
    var re = new RegExp('(' + terms.join('|') + ')', 'g');
    var seen = {};
    var matchedCount = 0;

    function walk(node) {
      if (node.nodeType === 3) {
        var val = node.nodeValue;
        if (!val || !re.test(val)) { re.lastIndex = 0; return; }
        re.lastIndex = 0;
        var frag = document.createDocumentFragment();
        var lastIdx = 0, m, changed = false;
        while ((m = re.exec(val)) !== null) {
          var w = m[1];
          // 每个词条在一章内仅标首次出现，保持宣纸阅读清静
          if (seen[w]) continue;
          seen[w] = true;
          matchedCount++;
          changed = true;
          if (m.index > lastIdx) frag.appendChild(document.createTextNode(val.slice(lastIdx, m.index)));
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gx-term';
          btn.setAttribute('data-term', w);
          btn.textContent = w;
          frag.appendChild(btn);
          lastIdx = m.index + w.length;
        }
        if (!changed) return;
        if (lastIdx < val.length) frag.appendChild(document.createTextNode(val.slice(lastIdx)));
        if (node.parentNode) node.parentNode.replaceChild(frag, node);
      } else if (node.nodeType === 1) {
        var tag = node.tagName;
        if (tag === 'RT' || tag === 'RP' || tag === 'RUBY' || tag === 'A' || tag === 'BUTTON' || node.classList.contains('gx-term')) return;
        var kids = Array.prototype.slice.call(node.childNodes);
        for (var i = 0; i < kids.length; i++) walk(kids[i]);
      }
    }
    walk(box);
    return { html: box.innerHTML, count: matchedCount };
  }

  function chapterCharCount(c) {
    var total = 0;
    var ps = c.paras || [];
    for (var i = 0; i < ps.length; i++) total += stripTags(ps[i]).length;
    return total;
  }

  function chapterHtml(c) {
    var charCnt = chapterCharCount(c);
    var readMin = Math.max(1, Math.ceil(charCnt / 180));
    var gloss = buildChapterGlossary(c);
    var glossHits = 0;
    var bodyHtml = c.reading ? readingTextHtml(c) : '<div class="ch-text">' + c.paras.map(function (t, i) { return '<div class="reading-paragraph" data-para-idx="' + i + '" data-book="' + esc(BOOK) + '" data-ch="' + c.n + '"><p class="para-src">' + t + '</p></div>'; }).join('') + '</div>';
    if (gloss.list.length) {
      var tmp = document.createElement('div');
      tmp.innerHTML = bodyHtml;
      var srcs = tmp.querySelectorAll('p.para-src');
      for (var gi = 0; gi < srcs.length; gi++) {
        var res = annotateParagraphHtml(srcs[gi].innerHTML, gloss);
        if (res.count > 0) {
          srcs[gi].innerHTML = res.html;
          glossHits += res.count;
        }
      }
      bodyHtml = tmp.innerHTML;
    }
    c._glossMap = gloss.map;
    var pCnt = c.paras ? c.paras.length : 0;
    var rhythm = c.rhythm || (function (pc, cc) {
      var n = Math.max(1, pc);
      var lbl = n === 2 ? '两' : (n <= 10 ? ('零一二三四五六七八九十'.charAt(n)) : (n < 20 ? '十' + (n > 10 ? '零一二三四五六七八九十'.charAt(n - 10) : '') : String(n)));
      if (n <= 2 && cc < 160) return '宜静读 · 细品' + lbl + '段';
      if (n <= 5 && cc < 420) return '宜慢读 · 细品' + lbl + '段';
      return '宜分节深读 · 共' + lbl + '段';
    })(pCnt, charCnt);
    var metaParts = [rhythm, charCnt + ' 字'];
    if (glossHits > 0) metaParts.push('含 ' + glossHits + ' 处词释');

    var h = '<article class="chapter view" data-view="ch" id="ch-' + c.n + '" data-chapter="' + c.n + '">'
      + '<div class="ch-head">'
      + '<span class="seal seal-lg">' + esc(c.seal || cnNum(c.n)) + '</span>'
      + '<h2 class="ch-heading">' + esc(c.label || c.title || ('第' + c.n + '章')) + '</h2>'
      + '<div class="ch-head-acts">'
      + '<button class="btn ghost read-toggle-btn' + (isChapterRead(c.n) ? ' is-read' : '') + '" type="button" data-n="' + c.n + '" aria-pressed="' + (isChapterRead(c.n) ? 'true' : 'false') + '">' + (isChapterRead(c.n) ? '已读 ✓' : '标为已读') + '</button>'
      + '<button class="btn ghost share-btn" type="button" data-n="' + c.n + '">分享</button>'
      + '</div>'
      + '<div class="ch-meta-line">' + esc(metaParts.join(' · ')) + (glossHits > 0 ? '<span class="ch-meta-hint">（点按虚线字词查看释义）</span>' : '') + '</div>'
      + '</div>'
      + '<div class="ch-map-slot" data-ch-map="' + c.n + '"></div>'
      + bodyHtml;
    if (c.reading) return h + deepDiveHtml(c) + '</article>';
    // tabs：仅渲染有内容的面板
    var tabs = [], panels = [], tabNames = [];
    var tabMap = {};
    for (var i = 0; i < c.tabs.length; i++) tabMap[c.tabs[i].id] = c.tabs[i].label;
    var order = ['yi', 'zhu', 'chuan', 'zz', 'jiedu', 'dao', 'sheng'];
    for (var j = 0; j < order.length; j++) {
      var pid = order[j];
      if (!(pid in c.panels)) continue;
      var p = c.panels[pid];
      var empty = pid === 'yi' ? !p.length
        : pid === 'sheng' ? !p.length
        : pid === 'zhu' ? !p.length
        : pid === 'dao' ? !p.length
        : pid === 'chuan' ? (!p.paras.length && !(p.jzchain && p.jzchain.entries && p.jzchain.entries.length))
        : pid === 'zz' ? !p.text
        : !p.rows.length;
      if (empty) continue;
      var first = tabs.length === 0;
      var tname = tabMap[pid] || pid;
      tabNames.push(tname);
      tabs.push('<button class="tab-btn' + (first ? ' active' : '') + '" data-tab="' + pid + '">' + esc(tname) + '</button>');
      panels.push('<div class="panel' + (first ? ' active' : '') + '" data-panel="' + pid + '">' + PANEL_RENDER[pid](p, c) + '</div>');
    }
    if (tabs.length) {
      // 详解默认折叠：先让原文独立成篇，需要时再展开注解
      h += '<details class="det">'
        + '<summary class="det-sum">'
        + '<span class="det-label">本章详解</span>'
        + '<span class="det-tabs">' + esc(tabNames.join(' · ')) + '</span>'
        + '<span class="det-act"></span>'
        + '<span class="det-chev" aria-hidden="true"></span>'
        + '</summary>'
        + '<div class="det-body">'
        + '<div class="tabs">' + tabs.join('') + '</div>'
        + '<div class="panels">' + panels.join('') + '</div>'
        + '</div></details>';
    }
    return h + '</article>';
  }

  function isChapterLoaded(n) {
    var c = data && data.chapters ? data.chapters[n - 1] : null;
    return !!(c && !c._stub && Array.isArray(c.paras) && c.paras.length > 0);
  }

  function fetchChapterShard(n) {
    n = Math.min(Math.max(n, 1), TOTAL || n);
    if (isChapterLoaded(n)) return Promise.resolve(data.chapters[n - 1]);
    if (chapterPromises[n]) return chapterPromises[n];
    var url = '/' + BOOK + '/chapters/ch-' + n + '.json';
    chapterPromises[n] = fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (ch) {
        if (data && data.chapters && n >= 1 && n <= data.chapters.length) {
          data.chapters[n - 1] = ch;
        }
        return ch;
      })
      .catch(function () {
        // 回退读取整本 data.json
        return ensureFullData().then(function () {
          return data && data.chapters ? data.chapters[n - 1] : null;
        });
      })
      .finally(function () {
        delete chapterPromises[n];
      });
    return chapterPromises[n];
  }

  function prefetchAdjacentChapters(n) {
    if (!isSharded || fullDataLoaded) return;
    var targets = [];
    if (n + 1 <= TOTAL && !isChapterLoaded(n + 1)) targets.push(n + 1);
    if (n - 1 >= 1 && !isChapterLoaded(n - 1)) targets.push(n - 1);
    if (!targets.length) return;
    var run = function () {
      targets.forEach(function (t) { fetchChapterShard(t).catch(function () {}); });
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1400 });
    } else {
      setTimeout(run, 260);
    }
  }

  function ensureFullData() {
    if (fullDataLoaded) return Promise.resolve(data);
    if (fullDataPromise) return fullDataPromise;
    fullDataPromise = fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (full) {
        if (data && full && Array.isArray(full.chapters)) {
          // 就地合并，保持 deep-reading.js 等外部持有引用的对象有效
          for (var i = 0; i < full.chapters.length; i++) {
            var existing = data.chapters[i];
            if (!existing || existing._stub) {
              data.chapters[i] = full.chapters[i];
            }
          }
          data.meta = full.meta || data.meta;
          data.vars = full.vars || data.vars;
          data.anshen = full.anshen || data.anshen;
          data.shengq = full.shengq || data.shengq;
          data.extra = full.extra || data.extra;
        } else {
          data = full;
        }
        fullDataLoaded = true;
        buildSearchIndex();
        return data;
      })
      .finally(function () {
        fullDataPromise = null;
      });
    return fullDataPromise;
  }

  function ensureChapter(n) {
    if (rendered[n]) return;
    var c = data.chapters[n - 1];
    if (!c || c._stub) return;
    var host = $('chapters');
    host.insertAdjacentHTML('beforeend', chapterHtml(c));
    var el = host.lastElementChild;
    // 章节始终按序号升序排列：分页模式乱序跳读后切连续阅读，也不会错序
    var kids = host.children, next = null;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] === el) continue;
      if (parseInt(kids[i].getAttribute('data-chapter'), 10) > n) { next = kids[i]; break; }
    }
    if (next) host.insertBefore(el, next);
    rendered[n] = true;
    restoreShengNote(n);
    if (bodyClass('paged')) setActiveView($('ch-' + n));
    document.dispatchEvent(new CustomEvent('guoxue:chapterrendered', {
      detail: { book: BOOK, chapter: n, chapterData: c, element: el }
    }));
  }

  function restoreShengNote(n) {
    var ta = $('shengNote-' + n);
    if (!ta) return;
    var store = shengStore();
    if (store[n]) ta.value = store[n];
    updateShengCount(n);
    ta.addEventListener('input', function () {
      var s = shengStore();
      s[n] = ta.value;
      var saved = lsSet(LS_SHENG, JSON.stringify(s));
      updateShengCount(n);
      if ($('readingSave-' + n)) $('readingSave-' + n).textContent = saved ? '已保存' : '未能保存，请复制备份';
    });
  }
  function shengStore() {
    try { return JSON.parse(lsGet(LS_SHENG) || '{}'); } catch (e) { return {}; }
  }
  function updateShengCount(n) {
    var el = $('shengCount-' + n);
    var ta = $('shengNote-' + n);
    if (el && ta) el.textContent = ta.value.trim() ? '· 已记' : '';
    if ($('readingSave-' + n) && ta) $('readingSave-' + n).textContent = ta.value.trim() ? '已保存' : '输入后自动保存';
  }
  // 云端同步应用后：把已渲染的省察输入框刷新为最新本地值（不打断正在输入的框）
  function refreshShengInputs() {
    var store = shengStore();
    var areas = document.querySelectorAll('textarea[id^="shengNote-"]');
    for (var i = 0; i < areas.length; i++) {
      if (document.activeElement === areas[i]) continue;
      var n = areas[i].id.slice('shengNote-'.length);
      areas[i].value = store[n] || '';
      updateShengCount(n);
    }
  }

  // ----------------------------------------------------------- views -----
  function bodyClass(c) { return document.body.classList.contains(c); }

  function setActiveView(el) {
    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) views[i].classList.remove('active-view');
    if (el) el.classList.add('active-view');
  }

  function currentView() {
    var a = document.querySelector('.view.active-view');
    if (!a) {
      // 连续模式没有 active-view，回退到视图标记
      if (bodyClass('view-chapter')) return 'ch';
      if (bodyClass('view-study')) return 'study';
      return 'cover';
    }
    if (a.id === 'study') return 'study';
    if (a.id === 'cover') return 'cover';
    return 'ch';
  }

  function showCover() {
    showNav();
    syncNav('cover');
    if (bodyClass('paged')) {
      setActiveView($('cover'));
      window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
    }
    if (location.hash && location.hash !== '#cover') history.replaceState(null, '', '#cover');
    refreshCover();
    syncGlossBtn();
    document.dispatchEvent(new CustomEvent('guoxue:viewchange', { detail: { view: 'cover', book: BOOK } }));
  }

  function showStudy(scroll) {
    showNav();
    syncNav('study');
    if (bodyClass('paged')) setActiveView($('study'));
    if (scroll !== false) {
      // 顶栏在桌面与移动端均吸顶；按实际高度留出空间，兼容安全区与断点差异
      var bar = document.querySelector('.topbar');
      var barH = bar ? bar.getBoundingClientRect().height : 0;
      var offset = barH > 0 ? barH + 12 : 12;
      var y = $('study').getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo(0, Math.max(0, y));
    }
    syncGlossBtn();
    document.dispatchEvent(new CustomEvent('guoxue:viewchange', { detail: { view: 'study', book: BOOK } }));
  }

  // --------------------------------------------------- position memory ---
  var posSaveTimer = null;
  var resumeBarTimer = null;
  var restoredOnceKey = '';

  function readPosMap() {
    try { return JSON.parse(localStorage.getItem(POS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveParaPos(n, paraIdx) {
    if (!n || paraIdx < 0) return;
    try {
      var map = readPosMap();
      map[BOOK + ':' + n] = { p: paraIdx, t: Date.now() };
      localStorage.setItem(POS_KEY, JSON.stringify(map));
    } catch (e) {}
  }
  function getSavedParaPos(n) {
    var rec = readPosMap()[BOOK + ':' + n];
    return rec && typeof rec.p === 'number' ? rec.p : 0;
  }
  function hideResumeBar() {
    var rb = $('resumeBar');
    if (rb) rb.hidden = true;
    clearTimeout(resumeBarTimer);
  }
  function showResumeBar(paraIdx) {
    var rb = $('resumeBar'), txt = $('resumeBarTxt');
    if (!rb || !txt) return;
    txt.textContent = '已回到上次读至的第 ' + (paraIdx + 1) + ' 段';
    rb.hidden = false;
    clearTimeout(resumeBarTimer);
    resumeBarTimer = setTimeout(hideResumeBar, 5200);
  }
  function hasExplicitDeepJump() {
    if (/^#ch-\d+-p-\d+$/.test(location.hash || '')) return true;
    try {
      if (sessionStorage.getItem('guoxue_deep_jump_v1')) return true;
    } catch (e) {}
    return false;
  }
  function scheduleSaveCurrentPara() {
    clearTimeout(posSaveTimer);
    posSaveTimer = setTimeout(function () {
      if (currentView() !== 'ch') return;
      var chEl = $('ch-' + currentChapter);
      if (!chEl) return;
      var paras = chEl.querySelectorAll('.reading-paragraph[data-para-idx]');
      if (!paras.length) return;
      var bestIdx = 0;
      for (var i = 0; i < paras.length; i++) {
        var top = paras[i].getBoundingClientRect().top;
        if (top <= 160) bestIdx = parseInt(paras[i].getAttribute('data-para-idx'), 10) || 0;
        else break;
      }
      if (window.scrollY < 100) bestIdx = 0;
      saveParaPos(currentChapter, bestIdx);
    }, 320);
  }

  function finishShowChapter(n, opts) {
    opts = opts || {};
    syncNav('ch');
    showNav();
    closeGlossPop();
    updateMobileCtxBar();
    updateProgressUi();
    var el = $('ch-' + n);
    if (!el) return;
    if (opts.gloss) {
      var rt0 = el.querySelector('.reading-toggle');
      if (rt0 && rt0.getAttribute('aria-expanded') !== 'true') rt0.click();
    }
    if (bodyClass('paged')) {
      setActiveView(el);
      updatePager();
      var targetParaIdx = (typeof opts.para === 'number' && opts.para >= 0) ? opts.para : -1;
      var savedP = (targetParaIdx < 0 && !opts.skipRestore && !hasExplicitDeepJump()) ? getSavedParaPos(n) : 0;
      var restoreKey = BOOK + ':' + n;
      if (targetParaIdx >= 0) {
        var qrTargetP = el.querySelector('.reading-paragraph[data-para-idx="' + targetParaIdx + '"]');
        if (qrTargetP) {
          requestAnimationFrame(function () {
            var yq = qrTargetP.getBoundingClientRect().top + window.scrollY - 76;
            window.scrollTo(0, Math.max(0, yq));
            qrTargetP.classList.remove('is-qr-target');
            void qrTargetP.offsetWidth;
            qrTargetP.classList.add('is-qr-target');
            setTimeout(function () { qrTargetP.classList.remove('is-qr-target'); }, 2600);
          });
        } else {
          window.scrollTo(0, 0);
        }
        hideResumeBar();
      } else if (savedP > 0 && restoredOnceKey !== restoreKey) {
        restoredOnceKey = restoreKey;
        var targetP = el.querySelector('.reading-paragraph[data-para-idx="' + savedP + '"]');
        if (targetP) {
          requestAnimationFrame(function () {
            var y = targetP.getBoundingClientRect().top + window.scrollY - 72;
            window.scrollTo(0, Math.max(0, y));
            showResumeBar(savedP);
          });
        } else {
          window.scrollTo(0, 0);
        }
      } else {
        window.scrollTo(0, 0);
        hideResumeBar();
      }
    } else {
      var targetNonPaged = (typeof opts.para === 'number' && opts.para >= 0)
        ? el.querySelector('.reading-paragraph[data-para-idx="' + opts.para + '"]')
        : null;
      if (targetNonPaged) {
        var ynp = targetNonPaged.getBoundingClientRect().top + window.scrollY - 72;
        window.scrollTo(0, Math.max(0, ynp));
        targetNonPaged.classList.remove('is-qr-target');
        void targetNonPaged.offsetWidth;
        targetNonPaged.classList.add('is-qr-target');
        setTimeout(function () { targetNonPaged.classList.remove('is-qr-target'); }, 2600);
      } else {
        var y = el.getBoundingClientRect().top + window.scrollY - 12;
        window.scrollTo(0, Math.max(0, y));
        if (opts.flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
      }
    }
    syncTocMarks();
    updateFlowNav();
    syncGlossBtn();
    document.dispatchEvent(new CustomEvent('guoxue:viewchange', {
      detail: { view: 'ch', book: BOOK, chapter: n, chapterData: data.chapters[n - 1] }
    }));
    prefetchAdjacentChapters(n);
  }

  function showChapter(n, opts) {
    opts = opts || {};
    n = Math.min(Math.max(n, 1), TOTAL);
    currentChapter = n;
    dwellState.chapter = n;
    dwellState.maxScroll = 0;
    lsSet(LS_LAST, String(n));
    try { localStorage.setItem(BOOK + '_last_at', new Date().toISOString()); } catch (e) {}
    if (isChapterLoaded(n)) {
      ensureChapter(n);
      finishShowChapter(n, opts);
      return;
    }
    toast('正在展卷第' + cnNum(n) + '章…', 1200);
    fetchChapterShard(n).then(function () {
      if (currentChapter !== n) return;
      ensureChapter(n);
      finishShowChapter(n, opts);
    });
  }

  function updateMobileCtxBar() {
    var el = $('mobileCtxCh');
    if (!el || !data || !data.chapters) return;
    var ch = data.chapters[currentChapter - 1];
    el.textContent = ch ? ('第' + cnNum(currentChapter) + '章 · ' + (ch.label || '')) : '';
  }

  function updateProgressUi() {
    var pct = TOTAL > 0 ? Math.round((currentChapter / TOTAL) * 100) : 0;
    var lbl = $('bnProgressLbl');
    if (lbl) lbl.textContent = currentView() === 'ch' ? (pct + '%') : '进度';
    var rng = $('psRange');
    if (rng) { rng.max = String(Math.max(1, TOTAL)); rng.value = String(currentChapter); }
    var chLbl = $('psChapterLbl');
    var ch = data && data.chapters ? data.chapters[currentChapter - 1] : null;
    if (chLbl) chLbl.textContent = '第 ' + currentChapter + ' / ' + TOTAL + ' 章' + (ch && ch.label ? ' · ' + ch.label : '');
    var pctLbl = $('psPctLbl');
    if (pctLbl) pctLbl.textContent = pct + '%';
    var pPrev = $('psPrev'), pNext = $('psNext');
    if (pPrev) pPrev.disabled = currentChapter <= 1;
    if (pNext) pNext.disabled = currentChapter >= TOTAL;
  }

  function updatePager() {
    var info = $('pagerInfo');
    if (info) info.textContent = '第' + cnNum(currentChapter) + '章 · ' + data.chapters[currentChapter - 1].label;
    $('pPrev').disabled = currentChapter <= 1;
    $('pNext').disabled = currentChapter >= TOTAL;
    syncReadButtons(currentChapter);
    updateDwellScrollHint();
    updateMobileCtxBar();
    updateProgressUi();
  }

  // 沉浸底部顺序链接：封面 → 研读 → 第一章 → …… → 末章
  function updateFlowNav() {
    var prev = $('flowPrev'), next = $('flowNext'), info = $('flowInfo');
    if (!prev || !next || !info) return;
    var view = currentView();
    var n = currentChapter;
    var prevHref, nextHref, prevText, nextText, label;
    if (view === 'cover') {
      prevHref = '#cover'; prevText = '封面';
      nextHref = '#study'; nextText = '研读';
      label = '封面';
    } else if (view === 'study') {
      prevHref = '#cover'; prevText = '封面';
      nextHref = '#ch-1'; nextText = '第一章';
      label = '研读';
    } else {
      label = '第' + cnNum(n) + '章';
      if (n > 1) {
        prevHref = '#ch-' + (n - 1); prevText = '第' + cnNum(n - 1) + '章';
      } else {
        prevHref = '#study'; prevText = '研读';
      }
      if (n < TOTAL) {
        nextHref = '#ch-' + (n + 1); nextText = '第' + cnNum(n + 1) + '章';
      } else {
        nextHref = '#ch-' + n; nextText = '末章';
      }
    }
    prev.setAttribute('href', prevHref);
    next.setAttribute('href', nextHref);
    prev.textContent = '← ' + prevText;
    next.textContent = nextText + ' →';
    info.textContent = label;
    var prevBound = view === 'cover', nextBound = view === 'ch' && n >= TOTAL;
    prev.classList.toggle('flow-bound', prevBound);
    next.classList.toggle('flow-bound', nextBound);
    prev.setAttribute('aria-disabled', prevBound ? 'true' : 'false');
    next.setAttribute('aria-disabled', nextBound ? 'true' : 'false');
    prev.tabIndex = prevBound ? -1 : 0;
    next.tabIndex = nextBound ? -1 : 0;
  }

  function syncNav(view) {
    var map = { cover: ['homeBtn', 'bnHome'], study: ['studyBtn', 'bnStudy'], ch: ['readNavBtn', 'bnToday'] };
    for (var k in map) {
      for (var i = 0; i < map[k].length; i++) {
        var el = $(map[k][i]);
        if (el) el.classList.toggle('active', view === k);
      }
    }
    document.body.classList.toggle('view-chapter', view === 'ch');
    document.body.classList.toggle('view-cover', view === 'cover');
    document.body.classList.toggle('view-study', view === 'study');
  }

  // -------------------------------------------------------- cover sync ---
  function refreshCoverProgressOnly() {
    var chip = $('readChip');
    if (!chip) return;
    var r = readSet();
    var readCnt = countRead(r);
    var pct = TOTAL > 0 ? Math.round((readCnt / TOTAL) * 100) : 0;
    chip.textContent = '已读 ' + readCnt + ' / ' + TOTAL + ' 章 · ' + pct + '%';
    var bar = $('progressBar');
    if (bar) bar.style.width = pct + '%';
  }
  function refreshCover() {
    var last = parseInt(lsGet(LS_LAST) || '0', 10) || 0;
    var targetN = (last >= 1 && last <= TOTAL) ? last : 1;
    var c = data.chapters[targetN - 1];
    refreshCoverProgressOnly();
    $('todayLine').textContent = last > 0
      ? ('上次浏览至：第' + cnNum(targetN) + '章 · ' + (c ? c.label : ''))
      : ('从第一章「' + (c ? c.label : '') + '」启卷');
    $('resumeBtn').hidden = !(last > 1 && last <= TOTAL);
    $('resumeBtn').textContent = '继续阅读 · 第' + cnNum(last) + '章';
    $('jumpBtn').textContent = last > 1 ? '回到第一章' : '开始阅读';
    var ai = anshenIndex();
    var an = data.anshen && data.anshen.length ? data.anshen[ai] : '';
    $('anshenText').textContent = an || '开卷有益，径直读书。';
    $('tpAnshenText').textContent = $('anshenText').textContent;
  }

  function syncTocMarks() {
    var reads = readSet();
    var links = document.querySelectorAll('#tocList a');
    for (var i = 0; i < links.length; i++) {
      var n = parseInt(links[i].getAttribute('data-n'), 10);
      links[i].classList.toggle('read', !!reads[n]);
      links[i].classList.toggle('active', n === currentChapter && currentView() === 'ch');
      var dEl = links[i].querySelector('.d');
      if (dEl) dEl.textContent = reads[n] ? ('已读 · 第' + cnNum(n) + '章') : ('第' + cnNum(n) + '章');
    }
  }

  // --------------------------------------------------------- sharing -----
  // 系统分享面板（微信 / QQ / 微博等）优先；不支持或失败时退回复制文案
  function shareSocial(p) {
    var text = (p.text ? p.text + '\n' : '') + (p.url || '');
    if (navigator.share) {
      try {
        navigator.share({ title: p.title || '', text: p.text || '', url: p.url || '' }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          copyText(text, '已复制分享内容');
        });
        return;
      } catch (e) {}
    }
    copyText(text, '已复制分享内容');
  }

  function shareChapter(n) {
    var c = data.chapters[n - 1];
    if (!c) return;
    var first = stripTags(c.paras[0] || '');
    var snip = first.slice(0, 26);
    var title = '《' + data.meta.book + '》' + cnNum(n) + '·' + c.label;
    shareSocial({
      title: title,
      text: '「' + snip + '……」',
      url: location.origin + '/' + BOOK + '/#ch-' + n
    });
  }

  function openChapterBookmark(n) {
    if (!window.GuoxueBookmark) { toast('书签模块尚未载入'); return; }
    var c = data.chapters[n - 1];
    if (!c) return;
    var raw = stripTags((c.paras && c.paras[0]) || '');
    var m = raw.match(/^.{10,62}?[。！？；]/);
    var quote = m ? m[0] : raw.slice(0, 56);
    var r = c.reading || {};
    var guideLine = (r.guide && r.guide.oneLine) ? stripTags(r.guide.oneLine) : '';
    var ans = (data.anshen && data.anshen[n - 1]) ? stripTags(data.anshen[n - 1]) : '';
    window.GuoxueBookmark.open({
      quote: quote,
      bookName: data.meta.book,
      chapterLabel: c.label || c.title || ('第' + n + '章'),
      seal: c.seal || data.meta.favchar || '',
      note: ans || guideLine || '',
      url: location.origin + '/' + BOOK + '/#ch-' + n
    });
  }

  // --------------------------------------------------------- search ------
  function buildSearchIndex() {
    searchIndex = data.chapters.map(function (c) {
      var t = stripTags(c.paras.join(''));
      var yi = (c.panels.yi || []).map(function (r) { return stripTags(r.tr); }).join('');
      var extra = '';
      if (c.reading) {
        var r = normalizeReading(c);
        extra = (r.guide.oneLine || '')
          + r.paragraphs.map(function (p) { return p.translation + p.notes + p.insight + p.question; }).join('')
          + (r.deepDive.sections || []).map(function (s) { return s.title + (s.paras || []).join(''); }).join('')
          + r.commentaries.map(function (x) { return x.title + x.intro + (x.voices || []).map(function (v) { return v.quote + v.explanation; }).join(''); }).join('')
          + r.practice.map(function (p) { return p.question; }).join('');
      }
      return { n: c.n, label: c.label, text: t + yi + stripTags(extra) };
    });
  }

  function doSearch(q) {
    var res = $('searchResults');
    if (!q || q.length < 1) { res.classList.remove('open'); res.innerHTML = ''; return; }
    if (isSharded && !fullDataLoaded) {
      res.innerHTML = '<li class="empty">正在载入全书索引…</li>';
      res.classList.add('open');
      ensureFullData().then(function () { doSearch(q); }).catch(function () {
        res.innerHTML = '<li class="empty">索引载入失败，请稍后重试</li>';
      });
      return;
    }
    var hits = [];
    for (var i = 0; i < searchIndex.length && hits.length < 20; i++) {
      var idx = searchIndex[i].text.indexOf(q);
      if (idx >= 0) {
        var start = Math.max(0, idx - 12);
        hits.push({ n: searchIndex[i].n, label: searchIndex[i].label,
          snip: '…' + searchIndex[i].text.slice(start, idx + q.length + 24) + '…' });
      }
    }
    var html = hits.length
      ? hits.map(function (h) {
          return '<li data-n="' + h.n + '"><span class="sn-title">' + esc(h.label) + '</span>'
            + '<span class="sn-hit">' + esc(h.snip) + '</span></li>';
        }).join('')
      : '<li class="empty">未找到「' + esc(q) + '」</li>';
    res.innerHTML = html;
    res.classList.add('open');
  }

  // ------------------------------------------------- immersive nav ----
  var lastTapTime = 0, tapStart = null;
  function isMobileNav() { return window.matchMedia('(max-width:1023px)').matches; }
  // 仅在真正读到正文时收起导航：封面、目录、研读页保持常显
  function readingInView() {
    if (bodyClass('paged') && currentView() !== 'ch') return false;
    var arts = document.querySelectorAll('article.chapter');
    for (var i = 0; i < arts.length; i++) {
      var r = arts[i].getBoundingClientRect();
      if (r.top < window.innerHeight * 0.6 && r.bottom > 120) return true;
    }
    return false;
  }
  function canHideNav() {
    if (!isMobileNav()) return false;
    if (!readingInView()) return false;
    if (document.body.classList.contains('toc-open')) return false;
    var tp = $('toolsPanel');
    if (tp && tp.classList.contains('open')) return false;
    return true;
  }
  function showNav() {
    if (preserveImmersiveNav) return;
    document.body.classList.remove('nav-hidden');
  }
  function hideNav(force) {
    if (!canHideNav()) return;
    var nav = $('bottomNav');
    if (!force && nav && nav.contains(document.activeElement)) return;
    document.body.classList.add('nav-hidden');
  }
  function toggleNav() {
    if (!canHideNav()) return;
    if (document.body.classList.contains('nav-hidden')) showNav();
    else hideNav(true);
  }
  // ------------------------------------------------ glossary popover ---
  var glossScrollOrigin = 0;
  function closeGlossPop() {
    var pop = $('glossPop');
    if (pop) pop.hidden = true;
    if (glossActiveTerm) {
      glossActiveTerm.classList.remove('is-open');
      glossActiveTerm = null;
    }
  }
  function openGlossPop(btn) {
    var term = btn.getAttribute('data-term') || '';
    var art = btn.closest('article.chapter');
    var chN = art ? parseInt(art.getAttribute('data-chapter'), 10) : currentChapter;
    var ch = data && data.chapters ? data.chapters[chN - 1] : null;
    var def = (ch && ch._glossMap && ch._glossMap[term]) || '';
    if (!def) return;
    if (glossActiveTerm === btn && $('glossPop') && !$('glossPop').hidden) {
      closeGlossPop();
      return;
    }
    closeGlossPop();
    glossActiveTerm = btn;
    btn.classList.add('is-open');
    var pop = $('glossPop');
    $('gpTerm').textContent = term;
    $('gpBody').textContent = def;
    pop.hidden = false;
    glossScrollOrigin = window.scrollY;
    var rect = btn.getBoundingClientRect();
    var vw = window.innerWidth, vh = window.innerHeight;
    var pw = Math.min(320, vw - 24);
    pop.style.width = pw + 'px';
    var ph = pop.offsetHeight || 120;
    var left = Math.max(12, Math.min(vw - pw - 12, rect.left + rect.width / 2 - pw / 2));
    var top = rect.bottom + 8;
    if (top + ph > vh - 72) top = Math.max(12, rect.top - ph - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  // 主流阅读器交互：轻点边缘翻屏（沉浸态）、轻点正文显隐工具栏
  function onTapStart(e) {
    if (!isMobileNav() || e.button !== 0 || e.isPrimary === false) return;
    tapStart = { x: e.clientX, y: e.clientY, t: Date.now() };
  }
  function onTapEnd(e) {
    var s = tapStart;
    tapStart = null;
    if (!s || !isMobileNav()) return;
    if (Math.abs(e.clientX - s.x) > 10 || Math.abs(e.clientY - s.y) > 10) return;
    if (Date.now() - s.t > 320) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('a,button,summary,input,textarea,select,label,.bottom-nav,.nav-handle,.para-inline-bar,.para-src,.ch-map,.companion-panel,.compare-pane,.deep-modal,.sel-popover,.sent-seg,.gx-hl,.gx-term,.gloss-pop,.progress-sheet,.resume-bar')) return;
    var inRead = t.closest('article.chapter') || t.closest('.pager')
      || (document.body.classList.contains('view-chapter') && t.closest('.content'));
    if (!inRead) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).length) return;
    var now = Date.now();
    if (now - lastTapTime < 320) return;
    lastTapTime = now;
    // 沉浸或底栏隐藏时，轻点左右边缘柔和翻屏
    if (currentView() === 'ch' && (bodyClass('immersive') || bodyClass('nav-hidden'))) {
      var vw = window.innerWidth;
      var ratio = e.clientX / vw;
      if (ratio < 0.22) {
        window.scrollBy({ top: -Math.round(window.innerHeight * 0.82), behavior: 'smooth' });
        return;
      }
      if (ratio > 0.78) {
        window.scrollBy({ top: Math.round(window.innerHeight * 0.82), behavior: 'smooth' });
        return;
      }
    }
    toggleNav();
  }

  // ------------------------------------------------ swipe chapter switch -
  var swipeStart = null;
  function hasBlockingOverlay() {
    if (document.body.classList.contains('toc-open')) return true;
    if (document.body.classList.contains('companion-open')) return true;
    var tp = $('toolsPanel'); if (tp && tp.classList.contains('open')) return true;
    var ps = $('progressSheet'); if (ps && ps.classList.contains('open')) return true;
    var gp = $('glossPop'); if (gp && !gp.hidden) return true;
    return false;
  }
  function isInHorizontalScrollable(el) {
    var cur = el;
    while (cur && cur !== document.body) {
      if (cur.scrollWidth > cur.clientWidth + 6) {
        var ov = getComputedStyle(cur).overflowX;
        if (ov === 'auto' || ov === 'scroll') return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }
  function onTouchStartSwipe(e) {
    if (!isMobileNav() || !bodyClass('paged') || currentView() !== 'ch') return;
    if (!e.touches || e.touches.length !== 1) return;
    if (hasBlockingOverlay()) return;
    var t = e.target;
    if (t && t.closest && t.closest('input,textarea,select,.bottom-nav,.progress-sheet,.tools-panel,.sidebar,.companion-panel,.gloss-pop')) return;
    if (isInHorizontalScrollable(t)) return;
    var pt = e.touches[0];
    // 避开系统边缘返回手势区
    if (pt.clientX < 18 || pt.clientX > window.innerWidth - 18) return;
    swipeStart = { x: pt.clientX, y: pt.clientY, t: Date.now() };
  }
  function onTouchEndSwipe(e) {
    var s = swipeStart;
    swipeStart = null;
    if (!s || !isMobileNav() || !bodyClass('paged') || currentView() !== 'ch') return;
    if (!e.changedTouches || !e.changedTouches.length) return;
    if (hasBlockingOverlay()) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).length) return;
    var pt = e.changedTouches[0];
    var dx = pt.clientX - s.x;
    var dy = pt.clientY - s.y;
    var dt = Date.now() - s.t;
    if (dt > 560 || Math.abs(dx) < 68 || Math.abs(dx) < Math.abs(dy) * 1.65) return;
    if (dx < 0 && currentChapter < TOTAL) {
      showChapter(currentChapter + 1);
      location.hash = '#ch-' + currentChapter;
    } else if (dx > 0 && currentChapter > 1) {
      showChapter(currentChapter - 1);
      location.hash = '#ch-' + currentChapter;
    }
  }

  // ------------------------------------------------- scroll spy / misc ---
  var barRaf = null;
  function updateReadbar() {
    if (barRaf) return;
    barRaf = requestAnimationFrame(function () {
      barRaf = null;
      // 超长页面滚动超过约 1.5 屏后显示「回到顶部」箭头（分页/连续模式均走此函数）
      var bt = $('backtop');
      if (bt) bt.classList.toggle('show', window.scrollY > 600);
      var bar = $('readbar');
      if (!bar) return;
      var h = document.documentElement.scrollHeight - window.innerHeight;
      var p = h > 0 ? (window.scrollY / h) * 100 : 0;
      bar.style.width = Math.max(0, Math.min(100, p)) + '%';
    });
  }

  var spyRaf = null;
  function onScrollSpy() {
    updateReadbar();
    if (glossActiveTerm && Math.abs(window.scrollY - glossScrollOrigin) > 48) closeGlossPop();
    scheduleSaveCurrentPara();
    // 连续模式下封面 / 研读 / 章节同屏，不能按 active-view 判定；无章节在视口顶部时自然不进循环
    if (bodyClass('paged')) return;
    if (spyRaf) return;
    spyRaf = requestAnimationFrame(function () {
      spyRaf = null;
      var best = currentChapter, bestTop = -1e9;
      var arts = document.querySelectorAll('article.chapter');
      for (var i = 0; i < arts.length; i++) {
        var top = arts[i].getBoundingClientRect().top;
        if (top <= 140 && top > bestTop) { bestTop = top; best = parseInt(arts[i].getAttribute('data-chapter'), 10); }
      }
      if (best !== currentChapter) {
        currentChapter = best;
        dwellState.chapter = best;
        dwellState.maxScroll = computeChapterScrollRatio(best);
        lsSet(LS_LAST, String(best));
        try { localStorage.setItem(BOOK + '_last_at', new Date().toISOString()); } catch (e) {}
        syncTocMarks();
        syncReadButtons(best);
        updateDwellScrollHint();
        updateFlowNav();
        updateMobileCtxBar();
        scrollSidebarTo(best);
      } else if (currentView() === 'ch') {
        dwellState.maxScroll = Math.max(dwellState.maxScroll, computeChapterScrollRatio(currentChapter));
        maybeAutoMarkRead(currentChapter);
      }
    });
  }

  function scrollSidebarTo(n) {
    var a = document.querySelector('#tocList a[data-n="' + n + '"]');
    if (!a) return;
    // 宽屏下目录区独立滚动，窄屏整体滚动侧栏
    var box = document.querySelector('.toc-details');
    if (!box || box.scrollHeight <= box.clientHeight + 4) {
      box = document.querySelector('.sidebar');
    }
    if (!box) return;
    var ar = a.getBoundingClientRect(), br = box.getBoundingClientRect();
    var delta = (ar.top - br.top) - box.clientHeight / 2 + ar.height / 2;
    box.scrollTop = Math.max(0, box.scrollTop + delta);
  }

  function openToc(open) {
    if (open) showNav();
    document.body.classList.toggle('toc-open', open);
  }

  function isSidebarCollapsed() {
    return document.body.classList.contains('sb-collapsed');
  }

  function setSidebarCollapsed(collapsed, opts) {
    opts = opts || {};
    var next = !!collapsed;
    document.body.classList.toggle('sb-collapsed', next);
    if (opts.persist !== false) {
      lsSet(LS_SB, next ? '1' : '0');
    }
    var expandBtn = $('sbToggleBtn');
    if (expandBtn) {
      expandBtn.setAttribute('aria-expanded', next ? 'false' : 'true');
    }
    var collapseBtn = $('sbCollapseBtn');
    if (collapseBtn) {
      collapseBtn.setAttribute('aria-expanded', next ? 'false' : 'true');
    }
    if (opts.manual) {
      document.dispatchEvent(new CustomEvent('guoxue:sidebarmanual', { detail: { collapsed: next } }));
    }
  }

  function openTools(open) {
    if (open) { showNav(); openProgress(false); openToc(false); closeGlossPop(); }
    $('toolsPanel').classList.toggle('open', open);
    $('toolsMask').classList.toggle('open', open);
  }
  function openProgress(open) {
    var ps = $('progressSheet'), pm = $('progressMask'), btn = $('bnProgress');
    if (!ps || !pm) return;
    if (open) { showNav(); openTools(false); openToc(false); closeGlossPop(); updateProgressUi(); }
    ps.classList.toggle('open', open);
    pm.classList.toggle('open', open);
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  // ----------------------------------------------------------- look -----
  var PALS = [
    { id: 'e', name: '松烟朱印', c: '#9e2e26' },
    { id: 'a', name: '纸墨褐', c: '#7a4d2b' },
    { id: 'b', name: '朱砂', c: '#9c322b' },
    { id: 'c', name: '黛青', c: '#2a4f66' },
    { id: 'd', name: '竹绿', c: '#3c5f45' }
  ];

  /* 解析实际明暗：显式 light/dark 优先，未设置（跟随系统）时读 prefers-color-scheme */
  function resolveDark() {
    var v = lsGet(LS_THEME);
    if (v === 'dark') return true;
    if (v === 'light') return false;
    return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function applyLook() {
    var dark = resolveDark();
    var t = dark ? 'dark' : 'light';
    var pal = lsGet(LS_PAL) || 'e';
    // html 与 body 同步设置：palette.css 的组合选择器（data-pal + data-theme）才能命中
    var roots = [document.documentElement, document.body];
    for (var i = 0; i < roots.length; i++) {
      roots[i].setAttribute('data-theme', t);
      roots[i].setAttribute('data-pal', pal);
    }
    if (window.GuoxueAppearance) window.GuoxueAppearance.sync();
    var tb = $('themeBtn');
    if (tb) {
      tb.classList.toggle('active', dark);
      tb.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
    syncSwitch('themeBtn2', dark, '夜览', '日间');

    function palHtml(compact) {
      return PALS.map(function (p) {
        var on = p.id === pal;
        if (compact) {
          return '<button type="button" class="' + (on ? 'on' : '') + '" data-pal-id="' + p.id + '" role="menuitemradio" aria-checked="' + (on ? 'true' : 'false') + '">'
            + '<span class="dot" style="background:' + p.c + '"></span>' + p.name + '</button>';
        }
        return '<button type="button" class="pal-swatch' + (on ? ' on' : '') + '" data-pal-id="' + p.id + '" title="' + p.name + '" aria-label="配色 ' + p.name + '">'
          + '<span style="background:' + p.c + '"></span>' + p.name + '</button>';
      }).join('');
    }
    var host = $('palSwatches');
    if (host) host.innerHTML = palHtml(false);
    var menu = $('palMenuTop');
    if (menu) menu.innerHTML = palHtml(true);
  }
  function toggleTheme() {
    lsSet(LS_THEME, resolveDark() ? 'light' : 'dark');
    applyLook();
  }
  // 跟随系统（guoxue_theme 未设置）时，系统明暗切换后刷新正文与开关状态
  if (window.matchMedia) {
    var mqTheme = matchMedia('(prefers-color-scheme: dark)');
    var onThemeSchemeChange = function () { if (!lsGet(LS_THEME)) applyLook(); };
    if (mqTheme.addEventListener) mqTheme.addEventListener('change', onThemeSchemeChange);
    else if (mqTheme.addListener) mqTheme.addListener(onThemeSchemeChange);
  }
  function setPalFromClick(e) {
    var b = e.target.closest ? e.target.closest('.pal-swatch') : null;
    if (b) { lsSet(LS_PAL, b.getAttribute('data-pal-id')); applyLook(); }
  }
  function setPalFromMenu(e) {
    var b = e.target.closest ? e.target.closest('.pal-menu button[data-pal-id]') : null;
    if (!b) return;
    lsSet(LS_PAL, b.getAttribute('data-pal-id'));
    applyLook();
    var pick = $('palPickTop');
    if (pick) pick.removeAttribute('open');
  }

  function syncSwitch(id, on, onText, offText) {
    var b = $(id);
    if (!b) return;
    b.classList.toggle('on', !!on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    var t = b.querySelector('.tp-switch-txt');
    if (t) t.textContent = on ? onText : offText;
  }

  function applyPaged() {
    var paged = (lsGet(LS_PAGED) || 'paged') !== 'cont';
    document.body.classList.toggle('paged', paged);
    syncSwitch('modeBtn', paged, '分页', '连续');
    if (paged) {
      // 重建分页视图：当前 view 高亮
      var v = currentView();
      if (v === 'ch') setActiveView($('ch-' + currentChapter));
      else if (v === 'study') setActiveView($('study'));
      else setActiveView($('cover'));
    }
    if (!paged) {
      if (isSharded && !fullDataLoaded) {
        toast('正在展开全书连续阅读…', 1600);
        ensureFullData().then(function () {
          for (var i = 1; i <= TOTAL; i++) ensureChapter(i);
          setActiveView(null);
        });
      } else {
        for (var i = 1; i <= TOTAL; i++) ensureChapter(i);
        setActiveView(null);
      }
    }
  }

  function applyPy() {
    var on = (lsGet(LS_PY) || 'on') !== 'off';
    document.body.classList.toggle('no-py', !on);
    syncSwitch('pyBtn', on, '开', '关');
  }

  function applyGloss() {
    var on = (lsGet(LS_GLOSS) || 'on') !== 'off';
    document.body.classList.toggle('no-gloss', !on);
    if (!on) closeGlossPop();
    syncSwitch('glossBtn', on, '开', '关');
  }

  // 沉浸阅读：隐去导航外壳，只留当前正文；支持时同步进入浏览器全屏
  function applyFocus() {
    var on = lsGet(LS_FOCUS) === 'on';
    document.body.classList.toggle('immersive', on);
    var b = $('focusBtn');
    if (b) { b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    syncSwitch('focusBtn2', on, '开启', '关闭');
  }
  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function enterFullscreenSafe() {
    if (isFullscreen()) return;
    var el = document.documentElement;
    var fn = el && (el.requestFullscreen || el.webkitRequestFullscreen);
    if (typeof fn !== 'function') {
      toast('当前浏览器不支持全屏，已使用沉浸阅读');
      return;
    }
    try {
      var p = fn.call(el);
      if (p && typeof p.catch === 'function') {
        p.catch(function () { toast('当前浏览器不支持全屏，已使用沉浸阅读'); });
      }
    } catch (e) {
      toast('当前浏览器不支持全屏，已使用沉浸阅读');
    }
  }
  function exitFullscreenSafe() {
    if (!isFullscreen()) return;
    var fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (typeof fn !== 'function') return;
    try {
      var p = fn.call(document);
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }
  function onFullscreenChange() {
    // Esc 被浏览器截获、F11 或系统手势退出全屏时，同步收掉沉浸态；
    // 伴读面板自己使用全屏时不要误关阅读器沉浸态
    if (!isFullscreen() && lsGet(LS_FOCUS) === 'on' && !document.body.classList.contains('companion-open')) setFocus(false);
  }
  function setFocus(on, opts) {
    opts = opts || {};
    var next = !!on;
    lsSet(LS_FOCUS, next ? 'on' : 'off');
    applyFocus();
    if (next) {
      if (opts.requestFullscreen) enterFullscreenSafe();
    } else {
      exitFullscreenSafe();
    }
  }
  function toggleFocus(opts) {
    setFocus(lsGet(LS_FOCUS) !== 'on', opts);
  }

  // -------------------------------------------------------- export -------
  function exportSheng() {
    if (isSharded && !fullDataLoaded) {
      toast('正在汇总全书章节…', 1500);
      ensureFullData().then(exportSheng);
      return;
    }
    var store = shengStore();
    var lines = ['《' + data.meta.book + '》省察手记', '导出于 ' + dateStr(new Date()), ''];
    var count = 0;
    for (var i = 0; i < data.chapters.length; i++) {
      var c = data.chapters[i];
      var qs = c.reading
        ? normalizeReading(c).practice.map(function (p) { return p.question; })
        : (data.shengq[String(c.n)] || c.panels.sheng || []);
      var note = store[c.n] || '';
      if (!qs.length && !note) continue;
      count++;
      lines.push('—— 第' + cnNum(c.n) + '章 · ' + c.label + ' ——');
      for (var j = 0; j < qs.length; j++) lines.push('问：' + qs[j]);
      if (note) lines.push('记：' + note);
      lines.push('');
    }
    if (!count) { toast('还没有省察笔记'); return; }
    var blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = data.meta.book + '省察手记.txt';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    $('exportTip').textContent = '已导出 ' + count + ' 章的省察记录。';
  }

  // --------------------------------------------------------- books -------
  function renderTpBooks() {
    var host = $('tpBooks');
    if (!host) return;
    var html = '';
    for (var i = 0; i < books.length; i++) {
      var b = books[i];
      var cur = b.key === BOOK;
      html += (cur ? '<span class="tp-book cur">' : '<a class="tp-book" href="/' + esc(b.key) + '/">')
        + coverMarkup(b, { size: 'mini' })
        + '<span class="tb-text">'
        + '<span class="tb-name">' + esc(b.book) + '</span>'
        + '<span class="tb-tag">' + esc(cur ? '在读' : (b.tag || '')) + ' · ' + b.total + ' 章</span>'
        + '</span>'
        + (cur ? '</span>' : '</a>');
    }
    html += '<a class="hub-all" href="/">📚 返回 国学经典共读 首页 →</a>';
    host.innerHTML = html;
  }

  // --------------------------------------------------------- routing -----
  function route() {
    var h = location.hash || '#cover';
    var m = h.match(/^#ch-(\d+)(?:-p-(\d+))?$/);
    if (m) {
      var chNum = parseInt(m[1], 10);
      var pNum = (m[2] !== undefined) ? parseInt(m[2], 10) : undefined;
      showChapter(chNum, pNum !== undefined ? { para: pNum, skipRestore: true } : undefined);
    }
    else if (h === '#study') { showStudy(); }
    else if (h !== '#cover' && document.getElementById(h.slice(1))) {
      // 研读页内部锚点（#sishu-N 等）：留在研读页，由浏览器滚动
      if ($('study') && $('study').contains(document.getElementById(h.slice(1)))) {
        showStudy(false);
      }
    }
    else { showCover(); }
    syncTocMarks();
    updateFlowNav();
    scrollSidebarTo(currentChapter);
    preserveImmersiveNav = false;
  }

  // 沉浸顺序条：可拖拽到左右边缘停靠，停靠后由横向改为纵向排列
  function bindFlowDrag() {
    var nav = $('flowNav');
    if (!nav) return;
    var KEY = 'guoxue_flowdock';
    var st = null, dragging = false, mute = false;

    function dock(side) {
      nav.classList.add('dock-side');
      nav.classList.toggle('dock-left', side === 'left');
      nav.classList.toggle('dock-right', side === 'right');
      nav.style.transform = '';
      nav.style.top = '50%';
      nav.style.bottom = 'auto';
      nav.style.left = side === 'left' ? '8px' : 'auto';
      nav.style.right = side === 'right' ? '8px' : 'auto';
      lsSet(KEY, side);
    }

    function undock() {
      nav.classList.remove('dock-side', 'dock-left', 'dock-right', 'dragging');
      nav.style.transform = '';
      nav.style.top = '';
      nav.style.bottom = '';
      nav.style.left = '';
      nav.style.right = '';
      lsSet(KEY, '');
    }

    var saved = (lsGet(KEY) || '').split(':')[0];
    if (saved === 'left' || saved === 'right') dock(saved);

    nav.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var r = nav.getBoundingClientRect();
      st = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, id: e.pointerId };
    });

    document.addEventListener('pointermove', function (e) {
      if (!st || e.pointerId !== st.id) return;
      var dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!dragging) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        dragging = true;
        nav.classList.add('dragging');
        nav.classList.remove('dock-side', 'dock-left', 'dock-right');
        nav.style.transform = 'none';
        nav.style.right = 'auto';
        nav.style.bottom = 'auto';
        nav.style.left = st.left + 'px';
        nav.style.top = st.top + 'px';
      }
      var w = nav.offsetWidth, h = nav.offsetHeight;
      nav.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, st.left + dx)) + 'px';
      nav.style.top = Math.max(6, Math.min(window.innerHeight - h - 6, st.top + dy)) + 'px';
    });

    function endDrag(e) {
      if (!st || (e && e.pointerId !== st.id)) return;
      if (dragging) {
        var r = nav.getBoundingClientRect();
        var cx = r.left + r.width / 2;
        nav.classList.remove('dragging');
        nav.style.left = '';
        nav.style.right = '';
        nav.style.top = '';
        // 拖回中间区域：恢复底部水平居中；靠边则停靠并垂直居中
        if (Math.abs(cx - window.innerWidth / 2) < window.innerWidth * 0.18) {
          undock();
        } else {
          dock(cx < window.innerWidth / 2 ? 'left' : 'right');
        }
        mute = true;
        setTimeout(function () { mute = false; }, 400);
      }
      st = null;
      dragging = false;
    }

    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);

    nav.addEventListener('click', function (e) {
      if (mute) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  // ----------------------------------------------------------- bind ------
  function bind() {
    document.body.addEventListener('click', function (e) {
      var t = e.target;
      // 顶栏配色下拉：点击面板外部时收起
      var pick = $('palPickTop');
      if (pick && pick.open && !pick.contains(t)) pick.removeAttribute('open');
      // 句内难词点击弹出释义浮层
      var gt = t.closest ? t.closest('.gx-term') : null;
      if (gt) {
        e.stopPropagation();
        openGlossPop(gt);
        return;
      }
      if (glossActiveTerm && !t.closest('#glossPop')) closeGlossPop();
      var toggle = t.closest ? t.closest('.reading-toggle') : null;
      if (toggle) {
        var art = toggle.closest('.chapter');
        var show = toggle.getAttribute('aria-expanded') !== 'true';
        setChapterNotes(art, show);
        toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
        toggle.textContent = show ? '收起译注' : '显示译注';
        syncGlossBtn();
        return;
      }

      // tab 按钮
      var tab = t.closest ? t.closest('.tab-btn') : null;
      if (tab) {
        var art = tab.closest('.chapter');
        var btns = art.querySelectorAll('.tab-btn');
        for (var i = 0; i < btns.length; i++) btns[i].classList.remove('active');
        tab.classList.add('active');
        var pns = art.querySelectorAll('.panel');
        for (var j = 0; j < pns.length; j++) pns[j].classList.remove('active');
        var pn = art.querySelector('.panel[data-panel="' + tab.getAttribute('data-tab') + '"]');
        if (pn) pn.classList.add('active');
        return;
      }
      // 解读视角展开
      var jl = t.closest ? t.closest('.jlabel') : null;
      if (jl) {
        var row = jl.closest('.jrow');
        row.classList.toggle('jopen');
        jl.setAttribute('aria-expanded', row.classList.contains('jopen') ? 'true' : 'false');
        return;
      }
      // 通假字 toast
      var rj = t.closest ? t.closest('ruby.tj') : null;
      if (rj && rj.getAttribute('title')) { toast(rj.getAttribute('title'), 4200); return; }
      // 分享本章
      var sb = t.closest ? t.closest('.share-btn') : null;
      if (sb) { shareChapter(parseInt(sb.getAttribute('data-n'), 10)); return; }
      // 手动标为已读 / 取消已读
      var rtb = t.closest ? t.closest('.read-toggle-btn[data-n]') : null;
      if (rtb) { toggleRead(parseInt(rtb.getAttribute('data-n'), 10)); return; }
      // 目录 / 路由锚点：仅接管阅读器自身的路由
      var a = t.closest ? t.closest('a[href^="#"]') : null;
      if (a) {
        var href = a.getAttribute('href');
        if (/^#(ch-\d+|study|cover)$/.test(href)) {
          e.preventDefault();
          if (a.closest('#flowNav')) preserveImmersiveNav = true;
          openToc(false);
          location.hash = href;
        }
        return;
      }
    });

    var toggleCurrentGloss = function () {
      if (currentView() !== 'ch') {
        showChapter(currentChapter, { gloss: true });
        location.hash = '#ch-' + currentChapter;
        return;
      }
      var art = $('ch-' + currentChapter);
      if (!art) return;
      var rt = art.querySelector('.reading-toggle');
      if (rt) {
        rt.click();
        return;
      }
      var det = art.querySelector('details.det');
      if (det) {
        det.open = !det.open;
        if (det.open) det.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        syncGlossBtn();
      }
    };

    var map = {
      homeBtn: function () { location.hash = '#cover'; },
      studyBtn: function () { location.hash = '#study'; },
      readNavBtn: function () {
        var target = parseInt(lsGet(LS_LAST) || '1', 10) || 1;
        showChapter(target);
        location.hash = '#ch-' + target;
      },
      sbReadBtn: function () {
        openToc(false);
        var target = parseInt(lsGet(LS_LAST) || '1', 10) || 1;
        showChapter(target);
        location.hash = '#ch-' + target;
      },
      sbToolsBtn: function () { openToc(false); openTools(true); },
      bnToc: function () { openToc(true); },
      bnGloss: toggleCurrentGloss,
      bnProgress: function () {
        var ps = $('progressSheet');
        openProgress(!(ps && ps.classList.contains('open')));
      },
      bnCompanion: function () {
        openProgress(false);
        openTools(false);
        openToc(false);
        var btn = $('companionToggleBtn');
        if (btn) btn.click();
      },
      psClose: function () { openProgress(false); },
      progressMask: function () { openProgress(false); },
      psPrev: function () { openProgress(false); showChapter(currentChapter - 1); location.hash = '#ch-' + currentChapter; },
      psNext: function () { openProgress(false); showChapter(currentChapter + 1); location.hash = '#ch-' + currentChapter; },
      psToggleRead: function () { toggleRead(currentChapter); },
      psBookmark: function () { openProgress(false); openChapterBookmark(currentChapter); },
      psFocus: function () { openProgress(false); toggleFocus({ requestFullscreen: true }); },
      psStudy: function () { openProgress(false); location.hash = '#study'; },
      psTools: function () { openProgress(false); openTools(true); },
      gpClose: closeGlossPop,
      gpMore: function () {
        closeGlossPop();
        var art = $('ch-' + currentChapter);
        if (!art) return;
        var rt = art.querySelector('.reading-toggle');
        if (rt && rt.getAttribute('aria-expanded') !== 'true') rt.click();
        else {
          var det = art.querySelector('details.det');
          if (det) { det.open = true; det.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        }
      },
      resumeBarTop: function () {
        hideResumeBar();
        saveParaPos(currentChapter, 0);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      resumeBarClose: hideResumeBar,
      navHandle: function () {
        showNav();
        var b = $('bnToc');
        if (b) b.focus({ preventScroll: true });
      },
      toolsBtn: function () { openTools(true); },
      sbToggleBtn: function () { setSidebarCollapsed(false, { manual: true }); },
      sbCollapseBtn: function () { setSidebarCollapsed(true, { manual: true }); },
      toolsClose: function () { openTools(false); },
      toolsMask: function () { openTools(false); },
      tocBackdrop: function () { openToc(false); },
      themeBtn: toggleTheme,
      themeBtn2: toggleTheme,
      focusBtn: function () { toggleFocus({ requestFullscreen: true }); },
      focusBtn2: function () { toggleFocus({ requestFullscreen: true }); },
      flowExit: function () {
        if (bodyClass('immersive')) {
          toggleFocus();
          if (document.body.classList.contains('nav-hidden')) showNav();
        } else {
          showNav();
        }
      },
      palSwatches: setPalFromClick,
      palMenuTop: setPalFromMenu,
      resumeBtn: function () { var t = parseInt(lsGet(LS_LAST) || '1', 10) || 1; showChapter(t); location.hash = '#ch-' + t; },
      jumpBtn: function () { showChapter(1); location.hash = '#ch-1'; },
      anshenShare: function () {
        var el = $('anshenText');
        if (!el) return;
        shareSocial({
          title: '今日安心签 · ' + data.meta.book,
          text: el.textContent,
          url: location.origin + '/' + BOOK + '/#ch-' + (currentChapter || 1)
        });
      },
      shareAnshen: function () {
        var el = $('tpAnshenText');
        if (!el) return;
        shareSocial({
          title: '今日安心签 · ' + data.meta.book,
          text: el.textContent,
          url: location.origin + '/' + BOOK + '/#ch-' + (currentChapter || 1)
        });
      },
      exportSheng: exportSheng,
      backtop: function () { window.scrollTo({ top: 0, behavior: 'smooth' }); },
      pPrev: function () { showChapter(currentChapter - 1); location.hash = '#ch-' + currentChapter; },
      pNext: function () { showChapter(currentChapter + 1); location.hash = '#ch-' + currentChapter; },
      modeBtn: function () {
        lsSet(LS_PAGED, bodyClass('paged') ? 'cont' : 'paged');
        applyPaged();
        if (bodyClass('paged')) { location.hash = '#ch-' + currentChapter; route(); }
      },
      pyBtn: function () {
        lsSet(LS_PY, (lsGet(LS_PY) || 'on') === 'on' ? 'off' : 'on');
        applyPy();
      },
      glossBtn: function () {
        lsSet(LS_GLOSS, (lsGet(LS_GLOSS) || 'on') === 'on' ? 'off' : 'on');
        applyGloss();
      }
    };
    for (var k in map) {
      (function (id, fn) {
        var el = $(id);
        if (el) el.addEventListener('click', fn);
      })(k, map[k]);
    }

    // 搜索
    var si = $('searchInput');
    var timer = null;
    si.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { doSearch(si.value.trim()); }, 120);
    });
    $('searchResults').addEventListener('click', function (e) {
      var li = e.target.closest ? e.target.closest('li[data-n]') : null;
      if (!li) return;
      var n = parseInt(li.getAttribute('data-n'), 10);
      openToc(false);
      showChapter(n, { flash: !bodyClass('paged') });
      location.hash = '#ch-' + n;
    });

    // 进度条滑块交互
    var psRange = $('psRange');
    if (psRange) {
      psRange.addEventListener('input', function () {
        var n = parseInt(psRange.value, 10) || 1;
        var ch = data && data.chapters ? data.chapters[n - 1] : null;
        if ($('psChapterLbl')) $('psChapterLbl').textContent = '第 ' + n + ' / ' + TOTAL + ' 章' + (ch && ch.label ? ' · ' + ch.label : '');
        if ($('psPctLbl')) $('psPctLbl').textContent = Math.round((n / Math.max(1, TOTAL)) * 100) + '%';
      });
      psRange.addEventListener('change', function () {
        var n = parseInt(psRange.value, 10) || 1;
        openProgress(false);
        showChapter(n);
        location.hash = '#ch-' + n;
      });
    }

    // 键盘翻章 & Esc 兜底
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (glossActiveTerm) { closeGlossPop(); e.preventDefault(); e.stopImmediatePropagation(); return; }
        var ps = $('progressSheet');
        if (ps && ps.classList.contains('open')) { openProgress(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
        var tp = $('toolsPanel');
        if (tp && tp.classList.contains('open')) { openTools(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
        if (document.body.classList.contains('toc-open')) { openToc(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
        if (bodyClass('immersive')) { toggleFocus(); return; }
        return;
      }
      if (!bodyClass('paged') || currentView() !== 'ch') return;
      if (e.key === 'ArrowLeft') { showChapter(currentChapter - 1); location.hash = '#ch-' + currentChapter; }
      if (e.key === 'ArrowRight') { showChapter(currentChapter + 1); location.hash = '#ch-' + currentChapter; }
    });

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('scroll', onScrollSpy, { passive: true });
    window.addEventListener('hashchange', route);
    document.addEventListener('pointerdown', onTapStart, true);
    document.addEventListener('pointerup', onTapEnd, true);
    document.addEventListener('pointercancel', function () { tapStart = null; }, true);
    document.addEventListener('touchstart', onTouchStartSwipe, { passive: true });
    document.addEventListener('touchend', onTouchEndSwipe, { passive: true });
    document.addEventListener('touchcancel', function () { swipeStart = null; }, { passive: true });
    window.addEventListener('resize', function () {
      if (isMobileNav()) return;
      showNav();
      openProgress(false);
    });
    bindFlowDrag();
  }

  // ----------------------------------------------------------- boot ------
  function detectInitialChapter() {
    var m = (location.hash || '').match(/^#ch-(\d+)(?:-p-\d+)?$/);
    if (m) return parseInt(m[1], 10) || 1;
    var last = parseInt(lsGet(BOOK + '_last_v1') || '0', 10) || 0;
    return last > 0 ? last : 1;
  }

  function boot() {
    var initialN = detectInitialChapter();
    var initialShardPromise = fetch('/' + BOOK + '/chapters/ch-' + initialN + '.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
    var booksPromise = fetch(BOOKS_URL, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : []; })
      .catch(function () { return []; });

    fetch(MANIFEST_URL)
      .then(function (r) {
        if (!r.ok) throw new Error('manifest ' + r.status);
        return r.json();
      })
      .then(function (manifest) {
        isSharded = true;
        fullDataLoaded = false;
        return initialShardPromise.then(function (chData) {
          if (chData && manifest && Array.isArray(manifest.chapters)) {
            var idx = (chData.n || initialN) - 1;
            if (idx >= 0 && idx < manifest.chapters.length) {
              manifest.chapters[idx] = chData;
            }
          }
          return manifest;
        });
      })
      .catch(function () {
        // 无分片或请求失败时无缝回退整本 data.json
        isSharded = false;
        fullDataLoaded = true;
        return fetch(DATA_URL, { cache: 'no-cache' }).then(function (r) {
          if (!r.ok) throw new Error(r.status);
          return r.json();
        });
      })
      .then(function (d) {
        data = d;
        TOTAL = data.chapters.length;
        V = data.vars || {};
        initKeys();
        document.title = data.meta.title || (data.meta.book + ' · 共读');
        document.querySelector('#app').innerHTML = shellHtml();
        injectStudy();
        return booksPromise;
      })
      .then(function (bs) {
        books = bs || [];
        renderTpBooks();
        applyLook();
        applyPaged();
        applyPy();
        applyGloss();
        applyFocus();
        var savedSb = lsGet(LS_SB);
        setSidebarCollapsed(savedSb !== '0', { persist: false });
        buildSearchIndex();
        bind();
        refreshCover();
        applyLook();
        startDwellTracker();
        document.addEventListener('guoxue:sync-applied', function () {
          refreshCover();
          refreshShengInputs();
        });
        window.GuoxueReader = {
          getBookKey: function () { return BOOK; },
          getData: function () { return data; },
          getBooks: function () { return books; },
          getCurrentChapter: function () { return currentChapter; },
          ensureFullData: ensureFullData,
          showChapter: function (n, opts) { showChapter(n, opts); location.hash = '#ch-' + Math.min(Math.max(n, 1), TOTAL); },
          openToc: openToc,
          openTools: openTools,
          isSidebarCollapsed: isSidebarCollapsed,
          setSidebarCollapsed: setSidebarCollapsed,
          isFocusMode: function () { return bodyClass('immersive'); },
          isFullscreen: isFullscreen,
          enterFullscreen: enterFullscreenSafe,
          exitFullscreen: exitFullscreenSafe,
          toggleFocus: toggleFocus,
          cnNum: cnNum,
          stripTags: stripTags,
          toast: toast,
          normalizeReading: normalizeReading
        };
        document.dispatchEvent(new CustomEvent('guoxue:readerready', {
          detail: { book: BOOK, data: data, books: books }
        }));
        route();
        updateProgressUi();
        $('appLoading').style.display = 'none';
        $('app').style.display = 'block';
      })
      .catch(function (err) {
        var el = $('appLoading');
        el.classList.add('error');
        el.textContent = '数据加载失败：' + err.message + '（' + DATA_URL + '）';
      });
  }

  function injectStudy() {
    fetch(STUDY_URL, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.text() : ''; })
      .then(function (h) {
        var el = $('studyBody');
        if (!el) return;
        el.innerHTML = h;
        var head = el.querySelector('.study-head');
        if (head && !head.querySelector('.bc')) {
          head.insertAdjacentHTML('afterbegin', coverMarkup(currentBook(), { size: 'mini' }));
        }
      })
      .catch(function () {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else boot();
})();

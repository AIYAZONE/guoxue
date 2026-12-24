/* 国学经典共读 · 统一阅读器（数据驱动版）
 * 每本书一个 <book>/index.html 壳 + <book>/data.json 数据 + study.html 研读页。
 * 由 /shared/reader.css 提供全部样式。
 */
(function () {
  'use strict';

  var BOOK = document.body.getAttribute('data-book') || location.pathname.split('/')[1] || 'guoxue';
  var DATA_URL = '/' + BOOK + '/data.json';
  var BOOKS_URL = '/books.json';
  var STUDY_URL = '/' + BOOK + '/study.html';

  var data = null, books = [];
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
  var LS_START, LS_LAST, LS_SHENG, LS_READ, LS_PY, LS_THEME, LS_PAGED, LS_PAL, LS_FOCUS, LS_SB;

  function initKeys() {
    LS_START = lsKey('LS_KEY') || (BOOK + '_start_v1');
    LS_LAST = lsKey('LAST_KEY') || (BOOK + '_last_v1');
    LS_SHENG = lsKey('SHENG_KEY') || (BOOK + '_sheng_v1');
    LS_READ = BOOK + '_read_v1';
    LS_PY = BOOK + '_py';
    LS_PAGED = BOOK + '_paged';
    LS_FOCUS = BOOK + '_focus';
    LS_THEME = 'guoxue_theme';
    LS_PAL = 'guoxue_pal';
    LS_SB = 'guoxue_sb_collapsed';
  }

  function dayIndex() {
    var s = lsGet(LS_START) || dateStr(new Date());
    var diff = Math.round((parseDate(dateStr(new Date())) - parseDate(s)) / 86400000) + 1;
    return Math.min(Math.max(diff, 1), TOTAL);
  }

  function startDate() { return lsGet(LS_START) || dateStr(new Date()); }

  function readSet() {
    try { return JSON.parse(lsGet(LS_READ) || '{}'); } catch (e) { return {}; }
  }
  function markRead(n) {
    var r = readSet();
    if (!r[n]) { r[n] = 1; lsSet(LS_READ, JSON.stringify(r)); }
    syncTocMarks();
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
      + '          <div class="sb-meta">共' + esc(cnNum(TOTAL)) + '章 · 一天一章</div>'
      + '        </div>'
      + '      </div>'
      + '      <button class="sb-icon-btn sb-collapse-btn" id="sbCollapseBtn" type="button" title="收起目录" aria-label="收起目录">'
      + '        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9.5" y1="4" x2="9.5" y2="20"/><path d="M15.5 9.5L13 12l2.5 2.5"/></svg>'
      + '      </button>'
      + '    </div>'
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
      + '  <div class="sidebar-foot">' + (m.sidebar_foot || '') + '</div>'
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
      + '      <button class="btn nav-btn" id="todayBtn" title="跳到今日共读">今日</button>'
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
      + '  <nav class="bottom-nav" id="bottomNav">'
      + '    <button class="bn-item" id="bnSiteHome"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg><span class="bn-lbl">首页</span></button>'
      + '    <button class="bn-item" id="bnToc"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="14" y2="18"/></svg><span class="bn-lbl">目录</span></button>'
      + '    <button class="bn-item" id="bnHome"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/></svg><span class="bn-lbl">封面</span></button>'
      + '    <button class="bn-item" id="bnStudy"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg><span class="bn-lbl">研读</span></button>'
      + '    <button class="bn-item" id="bnToday"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg><span class="bn-lbl">今日</span></button>'
      + '    <button class="bn-item" id="bnTools"><svg class="bn-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.2" fill="var(--paper)"/><circle cx="15" cy="17" r="2.2" fill="var(--paper)"/></svg><span class="bn-lbl">工具</span></button>'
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
      + '    </nav>'
      + '  </div>'
      + '</div></div>'
      + '<div class="tools-mask" id="toolsMask"></div>'
      + '<div class="tools-panel" id="toolsPanel" role="dialog" aria-label="工具箱">'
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
      + '    <button class="btn block" id="exportSheng" type="button">导出我的' + esc(cnNum(TOTAL)) + '天自省</button>'
      + '    <div class="tp-note">本地优先保存；登录后可多端同步，未登录数据只留在本机。</div>'
      + '    <div class="tp-note" id="exportTip"></div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">阅读设置</div>'
      + '    <div class="tp-row"><span class="tp-label">疑难字注音<small>开：显示拼音 · 关：隐藏</small></span>'
      + '      <button class="tp-switch" id="pyBtn" type="button" role="switch" aria-checked="true" aria-label="疑难字注音"><span class="tp-switch-txt">开</span><i></i></button></div>'
      + '    <div class="tp-row desk-hide"><span class="tp-label">夜间模式<small>开：夜览 · 关：日间</small></span>'
      + '      <button class="tp-switch" id="themeBtn2" type="button" role="switch" aria-checked="false" aria-label="夜间模式"><span class="tp-switch-txt">日间</span><i></i></button></div>'
      + '    <div class="tp-row tp-col desk-hide"><span>主题配色</span><div class="pal-swatches" id="palSwatches"></div></div>'
      + '    <div class="tp-row"><span class="tp-label">分页阅读<small>开：分页 · 关：连续</small></span>'
      + '      <button class="tp-switch" id="modeBtn" type="button" role="switch" aria-checked="true" aria-label="分页阅读"><span class="tp-switch-txt">分页</span><i></i></button></div>'
      + '    <div class="tp-row desk-hide"><span class="tp-label">沉浸阅读<small>开：只留正文 · 关：显示完整</small></span>'
      + '      <button class="tp-switch" id="focusBtn2" type="button" role="switch" aria-checked="false" aria-label="沉浸阅读"><span class="tp-switch-txt">关闭</span><i></i></button></div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">共读设置</div>'
      + '    <div class="tp-row"><span>开始日期</span><input type="date" id="startDate" class="tp-date"></div>'
      + '    <div class="tp-note">改日期自动跳到对应章节</div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">今日安心签</div>'
      + '    <div class="tp-anshen" id="tpAnshenText"></div>'
      + '    <button class="btn block ghost" id="shareAnshen" type="button">分享这句</button></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">应用安装</div>'
      + '    <div class="tp-row"><span>国学共读 APP</span><button class="btn ghost" type="button" data-pwa-install>安装 <span class="pwa-app-suffix">APP</span></button></div>'
      + '    <div class="tp-note" data-pwa-note>安装后可从主屏幕打开，并支持离线阅读。</div></div>'
      + '  <div class="tp-sec"><div class="tp-sec-t">更多经典</div><div class="tp-books" id="tpBooks"></div></div>'
      + '</div>'
      + '<button class="backtop" id="backtop" title="回到顶部">↑</button>'
      + '<div class="toast" id="toast"></div>';
  }

  function cnNum(n) { return CN[n - 1] || String(n); }

  function tocHtml() {
    var s = lsGet(LS_START) || dateStr(new Date());
    var html = '';
    for (var i = 0; i < data.chapters.length; i++) {
      var c = data.chapters[i];
      var d = addDays(s, c.n - 1);
      html += '<li><a href="#ch-' + c.n + '" data-n="' + c.n + '">'
        + '<span class="seal">' + esc(c.seal || cnNum(c.n)) + '</span>'
        + '<span class="t">' + esc(c.label) + '</span>'
        + '<span class="d">第' + c.n + '天 · ' + mdStr(d) + '</span></a></li>';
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
      + '  <div class="plan-head"><h2>今日共读</h2><span class="chip" id="dayChip"></span></div>'
      + '  <div class="plan-body">'
      + '    <p class="today-line" id="todayLine"></p>'
      + '    <div class="progress"><i id="progressBar"></i></div>'
      + '    <div class="plan-actions">'
      + '      <span class="plan-date">开始日期：<b id="planDateLabel"></b></span>'
      + '      <span class="hint">在「工具箱 · 共读设置」中修改</span>'
      + '      <span class="spacer"></span>'
      + '      <button class="btn" id="resumeBtn" hidden>继续阅读</button>'
      + '      <button class="btn" id="jumpBtn">跳到本章</button>'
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

  function chapterHtml(c) {
    var m = data.meta;
    var h = '<article class="chapter view" data-view="ch" id="ch-' + c.n + '" data-chapter="' + c.n + '">'
      + '<div class="ch-head">'
      + '<span class="seal seal-lg">' + esc(c.seal || cnNum(c.n)) + '</span>'
      + '<div class="ch-title"><h2>' + esc(c.label || c.title || ('第' + c.n + '章')) + '</h2></div>'
      + '<span class="spacer"></span>'
      + '<button class="btn ghost share-btn" data-n="' + c.n + '">分享本章</button>'
      + '</div>'
      + '<div class="ch-map-slot" data-ch-map="' + c.n + '"></div>'
      + (c.reading ? readingTextHtml(c) : '<div class="ch-text">' + c.paras.map(function (t, i) { return '<div class="reading-paragraph" data-para-idx="' + i + '" data-book="' + esc(BOOK) + '" data-ch="' + c.n + '"><p class="para-src">' + t + '</p></div>'; }).join('') + '</div>');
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

  function ensureChapter(n) {
    if (rendered[n]) return;
    var c = data.chapters[n - 1];
    if (!c) return;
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
    document.dispatchEvent(new CustomEvent('guoxue:viewchange', { detail: { view: 'study', book: BOOK } }));
  }

  function showChapter(n, opts) {
    opts = opts || {};
    n = Math.min(Math.max(n, 1), TOTAL);
    currentChapter = n;
    lsSet(LS_LAST, String(n));
    try { localStorage.setItem(BOOK + '_last_at', new Date().toISOString()); } catch (e) {}
    markRead(n);
    ensureChapter(n);
    syncNav('ch');
    showNav();
    updateMobileCtxBar();
    var el = $('ch-' + n);
    if (bodyClass('paged')) {
      setActiveView(el);
      updatePager();
      window.scrollTo(0, 0);
    } else {
      var y = el.getBoundingClientRect().top + window.scrollY - 12;
      window.scrollTo(0, Math.max(0, y));
      if (opts.flash) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    }
    document.dispatchEvent(new CustomEvent('guoxue:viewchange', {
      detail: { view: 'ch', book: BOOK, chapter: n, chapterData: data.chapters[n - 1] }
    }));
  }

  function updateMobileCtxBar() {
    var el = $('mobileCtxCh');
    if (!el || !data || !data.chapters) return;
    var ch = data.chapters[currentChapter - 1];
    el.textContent = ch ? ('第' + cnNum(currentChapter) + '章 · ' + (ch.label || '')) : '';
  }

  function updatePager() {
    var info = $('pagerInfo');
    if (info) info.textContent = '第' + cnNum(currentChapter) + '章 · ' + data.chapters[currentChapter - 1].label;
    $('pPrev').disabled = currentChapter <= 1;
    $('pNext').disabled = currentChapter >= TOTAL;
    updateMobileCtxBar();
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
    var ids = { homeBtn: 0, studyBtn: 0, todayBtn: 0, bnHome: 0, bnStudy: 0, bnToday: 0 };
    var map = { cover: ['homeBtn', 'bnHome'], study: ['studyBtn', 'bnStudy'], ch: ['todayBtn', 'bnToday'] };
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
  function refreshCover() {
    var d = dayIndex();
    var c = data.chapters[d - 1];
    $('dayChip').textContent = '第 ' + d + ' / ' + TOTAL + ' 天';
    $('todayLine').textContent = '第' + cnNum(d) + '章 · ' + c.label;
    $('progressBar').style.width = Math.round(d / TOTAL * 100) + '%';
    $('planDateLabel').textContent = startDate();
    var last = parseInt(lsGet(LS_LAST) || '0', 10) || 0;
    $('resumeBtn').hidden = !(last > 1 && last <= TOTAL);
    $('resumeBtn').textContent = '继续阅读 · 第' + cnNum(last) + '章';
    var an = data.anshen && data.anshen.length ? data.anshen[Math.min(d, data.anshen.length) - 1] : '';
    $('anshenText').textContent = an || '今日无安心签，径直读书。';
    $('tpAnshenText').textContent = $('anshenText').textContent;
  }

  function refreshTocDates() {
    var s = startDate();
    var links = document.querySelectorAll('#tocList a .d');
    for (var i = 0; i < links.length; i++) {
      var n = i + 1;
      links[i].textContent = '第' + n + '天 · ' + mdStr(addDays(s, n - 1));
    }
  }

  function syncTocMarks() {
    var reads = readSet();
    var today = dayIndex();
    var links = document.querySelectorAll('#tocList a');
    for (var i = 0; i < links.length; i++) {
      var n = parseInt(links[i].getAttribute('data-n'), 10);
      links[i].classList.toggle('read', !!reads[n]);
      links[i].classList.toggle('today', n === today);
      links[i].classList.toggle('active', n === currentChapter && currentView() === 'ch');
    }
  }

  // --------------------------------------------------------- sharing -----
  function shareChapter(n) {
    var c = data.chapters[n - 1];
    var first = stripTags(c.paras[0] || '');
    var snip = first.slice(0, 26);
    var url = location.origin + location.pathname + '#ch-' + n;
    copyText('《' + data.meta.book + '》' + cnNum(n) + '·' + c.label + '\n「' + snip + '……」\n' + url,
      '已复制本章分享链接');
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
  // 主流阅读器交互：轻点正文进入/离开沉浸，滑动仅作辅助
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
    if (t.closest('a,button,summary,input,textarea,select,label,.bottom-nav,.nav-handle,.para-inline-bar,.para-src,.ch-map,.companion-panel,.compare-pane,.deep-modal,.sel-popover,.sent-seg,.gx-hl')) return;
    // 章节视图下整块内容区都可轻点收展，避免翻页条收起后底部出现点不动的死区
    var inRead = t.closest('article.chapter') || t.closest('.pager')
      || (document.body.classList.contains('view-chapter') && t.closest('.content'));
    if (!inRead) return;
    var sel = window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).length) return;
    var now = Date.now();
    if (now - lastTapTime < 320) return;
    lastTapTime = now;
    toggleNav();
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
        lsSet(LS_LAST, String(best));
        try { localStorage.setItem(BOOK + '_last_at', new Date().toISOString()); } catch (e) {}
        markRead(best);
        syncTocMarks();
        updateFlowNav();
        updateMobileCtxBar();
        scrollSidebarTo(best);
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
    if (open) showNav();
    $('toolsPanel').classList.toggle('open', open);
    $('toolsMask').classList.toggle('open', open);
  }

  // ----------------------------------------------------------- look -----
  var PALS = [
    { id: 'a', name: '纸墨', c: '#8b5e3c' },
    { id: 'b', name: '朱砂', c: '#9e3b32' },
    { id: 'c', name: '黛青', c: '#33566e' },
    { id: 'd', name: '竹绿', c: '#47694f' },
    { id: 'e', name: '赭红', c: '#8d4a34' }
  ];

  function applyLook() {
    var t = lsGet(LS_THEME) || 'light';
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
      var dark = t === 'dark';
      tb.classList.toggle('active', dark);
      tb.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
    syncSwitch('themeBtn2', t === 'dark', '夜览', '日间');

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
    lsSet(LS_THEME, (lsGet(LS_THEME) || 'light') === 'dark' ? 'light' : 'dark');
    applyLook();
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
      // 连续模式：渲染全部章节
      for (var i = 1; i <= TOTAL; i++) ensureChapter(i);
      setActiveView(null);
    }
  }

  function applyPy() {
    var on = (lsGet(LS_PY) || 'on') !== 'off';
    document.body.classList.toggle('no-py', !on);
    syncSwitch('pyBtn', on, '开', '关');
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
    var store = shengStore();
    var lines = ['《' + data.meta.book + '》我的 ' + TOTAL + ' 天自省', '导出于 ' + dateStr(new Date()), ''];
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
    a.download = data.meta.book + '自省笔记.txt';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    $('exportTip').textContent = '已导出 ' + count + ' 天的笔记。';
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
    var m = h.match(/^#ch-(\d+)$/);
    if (m) { showChapter(parseInt(m[1], 10)); }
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
      var toggle = t.closest ? t.closest('.reading-toggle') : null;
      if (toggle) {
        var art = toggle.closest('.chapter');
        var show = toggle.getAttribute('aria-expanded') !== 'true';
        setChapterNotes(art, show);
        toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
        toggle.textContent = show ? '收起译注' : '显示译注';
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

    var map = {
      homeBtn: function () { location.hash = '#cover'; },
      bnSiteHome: function () { location.href = '/'; },
      bnHome: function () { location.hash = '#cover'; },
      studyBtn: function () { location.hash = '#study'; },
      bnStudy: function () { location.hash = '#study'; },
      todayBtn: function () { showChapter(dayIndex()); location.hash = '#ch-' + dayIndex(); },
      bnToday: function () { showChapter(dayIndex()); location.hash = '#ch-' + dayIndex(); },
      bnToc: function () { openToc(true); },
      bnTools: function () { openTools(true); },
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
      resumeBtn: function () { showChapter(parseInt(lsGet(LS_LAST) || '1', 10) || 1); location.hash = '#ch-' + (parseInt(lsGet(LS_LAST) || '1', 10) || 1); },
      jumpBtn: function () { showChapter(dayIndex()); location.hash = '#ch-' + dayIndex(); },
      anshenShare: function () {
        copyText($('anshenText').textContent + '\n' + location.origin + location.pathname + '#ch-' + dayIndex(), '已复制安心签');
      },
      shareAnshen: function () {
        copyText($('tpAnshenText').textContent + '\n' + location.origin + location.pathname + '#ch-' + dayIndex(), '已复制安心签');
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
      }
    };
    for (var k in map) {
      (function (id, fn) {
        var el = $(id);
        if (el) el.addEventListener('click', fn);
      })(k, map[k]);
    }

    // 开始日期
    var sd = $('startDate');
    sd.value = startDate();
    sd.addEventListener('change', function () {
      if (!sd.value) return;
      lsSet(LS_START, sd.value);
      refreshTocDates();
      refreshCover();
      syncTocMarks();
      showChapter(dayIndex());
      location.hash = '#ch-' + dayIndex();
      toast('共读从 ' + sd.value + ' 开始');
    });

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

    // 键盘翻章 & Esc 兜底
    document.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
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
    window.addEventListener('resize', function () {
      if (isMobileNav()) return;
      showNav();
    });
    bindFlowDrag();
  }

  // ----------------------------------------------------------- boot ------
  function boot() {
    fetch(DATA_URL, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) {
        data = d;
        TOTAL = data.chapters.length;
        V = data.vars || {};
        initKeys();
        document.title = data.meta.title || (data.meta.book + ' · 共读');
        document.querySelector('#app').innerHTML = shellHtml();
        injectStudy();
        return fetch(BOOKS_URL, { cache: 'no-cache' }).then(function (r) { return r.json(); }).catch(function () { return []; });
      })
      .then(function (bs) {
        books = bs || [];
        renderTpBooks();
        applyLook();
        applyPaged();
        applyPy();
        applyFocus();
        var savedSb = lsGet(LS_SB);
        setSidebarCollapsed(savedSb !== '0', { persist: false });
        refreshTocDates();
        buildSearchIndex();
        bind();
        refreshCover();   // 工具箱里的安心签/封面信息随时可用
        applyLook();
        // 云端同步应用后：刷新封面进度与已渲染章节的省察输入区
        document.addEventListener('guoxue:sync-applied', function () {
          refreshCover();
          refreshShengInputs();
        });
        window.GuoxueReader = {
          getBookKey: function () { return BOOK; },
          getData: function () { return data; },
          getBooks: function () { return books; },
          getCurrentChapter: function () { return currentChapter; },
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

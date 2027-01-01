/* 国学经典共读 · 统一专题页控制器
 * - 左栏 13 个母题索引，右侧实时经文清单与书目筛选
 * - 命中路线主题的母题，在详情给出「按学习路线顺序精读」入口
 * - 支持 ?topic=<id> 深链与精确跳读至原书原段
 */
(function () {
  'use strict';

  var LS_JUMP = 'guoxue_deep_jump_v1';
  var PALS = [
    { id: 'e', name: '松烟朱印', c: '#9e2e26' },
    { id: 'a', name: '纸墨褐', c: '#7a4d2b' },
    { id: 'b', name: '朱砂', c: '#9c322b' },
    { id: 'c', name: '黛青', c: '#2a4f66' },
    { id: 'd', name: '竹绿', c: '#3c5f45' }
  ];

  // 命中学习路线的母题：给出按序精读入口（标题与 learning-routes.js 对应路线一致）
  var TOPIC_ROUTE = {
    zhiren: '观人识微格局',
    yongshi: '审势权变处世',
    zhizhi: '修心定静安顿',
    daode: '返本归真 · 道德经精读'
  };

  var state = {
    index: null,
    bookNameMap: {},
    selectedId: '',
    bookFilter: 'all',
    showAll: false,
    detailSeq: 0,
    passageCache: {}
  };

  function $(id) { return document.getElementById(id); }

  // 轻量索引不含段落正文，专题清单按 concept.passageIds 按需拉取
  function fetchPassages(ids) {
    if (!ids || !ids.length) return Promise.resolve([]);
    return fetch('/api/cross-index?ids=' + encodeURIComponent(ids.join(',')))
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { return (d && d.passages) || []; })
      .catch(function () { return []; });
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function initAppearanceControls() {
    function getPal() { try { return localStorage.getItem('guoxue_pal') || 'e'; } catch (e) { return 'e'; } }
    function renderPal() {
      var menu = $('palMenu');
      if (!menu) return;
      var cur = getPal();
      var themePart = window.GuoxueAppearance && window.GuoxueAppearance.themeMenuHtml
        ? window.GuoxueAppearance.themeMenuHtml() : '';
      menu.innerHTML = themePart + '<div class="site-pal-group">配色</div>' + PALS.map(function (p) {
        return '<button type="button" data-pal-id="' + p.id + '" class="' + (p.id === cur ? 'on' : '') + '">'
          + '<span class="dot" style="background:' + p.c + '"></span>' + p.name + '</button>';
      }).join('');
    }
    function apply(t) {
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.setAttribute('data-pal', getPal());
      if (window.GuoxueAppearance) window.GuoxueAppearance.sync();
      var b = $('themeBtn');
      if (b) b.textContent = t === 'dark' ? '日间' : '夜览';
      renderPal();
    }
    function applyFromStore() {
      var A = window.GuoxueAppearance;
      var dark = A && A.isDark ? A.isDark() : (document.documentElement.getAttribute('data-theme') === 'dark');
      apply(dark ? 'dark' : 'light');
    }
    var tb = $('themeBtn');
    if (tb) tb.addEventListener('click', function () {
      var A = window.GuoxueAppearance;
      if (A && A.setTheme) { A.setTheme(A.isDark() ? 'light' : 'dark'); return; }
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('guoxue_theme', cur); } catch (e) {}
      if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty('guoxue_theme');
      apply(cur);
    });
    var pm = $('palMenu');
    if (pm) pm.addEventListener('click', function (e) {
      if (window.GuoxueAppearance && window.GuoxueAppearance.themeMenuClick && window.GuoxueAppearance.themeMenuClick(e)) {
        var pickT = $('palPick');
        if (pickT) pickT.removeAttribute('open');
        return;
      }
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
    });
    document.addEventListener('guoxue:themechange', applyFromStore);
    applyFromStore();
  }

  function conceptById(id) {
    var list = (state.index && state.index.concepts) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return list[0] || null;
  }

  function syncUrl(topicId) {
    try {
      var url = new URL(location.href);
      if (topicId) url.searchParams.set('topic', topicId);
      else url.searchParams.delete('topic');
      history.replaceState(null, '', url.pathname + url.search);
    } catch (e) {}
  }

  function jumpToPassage(bookKey, chN, paraIndex) {
    try {
      sessionStorage.setItem(LS_JUMP, JSON.stringify({
        bookKey: bookKey,
        chapterN: Number(chN) || 1,
        paraIndex: Number(paraIndex) || 0,
        tab: ''
      }));
    } catch (e) {}
    location.href = '/' + encodeURIComponent(bookKey) + '/#ch-' + (Number(chN) || 1);
  }

  function renderNav() {
    var nav = $('topicsNav');
    if (!nav || !state.index) return;
    var concepts = state.index.concepts || [];

    var conceptsHtml = concepts.map(function (c) {
      var active = c.id === state.selectedId;
      var cnt = (c.count != null ? c.count : (c.passageIds || []).length);
      return '<button type="button" class="tp-item' + (active ? ' is-active' : '') + '" data-topic-id="' + esc(c.id) + '">'
        + '  <span class="tp-item-main">'
        + '    <span class="tp-item-name">' + esc(c.name) + '</span>'
        + '    <span class="tp-item-sub">' + esc(c.category) + '</span>'
        + '  </span>'
        + '  <span class="tp-item-count">' + cnt + '</span>'
        + '</button>';
    }).join('');

    nav.innerHTML = '<div class="tp-group">'
      + '  <div class="tp-group-title">全部母题索引</div>'
      + '  <div class="tp-group-list">' + conceptsHtml + '</div>'
      + '</div>';
  }

  function renderDetail() {
    var root = $('topicsDetail');
    if (!root || !state.index) return;
    var mySeq = ++state.detailSeq;
    var cur = conceptById(state.selectedId);
    if (!cur) {
      root.innerHTML = '<div class="topics-empty">暂无可展示的专题内容。</div>';
      return;
    }
    if (state.passageCache[cur.id]) {
      renderDetailHtml(cur, state.passageCache[cur.id]);
      return;
    }
    root.innerHTML = '<div class="topics-empty">正在加载「' + esc(cur.name) + '」相关原文…</div>';
    fetchPassages((cur.passageIds || []).slice()).then(function (hits) {
      if (mySeq !== state.detailSeq) return;
      state.passageCache[cur.id] = hits;
      renderDetailHtml(cur, hits);
    });
  }

  function renderDetailHtml(cur, allHits) {
    var root = $('topicsDetail');
    if (!root) return;

    // 涉及书目（保持 books.json 顺序）
    var bookSet = {};
    allHits.forEach(function (p) { bookSet[p.bookKey] = true; });
    var bookKeys = (cur.books || []).filter(function (bk) { return !!bookSet[bk]; });
    if (state.bookFilter !== 'all' && !bookSet[state.bookFilter]) state.bookFilter = 'all';

    var filtered = state.bookFilter === 'all'
      ? allHits
      : allHits.filter(function (p) { return p.bookKey === state.bookFilter; });

    var LIMIT = state.showAll ? filtered.length : 12;
    var visible = filtered.slice(0, LIMIT);
    var hasMore = filtered.length > LIMIT;

    var bookNamesText = bookKeys.map(function (bk) { return state.bookNameMap[bk] || bk; }).join(' · ');

    var filterHtml = '<button type="button" class="tp-filter-btn' + (state.bookFilter === 'all' ? ' is-active' : '') + '" data-book-filter="all">全部典籍</button>'
      + bookKeys.map(function (bk) {
        return '<button type="button" class="tp-filter-btn' + (state.bookFilter === bk ? ' is-active' : '') + '" data-book-filter="' + esc(bk) + '">'
          + esc(state.bookNameMap[bk] || bk) + '</button>';
      }).join('');

    var rtTitle = TOPIC_ROUTE[cur.id];
    var routeStrip = rtTitle
      ? '<div class="tp-route-strip">'
        + '  <div class="tp-route-meta"><span>学习路线</span>' + esc(rtTitle) + ' · 按序精读</div>'
        + '  <a class="ws-btn" href="/routes">查看路线 →</a>'
        + '</div>'
      : '';

    var listHtml = visible.length
      ? visible.map(function (p) {
        var metaRight = '第 ' + (p.paraIndex + 1) + ' 段';
        return '<article class="tp-passage">'
          + '  <div class="tp-p-meta">'
          + '    <span class="tp-p-loc">《' + esc(p.bookName) + '》 · ' + esc(p.chapterLabel) + '</span>'
          + '    <span>' + esc(metaRight) + '</span>'
          + '  </div>'
          + '  <div class="tp-p-text">' + esc(p.text) + '</div>'
          + ((p.insight || p.translation) ? (
            '<div class="tp-p-notes">'
            + (p.insight ? '<p class="tp-p-note"><strong>要义</strong>' + esc(p.insight) + '</p>' : '')
            + (p.translation ? '<p class="tp-p-note"><strong>译文</strong>' + esc(p.translation) + '</p>' : '')
            + '</div>'
          ) : '')
          + '  <div class="tp-p-actions">'
          + '    <button type="button" class="ws-text-action is-primary" data-jump-passage="' + esc(p.bookKey) + ':' + p.chapterN + ':' + p.paraIndex + '">前往阅读 →</button>'
          + '  </div>'
          + '</article>';
      }).join('')
      : '<div class="topics-empty">当前筛选书目下暂无相关原文。</div>';

    var moreHtml = hasMore
      ? '<div style="padding-top:12px"><button type="button" class="ws-btn ghost" id="tpShowMoreBtn">展开其余 ' + (filtered.length - LIMIT) + ' 处原文</button></div>'
      : '';

    root.innerHTML = ''
      + '<header class="tp-head">'
      + '  <div class="tp-kicker">' + esc(cur.category) + '</div>'
      + '  <h2 class="tp-title">' + esc(cur.name) + '</h2>'
      + '  <p class="tp-desc">' + esc(cur.desc) + '</p>'
      + (bookNamesText ? '<div class="tp-books-line">涉及典籍：' + esc(bookNamesText) + '</div>' : '')
      +    routeStrip
      + '</header>'
      + '<div class="tp-filter-row">'
      + '  <nav class="tp-filter-tabs" aria-label="按典籍筛选">' + filterHtml + '</nav>'
      + '  <span class="tp-filter-count">共 ' + filtered.length + ' 处原文</span>'
      + '</div>'
      + '<div class="tp-passages">' + listHtml + '</div>'
      + moreHtml;
  }

  function bindEvents() {
    var nav = $('topicsNav');
    if (nav) {
      nav.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-topic-id]');
        if (!btn) return;
        var nextId = btn.getAttribute('data-topic-id');
        if (!nextId || nextId === state.selectedId) return;
        state.selectedId = nextId;
        state.bookFilter = 'all';
        state.showAll = false;
        syncUrl(nextId);
        renderNav();
        renderDetail();
        if (window.innerWidth > 860) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }

    var detail = $('topicsDetail');
    if (detail) {
      detail.addEventListener('click', function (e) {
        var fb = e.target.closest('[data-book-filter]');
        if (fb) {
          state.bookFilter = fb.getAttribute('data-book-filter') || 'all';
          state.showAll = false;
          renderDetail();
          return;
        }
        var jmp = e.target.closest('[data-jump-passage]');
        if (jmp) {
          var parts = jmp.getAttribute('data-jump-passage').split(':');
          jumpToPassage(parts[0], parts[1], parts[2]);
          return;
        }
        if (e.target.id === 'tpShowMoreBtn') {
          state.showAll = true;
          renderDetail();
        }
      });
    }
  }

  function load() {
    fetch('/api/cross-index')
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (idx) {
        state.index = idx;
        state.bookNameMap = {};
        (idx.books || []).forEach(function (b) { state.bookNameMap[b.key] = b.book; });

        var params = new URLSearchParams(location.search);
        var reqId = params.get('topic') || '';
        var concepts = idx.concepts || [];
        var hasReq = reqId && concepts.some(function (c) { return c.id === reqId; });
        state.selectedId = hasReq ? reqId : (concepts[0] ? concepts[0].id : '');

        renderNav();
        renderDetail();
      })
      .catch(function () {
        var nav = $('topicsNav');
        var detail = $('topicsDetail');
        if (nav) nav.innerHTML = '';
        if (detail) detail.innerHTML = '<div class="topics-error">暂时无法读取专题索引，请稍后刷新重试。</div>';
      });
  }

  function init() {
    initAppearanceControls();
    bindEvents();
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

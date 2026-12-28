/* 国学经典共读 · 统一专题页控制器
 * - 合并原首页「主题研读路径」与弹窗「主题索引」
 * - 左侧精选路径 + 母题分类目录，右侧实时经文清单与书目筛选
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

  // 精选研读路径：与 /api/cross-index 母题同源联动
  var CURATED_PATHS = [
    {
      id: 'zhiren',
      title: '知人识微，任贤察德',
      kicker: '识人用人 · 冰鉴 × 长短经',
      desc: '从神骨、情态与言行细微处辨清心术与格局，借助伴读剖析招聘与合作中的判断盲区。',
      startBook: 'bingjian',
      startCh: 1,
      startLabel: '《冰鉴》首章'
    },
    {
      id: 'yongshi',
      title: '审势知机，经权相济',
      kicker: '审势权变 · 素书 × 长短经',
      desc: '看清局势强弱与进退分寸，在原则常道与灵活变通之间厘清关键取舍。',
      startBook: 'sushu',
      startCh: 1,
      startLabel: '《素书》原始章'
    },
    {
      id: 'zhizhi',
      title: '知止而后定，反求诸己',
      kicker: '修身定静 · 大学 × 止学',
      desc: '在复杂局面里先定心神、辨本末、明止境，用逐句省察守住长期的边界与定力。',
      startBook: 'daxue',
      startCh: 1,
      startLabel: '《大学》经一章'
    }
  ];

  var state = {
    index: null,
    bookNameMap: {},
    selectedId: '',
    bookFilter: 'all',
    showAll: false
  };

  function $(id) { return document.getElementById(id); }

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
      if (b) b.textContent = t === 'dark' ? '日间' : '夜览';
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
    });
    apply(document.documentElement.getAttribute('data-theme') || 'light');
  }

  function curatedById(id) {
    for (var i = 0; i < CURATED_PATHS.length; i++) {
      if (CURATED_PATHS[i].id === id) return CURATED_PATHS[i];
    }
    return null;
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
    var availMap = {};
    concepts.forEach(function (c) { availMap[c.id] = c; });

    var pathsHtml = CURATED_PATHS.filter(function (p) { return !!availMap[p.id]; }).map(function (p) {
      var active = p.id === state.selectedId;
      return '<button type="button" class="tp-item' + (active ? ' is-active' : '') + '" data-topic-id="' + esc(p.id) + '">'
        + '  <span class="tp-item-main">'
        + '    <span class="tp-item-name">' + esc(p.title) + '</span>'
        + '    <span class="tp-item-sub">' + esc(p.kicker) + '</span>'
        + '  </span>'
        + '</button>';
    }).join('');

    var conceptsHtml = concepts.map(function (c) {
      var active = c.id === state.selectedId;
      var cnt = (c.passageIds || []).length;
      return '<button type="button" class="tp-item' + (active ? ' is-active' : '') + '" data-topic-id="' + esc(c.id) + '">'
        + '  <span class="tp-item-main">'
        + '    <span class="tp-item-name">' + esc(c.name) + '</span>'
        + '    <span class="tp-item-sub">' + esc(c.category) + '</span>'
        + '  </span>'
        + '  <span class="tp-item-count">' + cnt + '</span>'
        + '</button>';
    }).join('');

    nav.innerHTML = ''
      + (pathsHtml ? (
        '<div class="tp-group">'
        + '  <div class="tp-group-title">精选研读路径</div>'
        + '  <div class="tp-group-list">' + pathsHtml + '</div>'
        + '</div>'
      ) : '')
      + '<div class="tp-group">'
      + '  <div class="tp-group-title">全部母题索引</div>'
      + '  <div class="tp-group-list">' + conceptsHtml + '</div>'
      + '</div>';
  }

  function renderDetail() {
    var root = $('topicsDetail');
    if (!root || !state.index) return;
    var cur = conceptById(state.selectedId);
    if (!cur) {
      root.innerHTML = '<div class="topics-empty">暂无可展示的专题内容。</div>';
      return;
    }

    var curated = curatedById(cur.id);
    var pidSet = {};
    (cur.passageIds || []).forEach(function (id) { pidSet[id] = true; });
    var allHits = (state.index.passages || []).filter(function (p) { return !!pidSet[p.id]; });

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

    var startStrip = curated
      ? '<div class="tp-start-strip">'
        + '  <div class="tp-start-meta"><span>推荐起读</span>' + esc(curated.startLabel) + '</div>'
        + '  <a class="ws-btn" href="/' + esc(curated.startBook) + '/#ch-' + curated.startCh + '">展卷精读 →</a>'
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
      + '  <div class="tp-kicker">' + esc(curated ? curated.kicker : cur.category) + '</div>'
      + '  <h2 class="tp-title">' + esc(curated ? curated.title : cur.name) + '</h2>'
      + '  <p class="tp-desc">' + esc(curated ? curated.desc : cur.desc) + '</p>'
      + (bookNamesText ? '<div class="tp-books-line">涉及典籍：' + esc(bookNamesText) + '</div>' : '')
      +    startStrip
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

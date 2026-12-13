/* ================================================================
   国学经典共读 · 书封「开卷」转场
   - 引入方：仅首页 index.html（书架页）
   - 触发点：article.shelf-card 内的书封链接 .card-cover-link 与「开始共读」CTA .card .go
   - 时序：放大 → 绕书脊翻开 → 摊开的书页上现出 loading → 跳转
   - 提前跳：点击即预取目标页文档与 data.json，摊开后与预取竞速——预取就绪即跳，
     未就绪则书页上的 loading 继续转，看门狗兜底
   - 降级三层：prefers-reduced-motion 直接跳；克隆/动画异常立即跳；看门狗强制跳
     绝不因动效或预取阻塞导航
   ================================================================ */
(function () {
  'use strict';

  var LOAD_TEXT = '开 卷 有 益';

  /* 舞台几何：翻开后封面绕书脊左转，整本书摊开成左右两页，总宽 ≈ SPREAD × 单页宽。
     单页宽由「摊开不超出视口宽」与「书高尽量占满视口高」两者取小 */
  var SPREAD = 1.955;    // 摊开后总宽 / 单页宽
  var GAP_W = 24;        // 摊开左右留白合计（留白小 → 书体接近满屏）
  var GAP_H = 24;        // 上下留白合计（留得少 → 书高接近整屏）
  var NARROW = 640;      // 窄屏断点（px）：以下只展示单页，不做左右摊开

  /* 时间轴（ms）：与 shared/book-open.css 中各过渡时长对齐 */
  var T_ZOOM = 520;      // 放大 + 绕书脊翻开（.bo-stage 过渡 .52s、封面过渡 .5s）
  var T_OPEN = 500;      // 封面翻到位
  var T_HOLD = 340;      // 摊开后让书页上的 loading 有可见时间
  var T_NAV_MIN = T_ZOOM + T_OPEN + T_HOLD;   // 最早跳转时刻（预取已就绪则到此即跳）
  var WATCHDOG = 2900;   // 兜底跳转（预取迟迟未就绪 / 动效异常）

  var reduced = false;
  try {
    reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {}

  var supported = false;
  try {
    supported = !!(window.CSS && CSS.supports
      && CSS.supports('transform-style', 'preserve-3d')
      && CSS.supports('transition', 'transform 1s'));
  } catch (e) {}

  var busy = false;
  var overlay = null;

  function leave(url) {
    location.href = url;
  }

  /* 预取目标页文档与同目录的 data.json：趁转场播放的时间把网络往返做掉，
     摊开后即可立即跳转，目标页的 #appLoading 一闪即过。
     done 表示请求全部结束（成功或失败都算结束，绝不吊住跳转）；未就绪时可挂 onDone */
  function prefetch(url) {
    var state = { done: false, waiting: 0, onDone: null };
    var dir = url.replace(/[?#].*$/, '').replace(/[^/]*$/, '');

    function settle() {
      state.waiting--;
      if (state.waiting > 0) return;
      state.done = true;
      var fn = state.onDone;
      state.onDone = null;
      if (fn) fn();
    }

    [url, dir + 'data.json'].forEach(function (u) {
      state.waiting++;
      fetch(u, { credentials: 'same-origin' }).then(settle, settle);
    });
    return state;
  }

  /* 克隆被点书封，搭建覆盖层；成功返回 true */
  function build(anchor, url, pre) {
    var card = anchor.closest('.shelf-card');
    var bcEl = (card || document).querySelector('.bc');
    if (!bcEl) return false;
    var bookEl = bcEl.querySelector('.bc-book');
    if (!bookEl) return false;

    var rect = bcEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;

    /* 舞台尺寸 = 被点书封的真实尺寸（克隆件按原尺寸渲染，保证首帧逐像素重合）。
       翻开后封面绕书脊（舞台左缘）左转，整本书摊开成「封面页 + 底页」左右两页：
       封面占 1× 单页宽，底页右缘在 0.955× 单页宽处（left:9% / right:4.5%），
       故摊开总宽 ≈ SPREAD × 单页宽 —— 单页宽须同时满足横向不溢出、纵向尽量占满 */
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    /* 窄屏只展示单页（翻开后露出的右页），不摊开成左右两页。
       单页宽取「横向不溢出」与「竖向不溢出」两者之小 —— 无论宽窄屏都让整本书
       完整可见、不被裁切：宽屏摊开成两页（总宽 ≈ SPREAD × 单页宽），故横向上限
       要除以 SPREAD；窄屏只有单页，横向上限即视口宽本身 */
    var narrow = vw < NARROW;
    var pageW = Math.min(
      narrow ? (vw - GAP_W) : (vw - GAP_W) / SPREAD,
      (vh - GAP_H) * rect.width / rect.height
    );
    var s = pageW / rect.width;
    /* 合上时居中起手；宽屏翻开时舞台左缘右移，使摊开的两页整体仍居中；
       窄屏只有单页，位置不动（居中即可） */
    var closedX = (vw - pageW) / 2;
    var openX = narrow ? closedX : (vw - pageW * SPREAD) / 2 + pageW;
    var y = (vh - rect.height * s) / 2;

    overlay = document.createElement('div');
    overlay.className = 'bo-overlay' + (narrow ? ' bo-narrow' : '');
    overlay.setAttribute('aria-hidden', 'true');
    /* 舞台会放大 s 倍；把倒数值交给 CSS，让书页上的 loading 按屏幕原始尺寸呈现 */
    overlay.style.setProperty('--bo-inv', String(1 / s));

    var stage = document.createElement('div');
    stage.className = 'bo-stage';
    stage.style.width = rect.width + 'px';
    stage.style.height = rect.height + 'px';
    stage.style.transform = 'translate(' + rect.left + 'px,' + rect.top + 'px) scale(1)';

    var body = document.createElement('div');
    body.className = 'bo-body';
    /* loading 印在翻开后露出的右页上（.bo-under）：转圈 +「开 卷 有 益」，
       与书籍页 #appLoading 同构，衔接时文字不跳变 */
    body.innerHTML = '<div class="bo-under">'
      + '<div class="bo-load" role="status" aria-label="' + LOAD_TEXT + '">'
      + '<span class="bo-spin"></span>'
      + '<span class="bo-tip">' + LOAD_TEXT + '</span>'
      + '</div></div>';

    var cover = document.createElement('div');
    cover.className = 'bo-cover ' + bcEl.className;
    cover.setAttribute('style', bcEl.getAttribute('style') || '');
    cover.innerHTML = bookEl.outerHTML;

    stage.appendChild(body);
    stage.appendChild(cover);
    overlay.appendChild(stage);

    document.body.appendChild(overlay);
    document.body.classList.add('bo-lock');
    /* 强制一次样式结算：否则首帧的初始 left/top/width/height 会与 .bo-run 同帧合并，
       放大过渡将没有起始值而直接跳到终态 */
    void overlay.offsetWidth;

    var done = false;
    function go() {
      if (done) return;
      done = true;
      leave(url);
    }

    /* 书摊开、书页上的 loading 露面后，与预取竞速：
       预取已就绪 → 立即跳；未就绪 → 让它继续转，预取就绪即跳 */
    function race() {
      if (!pre || pre.done) { go(); return; }
      pre.onDone = go;
    }

    requestAnimationFrame(function () {
      overlay.classList.add('bo-run');
      stage.style.transform = 'translate(' + closedX + 'px,' + y + 'px) scale(' + s + ')';
      setTimeout(function () {
        overlay.classList.add('bo-step-open', 'bo-step-load');
        /* 与封面翻动同时进行：舞台右移到摊开后的居中位 */
        stage.style.transform = 'translate(' + openX + 'px,' + y + 'px) scale(' + s + ')';
      }, T_ZOOM);
      setTimeout(race, T_NAV_MIN);
    });

    setTimeout(go, WATCHDOG);
    return true;
  }

  function onReady(anchor, url) {
    busy = true;
    var pre = prefetch(url);
    try {
      if (!build(anchor, url, pre)) {
        busy = false;
        leave(url);
      }
    } catch (err) {
      busy = false;
      leave(url);
    }
  }

  function onClick(e) {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var t = e.target;
    var anchor = t && t.closest ? t.closest('.shelf-card .card-cover-link, .shelf-card .go') : null;
    if (!anchor) return;

    /* 正在播放：吞掉重复点击，交给第一次的转场继续走 */
    if (busy) { e.preventDefault(); return; }

    var url = anchor.getAttribute('href');
    if (!url) return;

    e.preventDefault();
    if (reduced || !supported) { leave(url); return; }
    onReady(anchor, url);
  }

  /* bfcache 返回时清理残留（前进后返回首页） */
  function cleanup() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    busy = false;
    document.body.classList.remove('bo-lock');
  }

  document.addEventListener('click', onClick, true);
  window.addEventListener('pageshow', cleanup);

  /* 对外 API：便于调试与后续复用 */
  window.BookOpen = {
    supported: supported && !reduced,
    open: function (anchor) {
      if (!anchor || busy) return;
      var url = anchor.getAttribute ? anchor.getAttribute('href') : '';
      if (url) onReady(anchor, url);
    }
  };
})();

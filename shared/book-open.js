/* ================================================================
   国学经典共读 · 书封「开卷」转场
   - 引入方：仅首页 index.html（立体书架页）
   - 触发点：书封链接、标题、展卷 CTA 及翻背封底的「展卷精读 →」
   - 兼容 3D 翻背状态：若书籍处于封底态，自动截取正面封面起手翻开
   - 时序：放大 → 绕书脊翻开 + 扫光 → 摊开右页现出 loading → 跳转
   - 降级：prefers-reduced-motion / 不支持 3D / 异常 / 看门狗均立即跳转
   ================================================================ */
(function () {
  'use strict';

  var LOAD_TEXT = '开 卷 有 益';

  /* 舞台几何：宽屏摊开两页总宽 ≈ SPREAD × 单页宽 */
  var SPREAD = 1.955;
  var GAP_W = 28;
  var GAP_H = 28;
  var NARROW = 640;

  /* 时间轴（ms）：与 shared/book-open.css 中各过渡时长对齐 */
  var T_ZOOM = 540;
  var T_OPEN = 520;
  var T_HOLD = 320;
  var T_NAV_MIN = T_ZOOM + T_OPEN + T_HOLD;
  var WATCHDOG = 2900;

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

  /* 预取目标页文档与 data.json，与翻书动画并行 */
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

  function cleanCoverStyle(raw) {
    if (!raw) return '';
    return raw
      .replace(/--tilt-[xy]\s*:[^;]+;?/gi, '')
      .replace(/--lift-y\s*:[^;]+;?/gi, '')
      .replace(/--sheen-[xyo]\s*:[^;]+;?/gi, '')
      .trim();
  }

  function build(anchor, url, pre) {
    var card = anchor.closest('.shelf-card');
    var bcEl = anchor.closest('.bc') || (card || document).querySelector('.bc');
    if (!bcEl) return false;
    var bookEl = bcEl.querySelector('.bc-front .bc-book') || bcEl.querySelector('.bc-book');
    if (!bookEl) return false;

    var rect = bcEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;

    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var narrow = vw < NARROW;
    var pageW = Math.min(
      narrow ? (vw - GAP_W) : (vw - GAP_W) / SPREAD,
      (vh - GAP_H) * rect.width / rect.height
    );
    var s = pageW / rect.width;
    var closedX = (vw - pageW) / 2;
    var openX = narrow ? closedX : (vw - pageW * SPREAD) / 2 + pageW;
    var y = (vh - rect.height * s) / 2;

    overlay = document.createElement('div');
    overlay.className = 'bo-overlay' + (narrow ? ' bo-narrow' : '');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.setProperty('--bo-inv', String(1 / s));

    var styleStr = cleanCoverStyle(bcEl.getAttribute('style') || '');
    var colorMatch = styleStr.match(/--bc-color\s*:\s*[^;]+/i);
    if (colorMatch) {
      overlay.style.setProperty('--bc-color', colorMatch[0].split(':')[1].trim());
    }

    var stage = document.createElement('div');
    stage.className = 'bo-stage';
    stage.style.width = rect.width + 'px';
    stage.style.height = rect.height + 'px';
    stage.style.transform = 'translate(' + rect.left + 'px,' + rect.top + 'px) scale(1)';

    var body = document.createElement('div');
    body.className = 'bo-body';
    body.innerHTML = '<div class="bo-under">'
      + '<span class="bo-sheen" aria-hidden="true"></span>'
      + '<div class="bo-load" role="status" aria-label="' + LOAD_TEXT + '">'
      + '<span class="bo-spin"></span>'
      + '<span class="bo-tip">' + LOAD_TEXT + '</span>'
      + '</div></div>';

    var coverCls = bcEl.className
      .replace(/\b(is-flipped|bc--flippable|bc--has-hover)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    var cover = document.createElement('div');
    cover.className = 'bo-cover ' + coverCls;
    if (styleStr) cover.setAttribute('style', styleStr);
    cover.innerHTML = bookEl.outerHTML;

    stage.appendChild(body);
    stage.appendChild(cover);
    overlay.appendChild(stage);

    document.body.appendChild(overlay);
    document.body.classList.add('bo-lock');
    void overlay.offsetWidth;

    var done = false;
    function go() {
      if (done) return;
      done = true;
      leave(url);
    }

    function race() {
      if (!pre || pre.done) { go(); return; }
      pre.onDone = go;
    }

    requestAnimationFrame(function () {
      overlay.classList.add('bo-run');
      stage.style.transform = 'translate(' + closedX + 'px,' + y + 'px) scale(' + s + ')';
      setTimeout(function () {
        overlay.classList.add('bo-step-open', 'bo-step-load');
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
    if (!t || !t.closest) return;
    var anchor = t.closest('.shelf-card .card-cover-link, .shelf-card .go, .shelf-card .card-go, .shelf-card .card-name, .bc-back-go, [data-book-open="1"]');
    if (!anchor) return;

    if (busy) { e.preventDefault(); return; }

    var url = anchor.getAttribute('href');
    if (!url) return;

    e.preventDefault();
    if (reduced || !supported) { leave(url); return; }
    onReady(anchor, url);
  }

  function cleanup() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    busy = false;
    document.body.classList.remove('bo-lock');
  }

  document.addEventListener('click', onClick, true);
  window.addEventListener('pageshow', cleanup);

  window.BookOpen = {
    supported: supported && !reduced,
    open: function (anchor) {
      if (!anchor || busy) return;
      var url = anchor.getAttribute ? anchor.getAttribute('href') : '';
      if (url) onReady(anchor, url);
    }
  };
})();

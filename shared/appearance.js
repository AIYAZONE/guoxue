/* 国学经典共读 · 外观同步（主题 / 配色 / 状态栏）
   主题三态：auto（跟随系统，默认）/ light（日间）/ dark（夜览）
   - auto 不写 guoxue_theme（移除存储键），各页 head 内联脚本自动回落到 prefers-color-scheme
   - 把当前「主题 × 五套配色」同步给浏览器 UI：
     · theme-color 取当前 --paper（直接读 CSS 令牌，配色增减无需改 JS）
     · color-scheme 跟随实际明暗，避免系统控件与页面反色
     · iOS standalone 状态栏：日间 default（黑字）/ 夜间 black（白字）
   页面通过 GuoxueAppearance.setTheme(mode) 设置主题、sync() 同步浏览器 UI。
   setTheme 会派发 guoxue:themechange（detail: {mode, theme}）供页面刷新按钮文案。
*/
(function () {
  'use strict';

  var root = document.documentElement;
  var themeMeta = null, schemeMeta = null, iosMeta = null;

  function findMeta(name) {
    var list = document.getElementsByTagName('meta');
    for (var i = 0; i < list.length; i++) {
      if (list[i].getAttribute('name') === name) return list[i];
    }
    return null;
  }

  function lsGet(k) {
    try { return localStorage.getItem(k) || ''; } catch (e) { return ''; }
  }

  function sync() {
    var dark = root.getAttribute('data-theme') === 'dark';
    var paper = '';
    try { paper = getComputedStyle(root).getPropertyValue('--paper').trim(); } catch (e) {}
    if (!/^#[0-9a-fA-F]{3,8}$/.test(paper)) paper = dark ? '#1c1915' : '#faf7f2';

    if (!themeMeta) themeMeta = findMeta('theme-color');
    if (themeMeta) themeMeta.setAttribute('content', paper);

    if (!schemeMeta) schemeMeta = findMeta('color-scheme');
    if (schemeMeta) schemeMeta.setAttribute('content', dark ? 'dark' : 'light');

    if (!iosMeta) iosMeta = findMeta('apple-mobile-web-app-status-bar-style');
    if (iosMeta) iosMeta.setAttribute('content', dark ? 'black' : 'default');
  }

  /* 主题三态：auto = 跟随系统（默认，不落库） */
  var THEME_MODES = [
    { id: 'auto', name: '跟随系统' },
    { id: 'light', name: '日间' },
    { id: 'dark', name: '夜览' }
  ];

  function getThemeMode() {
    var v = lsGet('guoxue_theme');
    return (v === 'light' || v === 'dark') ? v : 'auto';
  }

  function prefersDark() {
    return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function isDark() {
    var m = getThemeMode();
    return m === 'auto' ? prefersDark() : m === 'dark';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function applyStored() {
    var dark = isDark();
    var pal = lsGet('guoxue_pal') || 'e';
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.setAttribute('data-pal', pal);
    if (document.body) {
      document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
      document.body.setAttribute('data-pal', pal);
    }
    sync();
  }

  /* 设置主题模式：'auto' | 'light' | 'dark'；auto 移除存储键以便回落系统 */
  function setTheme(mode) {
    var m = (mode === 'light' || mode === 'dark') ? mode : 'auto';
    try {
      if (m === 'auto') localStorage.removeItem('guoxue_theme');
      else localStorage.setItem('guoxue_theme', m);
    } catch (e) {}
    applyStored();
    if (window.GuoxueAccount) window.GuoxueAccount.notifyDirty('guoxue_theme');
    try {
      document.dispatchEvent(new CustomEvent('guoxue:themechange', {
        detail: { mode: m, theme: root.getAttribute('data-theme') }
      }));
    } catch (e) {}
    return m;
  }

  /* 外观菜单中「主题」三选一分组 HTML（供各页 renderPalMenu 复用） */
  function themeMenuHtml() {
    var cur = getThemeMode();
    return '<div class="site-pal-group">主题</div>'
      + THEME_MODES.map(function (m) {
          return '<button type="button" data-theme-mode="' + m.id + '"' + (m.id === cur ? ' class="on"' : '') + '>'
            + esc(m.name) + '</button>';
        }).join('');
  }

  /* 命中主题选项则切换并返回 true（供各页 palMenu 点击处理器分流） */
  function themeMenuClick(e) {
    var b = e && e.target && e.target.closest ? e.target.closest('button[data-theme-mode]') : null;
    if (!b) return false;
    setTheme(b.getAttribute('data-theme-mode'));
    return true;
  }

  window.GuoxueAppearance = {
    sync: sync,
    setTheme: setTheme,
    getThemeMode: getThemeMode,
    isDark: isDark,
    themeMenuHtml: themeMenuHtml,
    themeMenuClick: themeMenuClick
  };

  document.addEventListener('guoxue:appearancechange', sync);
  window.addEventListener('storage', function (e) {
    if (e.key === 'guoxue_theme' || e.key === 'guoxue_pal') applyStored();
  });

  if (window.matchMedia) {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    var onSchemeChange = function (e) { if (!lsGet('guoxue_theme')) applyStored(); };
    if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
    else if (mq.addListener) mq.addListener(onSchemeChange);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync);
  else sync();
})();

/* 国学经典共读 · PWA 安装入口 */
(function () {
  'use strict';

  var deferredPrompt = null;
  var installed = false;
  var guide = null;
  var guideBody = null;

  var INSTALLED_KEY = 'guoxue_pwa_installed_v1';
  // 非浏览器显示模式（命中任一即视为「以 App 方式运行」）
  var DISPLAY_MODES = ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay', 'tabbed'];

  var IN_APP_NAMES = {
    wechat: '微信内置浏览器', qq: 'QQ 内置浏览器', uc: 'UC 浏览器',
    weibo: '微博内置浏览器', dingtalk: '钉钉内置浏览器',
    feishu: '飞书内置浏览器', baidu: '百度 App 内置浏览器'
  };
  var OS_NAMES = {
    ios: 'iPhone', ipados: 'iPad', android: 'Android',
    windows: 'Windows', macos: 'macOS', linux: 'Linux', other: '本机'
  };
  var BROWSER_NAMES = {
    safari: 'Safari', chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox',
    samsung: '三星浏览器', opera: 'Opera', chromium: 'Chromium', other: '浏览器'
  };

  // ------------------------------------------------------ 安装状态识别 ----
  function readInstalledFlag() {
    try { return localStorage.getItem(INSTALLED_KEY) === '1'; } catch (e) { return false; }
  }
  function writeInstalledFlag() {
    try { localStorage.setItem(INSTALLED_KEY, '1'); } catch (e) {}
  }
  function clearInstalledFlag() {
    try { localStorage.removeItem(INSTALLED_KEY); } catch (e) {}
  }

  function isStandaloneMode() {
    if (!window.matchMedia) return false;
    for (var i = 0; i < DISPLAY_MODES.length; i++) {
      if (matchMedia('(display-mode: ' + DISPLAY_MODES[i] + ')').matches) return true;
    }
    return false;
  }

  // 正在以 App 方式运行的三个运行时信号（不含持久标记，否则恒为真）
  function isRunningAsApp() {
    return installed
      || window.navigator.standalone === true
      || /^android-app:\/\//i.test(document.referrer || '')
      || isStandaloneMode();
  }

  function isInstalled() {
    return isRunningAsApp() || readInstalledFlag();
  }

  // 命中运行时信号时补写持久标记，供同源普通标签页后续识别
  function syncInstalledFlag() {
    if (isRunningAsApp()) writeInstalledFlag();
  }

  // ---------------------------------------------------------- 环境探测 ----
  function detectEnv() {
    var ua = navigator.userAgent || '';
    var touch = navigator.maxTouchPoints || 0;
    var ipad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && touch > 1);
    var iphone = /iPhone|iPod/.test(ua);
    var android = /Android/.test(ua);

    var os = ipad ? 'ipados' : iphone ? 'ios' : android ? 'android'
      : /Windows/.test(ua) ? 'windows'
        : /Macintosh|Mac OS X/.test(ua) ? 'macos'
          : /Linux|X11/.test(ua) ? 'linux' : 'other';
    var tablety = ipad || (android && !/Mobile/.test(ua));
    var form = tablety ? 'tablet'
      : (iphone || /Mobile/.test(ua)) ? 'mobile' : 'desktop';

    // 内置浏览器优先识别（它们同时含 Chrome / Safari 关键字，必须最先判）
    var inApp = null;
    if (/MicroMessenger/i.test(ua)) inApp = 'wechat';
    else if (/DingTalk/i.test(ua)) inApp = 'dingtalk';
    else if (/Lark|Feishu/i.test(ua)) inApp = 'feishu';
    else if (/Weibo/i.test(ua)) inApp = 'weibo';
    else if (/UCBrowser|UCWEB/i.test(ua)) inApp = 'uc';
    else if (/\bQQ\/[\d.]+/.test(ua) && !/MQQBrowser/i.test(ua)) inApp = 'qq';
    else if (/baiduboxapp/i.test(ua)) inApp = 'baidu';

    var browser = 'other';
    if (/EdgA?\//i.test(ua) || /EdgiOS\//i.test(ua)) browser = 'edge';
    else if (/OPR\/|Opera/i.test(ua)) browser = 'opera';
    else if (/SamsungBrowser/i.test(ua)) browser = 'samsung';
    else if (/Firefox|FxiOS/i.test(ua)) browser = 'firefox';
    else if (/Chrome\/|CriOS/i.test(ua) && !inApp) browser = 'chrome';
    else if (/Safari/.test(ua) && !/Chrome|CriOS|Chromium/.test(ua)) browser = 'safari';
    else if (/Chromium/.test(ua)) browser = 'chromium';

    return {
      os: os, form: form, browser: browser, inApp: inApp,
      canNativePrompt: !!deferredPrompt
    };
  }

  function envLabel(env) {
    if (env.inApp) return IN_APP_NAMES[env.inApp] || '内置浏览器';
    return (OS_NAMES[env.os] || '本机') + ' · ' + (BROWSER_NAMES[env.browser] || '浏览器');
  }

  // ------------------------------------------------------ 按环境给步骤 ----
  function guideFor(env) {
    var label = envLabel(env);

    // 内置浏览器：先引导到外部浏览器
    if (env.inApp) {
      return {
        title: '请在浏览器中打开',
        envLabel: label,
        steps: [
          '点右上角「…」菜单，选择「在浏览器打开」或「用 Safari 打开」。',
          '若菜单里没有该选项，点下方「复制链接」，再粘贴到 Chrome 或 Safari 中打开。',
          '在浏览器里打开本页后，再点一次「安装 APP」即可按提示安装。'
        ],
        hint: '内置浏览器不支持直接安装；也可以在系统设置里把本页链接分享给自己，再从外部浏览器打开。',
        action: 'copy'
      };
    }

    // iOS / iPadOS：只有 Safari 能添加到主屏幕
    if (env.os === 'ios' || env.os === 'ipados') {
      if (env.browser !== 'safari') {
        return {
          title: '请用 Safari 打开',
          envLabel: label,
          steps: [
            '点地址栏或右上角的「…」菜单，选择「在 Safari 中打开」。',
            '回到 Safari 后，再点一次「安装 APP」，按提示添加到主屏幕。'
          ],
          hint: 'iOS / iPadOS 上只有 Safari 支持「添加到主屏幕」，Chrome、Edge、Firefox 等暂不支持。'
        };
      }
      var where = env.os === 'ipados' ? '顶部' : '底部';
      return {
        title: env.os === 'ipados' ? '安装到 iPad' : '安装到 iPhone',
        envLabel: label,
        steps: [
          '点「分享」按钮（在' + where + '工具栏）。',
          '在弹出菜单里向下滑，选择「添加到主屏幕」。',
          '点右上角「添加」完成。'
        ],
        hint: '添加到主屏幕后，从主屏图标打开即为 App 模式，可离线阅读。'
      };
    }

    // Android
    if (env.os === 'android') {
      if (env.browser === 'chrome') {
        return {
          title: '安装到手机', envLabel: label,
          steps: ['点右上角「⋮」菜单。', '选择「安装应用」；若无此项，选「添加到主屏幕」。',
            '确认后主屏幕会出现「国学共读」图标。'],
          hint: '若没有「安装应用」，请把 Chrome 更新到最新版本。'
        };
      }
      if (env.browser === 'edge') {
        return {
          title: '安装到手机', envLabel: label,
          steps: ['点底部或右上角「…」菜单。', '选择「应用」→「将此站点作为应用安装」。',
            '确认后主屏幕会出现「国学共读」图标。']
        };
      }
      if (env.browser === 'samsung') {
        return {
          title: '安装到手机', envLabel: label,
          steps: ['点底部菜单「≡」。', '选择「添加页面到」→「主屏幕」。',
            '确认后主屏幕会出现「国学共读」图标。']
        };
      }
      if (env.browser === 'opera') {
        return {
          title: '安装到手机', envLabel: label,
          steps: ['点底部的「O」菜单。', '选择「安装应用」或「添加到主屏幕」。',
            '确认后主屏幕会出现「国学共读」图标。']
        };
      }
      return {
        title: '添加桌面快捷方式', envLabel: label,
        steps: ['点右上角「⋮」菜单。', '选择「添加到主屏幕」。'],
        hint: '当前浏览器（' + (BROWSER_NAMES[env.browser] || '此浏览器')
          + '）不支持把网页安装为应用，只能创建快捷方式；建议改用 Chrome。'
      };
    }

    // macOS + Safari：添加到程序坞
    if (env.os === 'macos' && env.browser === 'safari') {
      return {
        title: '安装到程序坞', envLabel: label,
        steps: ['在菜单栏点「文件」。', '选择「添加到程序坞」。', '在弹窗里点「添加」。'],
        hint: '该功能需要 macOS 14 与 Safari 17 及以上版本。'
      };
    }

    // 桌面 Chromium：Chrome / Edge
    if (env.os === 'windows' || env.os === 'macos' || env.os === 'linux') {
      if (env.browser === 'chrome') {
        return {
          title: '安装到电脑', envLabel: label,
          steps: ['看地址栏右侧的「安装」图标，点它。',
            '或在浏览器菜单「⋮」里选择「安装国学共读」。', '在弹窗里点「安装」。']
        };
      }
      if (env.browser === 'edge') {
        return {
          title: '安装到电脑', envLabel: label,
          steps: ['看地址栏右侧的「应用可用」图标，点它。',
            '或在浏览器菜单「…」里选择「应用」→「安装此站点」。', '在弹窗里点「安装」。']
        };
      }
    }

    // 兜底：桌面 Firefox 等
    if (env.form === 'desktop') {
      return {
        title: '暂不支持直接安装', envLabel: label,
        steps: ['当前浏览器暂不支持把本站安装为应用。',
          '请改用最新版 Chrome 或 Edge 打开本站，再点「安装 APP」。'],
        hint: '若你使用的是 Firefox，桌面版目前不支持安装 PWA。'
      };
    }

    return {
      title: '安装国学共读', envLabel: label,
      steps: ['打开浏览器菜单，选择「安装应用」或「添加到主屏幕」。',
        '若没有该选项，请改用最新版 Chrome 或 Edge，并通过 HTTPS 访问本站。']
    };
  }

  // ---------------------------------------------------------- 界面渲染 ----
  function updateButtons() {
    var buttons = document.querySelectorAll('[data-pwa-install]');
    var app = isInstalled();
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].disabled = app;
      buttons[i].innerHTML = app ? '已安装' : '安装 <span class="pwa-app-suffix">APP</span>';
      buttons[i].title = app ? '国学共读已安装' : '安装国学共读到主屏幕';
    }
    var notes = document.querySelectorAll('[data-pwa-note]');
    for (var j = 0; j < notes.length; j++) {
      notes[j].textContent = app ? '当前正以安装模式运行。' : '安装后可从主屏幕打开，并支持离线阅读。';
    }
  }

  function ensureGuide() {
    if (guide) return;
    guide = document.createElement('dialog');
    guide.className = 'pwa-guide';
    guide.setAttribute('aria-labelledby', 'pwaGuideTitle');
    guide.innerHTML = ''
      + '<div class="pwa-guide-head"><h2 id="pwaGuideTitle">安装国学共读</h2>'
      + '<button class="pwa-guide-close" type="button" data-pwa-close aria-label="关闭">×</button></div>'
      + '<div class="pwa-guide-body"></div>'
      + '<div class="pwa-guide-foot">'
      + '<button class="pwa-guide-copy" type="button" data-pwa-copy hidden>复制链接</button>'
      + '<button class="pwa-guide-ok" type="button" data-pwa-close>知道了</button>'
      + '</div>';
    document.body.appendChild(guide);
    guideBody = guide.querySelector('.pwa-guide-body');
  }

  function setHint(text) {
    if (!guideBody) return;
    var p = guideBody.querySelector('.pwa-guide-hint');
    if (!p) {
      p = document.createElement('p');
      p.className = 'pwa-guide-hint';
      guideBody.appendChild(p);
    }
    p.textContent = text;
  }

  function showGuide(info) {
    ensureGuide();
    guide.querySelector('#pwaGuideTitle').textContent = info.title || '安装国学共读';
    var html = '';
    if (info.envLabel) html += '<div class="pwa-guide-env">' + info.envLabel + '</div>';
    if (info.steps && info.steps.length) {
      html += '<ol>';
      for (var i = 0; i < info.steps.length; i++) html += '<li>' + info.steps[i] + '</li>';
      html += '</ol>';
    }
    html += '<p class="pwa-guide-hint"></p>';
    guideBody.innerHTML = html;
    if (info.hint) setHint(info.hint);
    var copyBtn = guide.querySelector('[data-pwa-copy]');
    if (copyBtn) copyBtn.hidden = info.action !== 'copy';
    if (guide.showModal) {
      if (!guide.open) guide.showModal();
    } else {
      window.alert(guideBody.textContent);
    }
  }

  function copyPageLink() {
    var url = location.href;
    function ok() { setHint('链接已复制，请粘贴到浏览器打开。'); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { setHint('复制失败，请长按地址栏手动复制。'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(ok, fallback);
    } else {
      fallback();
    }
  }

  function install() {
    if (isInstalled()) return;
    if (deferredPrompt) {
      var promptEvent = deferredPrompt;
      deferredPrompt = null;
      try {
        var result = promptEvent.prompt();
        if (result && result.catch) result.catch(function () {});
        if (promptEvent.userChoice) promptEvent.userChoice.catch(function () {});
      } catch (e) {}
      return;
    }
    showGuide(guideFor(detectEnv()));
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    clearInstalledFlag(); // 能收到该事件即说明尚未安装，反向校正持久标记
    updateButtons();
  });

  window.addEventListener('appinstalled', function () {
    installed = true;
    deferredPrompt = null;
    writeInstalledFlag();
    updateButtons();
  });

  var TIP_KEY = 'guoxue_install_tip_dismissed_v1';
  var tipEl = null;

  function dismissTip() {
    try { localStorage.setItem(TIP_KEY, '1'); } catch (e) {}
    if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
    tipEl = null;
  }

  function maybeShowFirstVisitTip() {
    if (isInstalled()) return;
    try { if (localStorage.getItem(TIP_KEY) === '1') return; } catch (e) { return; }
    if (tipEl) return;
    // 阅读器内避免打扰静读，仅在首页/专题/我的页面轻柔提示
    if (document.body && document.body.getAttribute('data-book')) return;
    tipEl = document.createElement('aside');
    tipEl.className = 'pwa-tip';
    tipEl.setAttribute('role', 'region');
    tipEl.setAttribute('aria-label', '安装应用提示');
    tipEl.innerHTML = ''
      + '<div class="pwa-tip-copy">'
      + '<strong>装到主屏幕</strong>'
      + '<span>离线也能随时展卷阅读，启动如原生应用般清静</span>'
      + '</div>'
      + '<div class="pwa-tip-acts">'
      + '<button type="button" class="pwa-tip-no" data-pwa-tip-dismiss>暂不</button>'
      + '<button type="button" class="pwa-tip-go" data-pwa-install data-pwa-tip-install>安装</button>'
      + '</div>';
    document.body.appendChild(tipEl);
    requestAnimationFrame(function () {
      if (tipEl) tipEl.classList.add('is-show');
    });
  }

  document.addEventListener('click', function (e) {
    var target = e.target.closest ? e.target : e.target.parentElement;
    if (!target) return;
    if (target.closest('[data-pwa-tip-dismiss]')) {
      dismissTip();
      return;
    }
    if (target.closest('[data-pwa-tip-install]')) {
      dismissTip();
    }
    if (target.closest('[data-pwa-copy]')) {
      copyPageLink();
      return;
    }
    if (target.closest('[data-pwa-install]')) {
      e.preventDefault();
      install();
    } else if (target.closest('[data-pwa-close]')) {
      if (guide && guide.open) guide.close();
    }
  });

  function init() {
    syncInstalledFlag();
    updateButtons();
    setTimeout(maybeShowFirstVisitTip, 4000);
    // 阅读器目录在数据加载后生成，首次出现时同步安装状态。
    if (document.querySelector('[data-pwa-install]') || !window.MutationObserver) return;
    var app = document.getElementById('app');
    if (!app) return;
    var observer = new MutationObserver(function () {
      if (!document.querySelector('[data-pwa-install]')) return;
      updateButtons();
      observer.disconnect();
    });
    observer.observe(app, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

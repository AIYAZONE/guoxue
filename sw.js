/* 国学经典共读 · Service Worker
   策略：外壳预缓存；页面与数据网络优先（改版即时可见）；静态资源缓存优先 + 后台更新 */
var VERSION = 'guoxue-v114';

var SHELL = [
  '/',
  '/topics',
  '/routes',
  '/account',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/daily-pool.json',
  '/shared/reader.css?v=56',
  '/shared/palette.css?v=8',
  '/shared/tokens.css?v=3',
  '/shared/site-shell.css?v=10',
  '/shared/topics.css?v=4',
  '/shared/topics.js?v=5',
  '/shared/routes.css?v=2',
  '/shared/me.css?v=6',
  '/shared/me.js?v=8',
  '/shared/learning-routes.js?v=7',
  '/shared/bookmark-card.css?v=5',
  '/shared/bookmark-card.js?v=6',
  '/shared/book-cover.css?v=14',
  '/shared/book-cover.js?v=8',
  '/shared/book-open.css?v=14',
  '/shared/book-open.js?v=12',
  '/shared/appearance.js',
  '/shared/pwa.css?v=3',
  '/shared/pwa.js?v=3',
  '/shared/reader.js?v=46',
  '/shared/deep-reading.css?v=25',
  '/shared/deep-reading.js?v=27',
  '/shared/kb-export.js?v=2',
  '/shared/account.css?v=14',
  '/shared/account.js?v=17',
  '/shared/reading-stats.js?v=2',
  '/shared/vendor/supabase-js@2.js',
  '/assets/cover-textures/wave.svg',
  '/assets/cover-textures/contour.svg',
  '/assets/cover-textures/concentric.svg',
  '/assets/cover-textures/diagonal.svg',
  '/assets/cover-textures/grid.svg',
  '/assets/cover-textures/corner-ornament.svg',
  '/books.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

function precache(cache, urls) {
  // 逐个加入，单个失败不阻断整体安装
  return Promise.all(urls.map(function (u) {
    return cache.add(new Request(u, { cache: 'reload' })).catch(function () {});
  }));
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VERSION).then(function (c) {
      return precache(c, SHELL).then(function () {
        // 书目从 books.json 读取，新增书籍无需改本文件
        return fetch('/books.json', { cache: 'reload' })
          .then(function (r) { return r.json(); })
          .then(function (books) {
            var urls = [];
            books.forEach(function (b) {
              urls.push('/' + b.key + '/', '/' + b.key + '/manifest.json', '/' + b.key + '/chapters/ch-1.json', '/' + b.key + '/study.html');
            });
            return precache(c, urls);
          })
          .catch(function () {});
      });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== VERSION) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function netFirst(req, fallback) {
  return fetch(req).then(function (res) {
    if (res && res.ok && res.status === 200) {
      var copy = res.clone();
      caches.open(VERSION).then(function (c) { c.put(req, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(req).then(function (hit) {
      return hit || (fallback ? fallback() : Response.error());
    });
  });
}

function staleWhileRevalidate(req) {
  return caches.match(req).then(function (hit) {
    var net = fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () { return null; });
    return hit || net.then(function (r) { return r || Response.error(); });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  // 跨书索引（轻量索引 / 按需正文 / 相关原文）：缓存优先 + 后台更新，保证离线仍可读
  if (url.pathname === '/api/cross-index') {
    e.respondWith(staleWhileRevalidate(req));
    return;
  }
  if (/^\/(api|admin)\b/.test(url.pathname) || /^\/shared\/admin\./.test(url.pathname)) return;

  // 页面导航：网络优先，断网时回退同地址缓存，再退回首页
  if (req.mode === 'navigate') {
    e.respondWith(netFirst(req, function () { return caches.match('/'); }));
    return;
  }

  // 轻量分片与金句池：缓存优先 + 后台更新，兼顾秒开与新鲜度
  if (/^\/[^/]+\/chapters\/ch-\d+\.json$/.test(url.pathname) || url.pathname === '/daily-pool.json') {
    e.respondWith(staleWhileRevalidate(req));
    return;
  }

  // 数据清单与研读页：网络优先，保证勘误 / 新增章节即时可见
  if (/\.json$/.test(url.pathname) || /study\.html$/.test(url.pathname)) {
    e.respondWith(netFirst(req));
    return;
  }

  // 带版本戳样式与脚本：缓存优先 + 后台更新（瞬时秒开）；无版本戳保持网络优先
  if (/^\/shared\//.test(url.pathname)) {
    if (url.searchParams.get('v')) {
      e.respondWith(staleWhileRevalidate(req));
    } else {
      e.respondWith(netFirst(new Request(req, { cache: 'reload' })));
    }
    return;
  }

  // 图标与书封纹理：缓存优先，后台静默更新
  if (/^\/icons\//.test(url.pathname) || /^\/assets\/cover-textures\//.test(url.pathname) || /favicon\.svg$/.test(url.pathname) || /\.webmanifest$/.test(url.pathname)) {
    e.respondWith(staleWhileRevalidate(req));
  }
});

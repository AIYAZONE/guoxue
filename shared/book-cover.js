/* 国学经典共读 · 共享精装书封组件（还原现网原版设计并精修排印间距）
 * - 保留六部经典原版温润代表色、专属东方暗纹、四角菱花双线框与横向楷体排版
 * - 修复原版副标题贴框/单字孤行及底部 GUOXUE GONGDU 压线问题
 * - 无多余丝带或半截露签；仅保留开卷转场与可选 180° 封底简介翻转
 */
(function (global) {
  'use strict';

  var THEMES = {
    daxue: '#8b362e', zhongyong: '#7b302b', zhixue: '#26211e',
    sushu: '#7e492c', changduanjing: '#2a5358', bingjian: '#254c6b',
    daodejing: '#7a5a8c'
  };
  var COVER_COLORS = {
    daxue: '#8b362e', zhongyong: '#7b302b',
    zhixue: '#26211e', sushu: '#7e492c',
    changduanjing: '#2a5358', bingjian: '#254c6b',
    daodejing: '#7a5a8c'
  };
  var PATTERNS = {
    daxue: 'wave', zhongyong: 'concentric', zhixue: 'contour',
    sushu: 'concentric', changduanjing: 'contour', bingjian: 'diagonal',
    daodejing: 'contour'
  };
  var VARIANTS = { zhixue: 'ink' };
  var LATIN = {
    daxue: 'DA XUE', zhongyong: 'ZHONG YONG', zhixue: 'ZHI XUE',
    sushu: 'SU SHU', changduanjing: 'CHANG DUAN JING', bingjian: 'BING JIAN',
    daodejing: 'DAO DE JING'
  };
  var DEFAULT_CATS = {
    daxue: '四书', zhongyong: '四书', zhixue: '道家',
    sushu: '道家', changduanjing: '纵横', bingjian: '识人',
    daodejing: '道家'
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeColor(c) {
    var s = String(c || '');
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ? s : '';
  }

  function pick(map, key, fallback) {
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : fallback;
  }

  function thicknessClass(total) {
    var n = parseInt(total, 10) || 0;
    if (n >= 40) return 'heavy';
    if (n >= 18) return 'thick';
    if (n > 0 && n <= 8) return 'thin';
    return 'std';
  }

  /* 将副标题按最靠近中点的「·」断成均衡两行，避免末行出现单字孤字 */
  function formatSubtitleHtml(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (s.length <= 12) return esc(s);
    var mid = s.length / 2;
    var bestIdx = -1;
    var bestDist = Infinity;
    for (var i = 0; i < s.length; i++) {
      if (s.charAt(i) === '·') {
        var d = Math.abs(i - mid);
        if (i >= 4 && i <= s.length - 4 && d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
    }
    if (bestIdx > 0) {
      return esc(s.slice(0, bestIdx)) + '<br>' + esc(s.slice(bestIdx + 1));
    }
    return esc(s);
  }

  /* 沿用 corner-ornament.svg 原始路径，改用 currentColor 适配玄墨烫金与普通米白框 */
  function cornerSvg(cls) {
    return '<svg class="bc-corner ' + cls + '" viewBox="0 0 44 32" aria-hidden="true" focusable="false">'
      + '<g fill="none" stroke="currentColor" stroke-opacity=".78" stroke-width="1">'
      + '<path d="M2 30V6Q2 2 6 2H42"/>'
      + '<path d="M7 30V10Q7 7 10 7H40"/>'
      + '</g>'
      + '<path d="M12 12l4 4-4 4-4-4z" fill="none" stroke="currentColor" stroke-opacity=".62" stroke-width=".85"/>'
      + '</svg>';
  }

  function frameMarkup() {
    return '<div class="bc-frame" aria-hidden="true">'
      + cornerSvg('bc-corner--tl')
      + cornerSvg('bc-corner--tr')
      + cornerSvg('bc-corner--bl')
      + cornerSvg('bc-corner--br')
      + '</div>';
  }

  function normalize(book) {
    var b = book || {};
    var key = String(b.key || '');
    var name = String(b.book || '');
    var total = parseInt(b.total, 10) || 0;
    return {
      key: key,
      book: name,
      subtitle: String(b.subtitle || ''),
      cat: String(b.cat || pick(DEFAULT_CATS, key, '经典')),
      total: total,
      favchar: String(b.favchar || name.charAt(0) || '学'),
      color: safeColor(pick(COVER_COLORS, key, b.theme || pick(THEMES, key, ''))),
      pattern: pick(PATTERNS, key, 'grid'),
      variant: pick(VARIANTS, key, 'solid'),
      latin: pick(LATIN, key, 'GUOXUE'),
      thickness: thicknessClass(total),
      intro: String(b.intro || '')
    };
  }

  function buildFront(b) {
    var title = b.book || '经典';
    var titleCls = 'bc-title' + (title.length >= 3 ? ' bc-title--long' : '');
    return '<div class="bc-face">'
      + '<span class="bc-pattern" aria-hidden="true"></span>'
      + frameMarkup()
      + '<div class="bc-content">'
      + '  <span class="bc-kicker">国学经典 · 共读</span>'
      + '  <div class="bc-hero">'
      + '    <span class="' + titleCls + '">' + esc(title) + '</span>'
      + '    <span class="bc-latin">' + esc(b.latin) + '</span>'
      + '  </div>'
      + '  <span class="bc-sub">' + formatSubtitleHtml(b.subtitle) + '</span>'
      + '  <span class="bc-imprint"><i class="bc-mark">' + esc(b.favchar) + '</i><span class="bc-imprint-text">GUOXUE GONGDU</span></span>'
      + '</div>'
      + '</div>';
  }

  function buildBack(b, o) {
    var progress = parseInt(o.progress, 10) || 0;
    var pct = b.total > 0 && progress > 0 ? Math.min(100, Math.round(progress / b.total * 100)) : 0;
    var url = o.href || ('/' + esc(b.key) + '/' + (progress > 0 ? '#ch-' + progress : ''));
    var cta = progress > 0 ? ('继续第 ' + progress + ' 章 →') : '展卷精读 →';
    var synopsis = b.intro || b.subtitle || '公有领域古籍底本精校，支持逐句注音、译文与 AI 伴读。';
    var stats = [];
    if (b.total > 0) stats.push(b.total + ' 章');
    if (progress > 0) stats.push('已读 ' + pct + '%');

    return '<div class="bc-back" aria-hidden="true">'
      + '<span class="bc-pattern" aria-hidden="true"></span>'
      + frameMarkup()
      + '<div class="bc-back-inner">'
      + '  <div class="bc-back-head">'
      + '    <span class="bc-back-title">' + esc(b.book || '经典') + '</span>'
      + '    <span class="bc-back-cat">' + esc(b.cat) + '</span>'
      + '  </div>'
      + '  <p class="bc-back-intro" data-intro-for="' + esc(b.key) + '">' + esc(synopsis) + '</p>'
      + '  <div class="bc-back-meta">'
      + '    <div class="bc-back-bar"><i style="width:' + pct + '%"></i></div>'
      + '    <div class="bc-back-stats">' + esc(stats.join(' · ') || '馆藏典籍') + '</div>'
      + '  </div>'
      + '  <div class="bc-back-actions">'
      + '    <a class="bc-back-go go" href="' + url + '" data-book-open="1">' + cta + '</a>'
      + '    <button type="button" class="bc-flip-back" data-bc-flip="' + esc(b.key) + '">回正面</button>'
      + '  </div>'
      + '</div>'
      + '</div>';
  }

  function html(book, options) {
    var b = normalize(book);
    var o = options || {};
    var size = o.size === 'mini' ? 'mini' : 'large';
    var flippable = size === 'large' && !!o.flippable;
    var extra = o.className ? ' ' + esc(o.className) : '';
    var style = b.color ? ' style="--bc-color:' + b.color + '"' : '';
    var title = b.book || '经典';
    var cls = 'bc bc--' + size
      + ' bc--' + b.pattern
      + ' bc--' + b.variant
      + ' bc--' + b.thickness
      + (flippable ? ' bc--flippable' : '')
      + extra;

    var frontBook = '<div class="bc-book">'
      + '<span class="bc-spine"><i>' + esc(title) + '</i></span>'
      + buildFront(b)
      + '<span class="bc-pages"></span>'
      + '</div>';

    if (flippable) {
      return '<div class="' + cls + '"' + style
        + ' data-bc-key="' + esc(b.key) + '"'
        + ' role="group" aria-label="' + esc(title + ' · 书封') + '">'
        + '<div class="bc-flipper">'
        + '  <div class="bc-front">' + frontBook + '</div>'
        +    buildBack(b, o)
        + '</div>'
        + '</div>';
    }

    return '<div class="' + cls + '"' + style
      + ' data-bc-key="' + esc(b.key) + '"'
      + ' role="img" aria-label="' + esc(title + ' · 书封') + '">'
      + frontBook
      + '</div>';
  }

  global.BookCover = { html: html, normalize: normalize };
})(window);

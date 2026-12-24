/* 国学经典共读 · 素雅金句书签图导出器（纯本地 Canvas 2D 2× 超清绘制）
 * - 三种东方纸韵：宣纸 / 黛青 / 松烟
 * - 支持「竖排 / 横排」切换、可选显示一行启发小字
 * - 一键下载高清 PNG，亦提供复制原文备选
 */
(function () {
  'use strict';

  var THEMES = {
    xuan: {
      id: 'xuan',
      name: '宣纸',
      swatch: '#f6f0e2',
      bgTop: '#faf5ea',
      bgBot: '#efe6d2',
      ink: '#2a241d',
      soft: '#5c5244',
      muted: '#867a68',
      line: 'rgba(92,82,68,0.22)',
      sealBg: '#a43028',
      sealFg: '#fbf6ec'
    },
    qing: {
      id: 'qing',
      name: '黛青',
      swatch: '#273e4b',
      bgTop: '#2c4654',
      bgBot: '#1d303b',
      ink: '#f1ede4',
      soft: 'rgba(241,237,228,0.8)',
      muted: 'rgba(241,237,228,0.56)',
      line: 'rgba(241,237,228,0.2)',
      sealBg: '#b84237',
      sealFg: '#fbf6ec'
    },
    ink: {
      id: 'ink',
      name: '松烟',
      swatch: '#1f1d1a',
      bgTop: '#25221e',
      bgBot: '#161412',
      ink: '#efe8da',
      soft: 'rgba(239,232,218,0.78)',
      muted: 'rgba(239,232,218,0.52)',
      line: 'rgba(239,232,218,0.18)',
      sealBg: '#b13a30',
      sealFg: '#fbf6ec'
    }
  };

  var state = {
    open: false,
    theme: 'xuan',
    layout: 'vertical', // 'vertical' | 'horizontal'
    showNote: true,
    payload: null,
    modalEl: null,
    canvasEl: null
  };

  var SERIF = '"Noto Serif SC", "Songti SC", "STSong", "Kaiti SC", Georgia, serif';
  var SANS = '"Noto Sans SC", system-ui, -apple-system, sans-serif';

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function wrapHorizontal(ctx, text, maxWidth) {
    var chars = Array.from(cleanText(text));
    var lines = [];
    var line = '';
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function splitVerticalCols(text, maxChars) {
    var raw = cleanText(text);
    // 按标点优先切分竖列，更贴近古籍书签韵律
    var chars = Array.from(raw);
    var cols = [];
    var col = [];
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      col.push(ch);
      var isHard = (ch === '。' || ch === '！' || ch === '？' || ch === '；');
      var isSoft = (ch === '，' || ch === '：');
      if (col.length >= maxChars) {
        cols.push(col);
        col = [];
      } else if (isHard && col.length >= Math.max(4, Math.floor(maxChars * 0.4))) {
        cols.push(col);
        col = [];
      } else if (isSoft && col.length >= Math.max(6, Math.floor(maxChars * 0.65))) {
        cols.push(col);
        col = [];
      }
    }
    if (col.length) cols.push(col);
    return cols;
  }

  function drawVerticalChar(ctx, ch, cx, cy, fs) {
    // 竖排常见标点微调位置
    if (ch === '。' || ch === '，' || ch === '、' || ch === '；' || ch === '：') {
      ctx.fillText(ch, cx + fs * 0.34, cy - fs * 0.34);
    } else if (ch === '「' || ch === '『') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    } else if (ch === '」' || ch === '』') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    } else if (ch === '—' || ch === '－' || ch === '…') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    } else {
      ctx.fillText(ch, cx, cy);
    }
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function renderCanvas() {
    var canvas = state.canvasEl;
    var p = state.payload;
    if (!canvas || !p) return;

    var W = 900;
    var H = 1500;
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    var T = THEMES[state.theme] || THEMES.xuan;

    // 1. 宣纸底色与极淡肌理
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, T.bgTop);
    grad.addColorStop(1, T.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 极轻的纸纹细点
    ctx.fillStyle = state.theme === 'xuan' ? 'rgba(92,82,68,0.03)' : 'rgba(255,255,255,0.025)';
    for (var g = 0; g < 900; g++) {
      var gx = (g * 137) % W;
      var gy = (g * 293 + (g % 7) * 19) % H;
      ctx.fillRect(gx, gy, (g % 3) + 1, 1);
    }

    // 2. 双重极细素雅边栏
    ctx.strokeStyle = T.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(52, 52, W - 104, H - 104);
    ctx.lineWidth = 1;
    ctx.strokeRect(66, 66, W - 132, H - 132);

    // 四角极简折角线
    ctx.fillStyle = T.muted;
    ctx.font = '400 24px ' + SANS;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var dateStr = (function () {
      var d = new Date();
      return d.getFullYear() + ' · ' + String(d.getMonth() + 1).padStart(2, '0') + ' · ' + String(d.getDate()).padStart(2, '0');
    })();
    ctx.fillText(dateStr, W / 2, 126);

    ctx.strokeStyle = T.line;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 58, 158);
    ctx.lineTo(W / 2 + 58, 158);
    ctx.stroke();

    // 3. 主体金句排版
    var quote = cleanText(p.quote);
    if (quote.length > 130) quote = quote.slice(0, 126) + '…';
    var noteText = state.showNote ? cleanText(p.note) : '';

    ctx.fillStyle = T.ink;
    if (state.layout === 'vertical') {
      var fs = quote.length <= 24 ? 62 : (quote.length <= 44 ? 52 : (quote.length <= 72 ? 44 : 38));
      var maxChars = quote.length <= 24 ? 10 : (quote.length <= 44 ? 12 : 14);
      var cols = splitVerticalCols(quote, maxChars);
      var colCount = Math.max(1, cols.length);
      var colGap = Math.min(110, Math.max(66, (W - 240) / colCount));
      var totalW = (colCount - 1) * colGap;
      var maxColLen = 0;
      for (var mc = 0; mc < cols.length; mc++) {
        if (cols[mc].length > maxColLen) maxColLen = cols[mc].length;
      }
      var stepY = fs * 1.38;
      var blockH = maxColLen * stepY;
      var areaTop = 210;
      var areaBot = noteText ? 1080 : 1190;
      var startY = areaTop + Math.max(20, (areaBot - areaTop - blockH) / 2) + fs * 0.5;
      var rightX = W / 2 + totalW / 2;

      ctx.font = '500 ' + fs + 'px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (var c = 0; c < cols.length; c++) {
        var cx = rightX - c * colGap;
        var chars = cols[c];
        for (var r = 0; r < chars.length; r++) {
          drawVerticalChar(ctx, chars[r], cx, startY + r * stepY, fs);
        }
      }
    } else {
      var hfs = quote.length <= 28 ? 58 : (quote.length <= 54 ? 48 : 40);
      ctx.font = '500 ' + hfs + 'px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var lines = wrapHorizontal(ctx, quote, W - 210);
      var lh = hfs * 1.72;
      var hBlock = lines.length * lh;
      var hAreaTop = 260;
      var hAreaBot = noteText ? 1040 : 1160;
      var hStartY = hAreaTop + (hAreaBot - hAreaTop - hBlock) / 2 + lh * 0.45;
      for (var li = 0; li < lines.length; li++) {
        ctx.fillText(lines[li], W / 2, hStartY + li * lh);
      }
    }

    // 4. 可选启发小字
    var footY = 1230;
    if (noteText) {
      if (noteText.length > 56) noteText = noteText.slice(0, 54) + '…';
      ctx.strokeStyle = T.line;
      ctx.beginPath();
      ctx.moveTo(180, 1110);
      ctx.lineTo(W - 180, 1110);
      ctx.stroke();

      ctx.fillStyle = T.soft;
      ctx.font = '400 28px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var nLines = wrapHorizontal(ctx, noteText, W - 260).slice(0, 2);
      for (var ni = 0; ni < nLines.length; ni++) {
        ctx.fillText(nLines[ni], W / 2, 1160 + ni * 44);
      }
      footY = 1298;
    }

    // 5. 朱砂方印 + 出处 + 落款
    var sealChar = (p.seal || (p.bookName || '读').charAt(0)).slice(0, 1);
    var srcLine = '《' + cleanText(p.bookName || '国学经典') + '》'
      + (p.chapterLabel ? ' · ' + cleanText(p.chapterLabel) : '');

    ctx.fillStyle = T.ink;
    ctx.font = '500 30px ' + SERIF;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var sealSize = 56;
    var textW = ctx.measureText(srcLine).width;
    var groupW = sealSize + 22 + textW;
    var groupX = (W - groupW) / 2;

    drawRoundedRect(ctx, groupX, footY - sealSize / 2, sealSize, sealSize, 8);
    ctx.fillStyle = T.sealBg;
    ctx.fill();
    ctx.fillStyle = T.sealFg;
    ctx.font = '600 32px ' + SERIF;
    ctx.textAlign = 'center';
    ctx.fillText(sealChar, groupX + sealSize / 2, footY + 1);

    ctx.fillStyle = T.ink;
    ctx.font = '500 29px ' + SERIF;
    ctx.textAlign = 'left';
    ctx.fillText(srcLine, groupX + sealSize + 22, footY + 1);

    // 底部极淡品牌落款
    ctx.fillStyle = T.muted;
    ctx.font = '400 21px ' + SANS;
    ctx.textAlign = 'center';
    ctx.fillText('国 学 共 读  ·  开 卷 有 益', W / 2, 1396);
  }

  function showToast(msg) {
    var existing = document.getElementById('toast') || document.getElementById('siteToast');
    if (existing) {
      existing.textContent = msg;
      existing.classList.add('show');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(function () { existing.classList.remove('show'); }, 2200);
      return;
    }
    var el = document.createElement('div');
    el.className = 'ga-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('is-on'); }, 10);
    setTimeout(function () { el.classList.remove('is-on'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 250); }, 2200);
  }

  function ensureModal() {
    if (state.modalEl && state.modalEl.parentNode) return state.modalEl;
    var el = document.createElement('div');
    el.className = 'bm-mask';
    el.id = 'bmMask';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '生成金句书签图');
    el.innerHTML = ''
      + '<div class="bm-dialog">'
      + '  <div class="bm-head">'
      + '    <span class="bm-title">素雅金句书签</span>'
      + '    <button type="button" class="bm-x" data-bm="close" aria-label="关闭">×</button>'
      + '  </div>'
      + '  <div class="bm-stage"><canvas id="bmCanvas" class="bm-canvas"></canvas></div>'
      + '  <div class="bm-opts">'
      + '    <div class="bm-opt-row">'
      + '      <span class="bm-lbl">纸韵</span>'
      + '      <div class="bm-swatches">'
      + '        <button type="button" class="bm-chip" data-bm-theme="xuan"><i style="background:#f3ecdc"></i>宣纸</button>'
      + '        <button type="button" class="bm-chip" data-bm-theme="qing"><i style="background:#273e4b"></i>黛青</button>'
      + '        <button type="button" class="bm-chip" data-bm-theme="ink"><i style="background:#1f1d1a"></i>松烟</button>'
      + '      </div>'
      + '    </div>'
      + '    <div class="bm-opt-row">'
      + '      <span class="bm-lbl">版式</span>'
      + '      <div class="bm-swatches">'
      + '        <button type="button" class="bm-chip" data-bm-layout="vertical">竖排</button>'
      + '        <button type="button" class="bm-chip" data-bm-layout="horizontal">横排</button>'
      + '        <button type="button" class="bm-chip" data-bm="toggle-note" id="bmNoteToggle">含启发</button>'
      + '      </div>'
      + '    </div>'
      + '  </div>'
      + '  <div class="bm-acts">'
      + '    <button type="button" class="bm-btn ghost" data-bm="copy">复制原文</button>'
      + '    <button type="button" class="bm-btn primary" data-bm="save">保存高清书签</button>'
      + '  </div>'
      + '</div>';

    el.addEventListener('click', function (e) {
      if (e.target === el) { close(); return; }
      var th = e.target.closest ? e.target.closest('[data-bm-theme]') : null;
      if (th) {
        state.theme = th.getAttribute('data-bm-theme');
        syncControls();
        renderCanvas();
        return;
      }
      var ly = e.target.closest ? e.target.closest('[data-bm-layout]') : null;
      if (ly) {
        state.layout = ly.getAttribute('data-bm-layout');
        syncControls();
        renderCanvas();
        return;
      }
      var actEl = e.target.closest ? e.target.closest('[data-bm]') : null;
      if (!actEl) return;
      var act = actEl.getAttribute('data-bm');
      if (act === 'close') close();
      else if (act === 'toggle-note') {
        state.showNote = !state.showNote;
        syncControls();
        renderCanvas();
      } else if (act === 'copy') {
        copyQuote();
      } else if (act === 'save') {
        downloadPng();
      }
    });

    document.body.appendChild(el);
    state.modalEl = el;
    state.canvasEl = el.querySelector('#bmCanvas');
    return el;
  }

  function syncControls() {
    if (!state.modalEl) return;
    var thBtns = state.modalEl.querySelectorAll('[data-bm-theme]');
    for (var i = 0; i < thBtns.length; i++) {
      thBtns[i].classList.toggle('is-active', thBtns[i].getAttribute('data-bm-theme') === state.theme);
    }
    var lyBtns = state.modalEl.querySelectorAll('[data-bm-layout]');
    for (var j = 0; j < lyBtns.length; j++) {
      lyBtns[j].classList.toggle('is-active', lyBtns[j].getAttribute('data-bm-layout') === state.layout);
    }
    var nb = state.modalEl.querySelector('#bmNoteToggle');
    if (nb) {
      var hasNote = !!(state.payload && cleanText(state.payload.note));
      nb.style.display = hasNote ? '' : 'none';
      nb.classList.toggle('is-active', hasNote && state.showNote);
    }
  }

  function copyQuote() {
    if (!state.payload) return;
    var txt = '「' + cleanText(state.payload.quote) + '」\n——《' + cleanText(state.payload.bookName || '国学经典') + '》'
      + (state.payload.chapterLabel ? '·' + cleanText(state.payload.chapterLabel) : '');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        showToast('已复制原文');
      }).catch(function () { showToast('复制失败，请手动选中复制'); });
    } else {
      showToast('已准备原文，可长按复制');
    }
  }

  function downloadPng() {
    if (!state.canvasEl || !state.payload) return;
    var fname = '国学书签-' + cleanText(state.payload.bookName || '经典') + '.png';
    try {
      state.canvasEl.toBlob(function (blob) {
        if (!blob) { showToast('书签生成失败，请重试'); return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        showToast('已保存高清书签图');
      }, 'image/png');
    } catch (e) {
      showToast('当前环境暂不支持直接下载图片');
    }
  }

  function open(payload) {
    if (!payload || !cleanText(payload.quote)) return;
    state.payload = payload;
    state.showNote = !!cleanText(payload.note);
    state.open = true;
    // 若用户当前为暗色模式，默认从松烟深墨起步
    if (!open._initedTheme) {
      open._initedTheme = true;
      var t = document.documentElement.getAttribute('data-theme');
      if (t === 'dark') state.theme = 'ink';
    }
    var modal = ensureModal();
    syncControls();
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    renderCanvas();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        if (state.open) renderCanvas();
      }).catch(function () {});
    }
  }

  function close() {
    state.open = false;
    if (state.modalEl) state.modalEl.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) close();
  });

  window.GuoxueBookmark = {
    open: open,
    close: close
  };
})();

/* 国学经典共读 · 素雅金句书签图导出器（纯本地 Canvas 2D 2× 超清绘制 + 内置 ISO/IEC 18004 二维码引擎）
 * - 三种东方纸韵：宣纸 / 黛青 / 松烟
 * - 支持「竖排 / 横排」切换、「含启发」与「含二维码」开关
 * - 底部左侧朱砂印与出处、右侧素雅二维码印记（浅静区 + 主题深墨，高扫码率）
 * - 零外部网络依赖、无跨域污染、离线可用，一键导出高清 PNG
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
      sealFg: '#fbf6ec',
      qrBg: '#fdfaf3',
      qrFg: '#2a241d',
      qrBorder: 'rgba(92,82,68,0.22)'
    },
    qing: {
      id: 'qing',
      name: '黛青',
      swatch: '#273e4b',
      bgTop: '#2c4654',
      bgBot: '#1d303b',
      ink: '#f1ede4',
      soft: 'rgba(241,237,228,0.8)',
      muted: 'rgba(241,237,228,0.58)',
      line: 'rgba(241,237,228,0.2)',
      sealBg: '#b84237',
      sealFg: '#fbf6ec',
      qrBg: '#f4f1ea',
      qrFg: '#1b2f3a',
      qrBorder: 'rgba(241,237,228,0.34)'
    },
    ink: {
      id: 'ink',
      name: '松烟',
      swatch: '#1f1d1a',
      bgTop: '#25221e',
      bgBot: '#161412',
      ink: '#efe8da',
      soft: 'rgba(239,232,218,0.78)',
      muted: 'rgba(239,232,218,0.54)',
      line: 'rgba(239,232,218,0.18)',
      sealBg: '#b13a30',
      sealFg: '#fbf6ec',
      qrBg: '#f2ece0',
      qrFg: '#1e1b18',
      qrBorder: 'rgba(239,232,218,0.28)'
    }
  };

  /* ------------------------------------------------------------------ *
   * 紧凑纯本地 QR Code 编码器（ISO/IEC 18004, Byte 模式, ECC Level M, V1–V12）
   * ------------------------------------------------------------------ */
  var QR = (function () {
    // [totalDataCw, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters[]]
    var SPEC_M = {
      1:  [16,  10, 1, 16, 0,  0, []],
      2:  [28,  16, 1, 28, 0,  0, [6, 18]],
      3:  [44,  26, 1, 44, 0,  0, [6, 22]],
      4:  [64,  18, 2, 32, 0,  0, [6, 26]],
      5:  [86,  24, 2, 43, 0,  0, [6, 30]],
      6:  [108, 16, 4, 27, 0,  0, [6, 34]],
      7:  [124, 18, 4, 31, 0,  0, [6, 22, 38]],
      8:  [154, 22, 2, 38, 2, 39, [6, 24, 42]],
      9:  [182, 22, 3, 36, 2, 37, [6, 26, 46]],
      10: [216, 26, 4, 43, 1, 44, [6, 28, 50]],
      11: [254, 30, 1, 50, 4, 51, [6, 30, 54]],
      12: [290, 22, 6, 36, 2, 37, [6, 32, 58]]
    };

    var GF_EXP = new Array(512);
    var GF_LOG = new Array(256);
    (function initGf() {
      var x = 1;
      for (var i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
      }
      for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
    })();

    function gfMul(a, b) {
      return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
    }

    function polyMul(p, q) {
      var r = new Array(p.length + q.length - 1).fill(0);
      for (var i = 0; i < p.length; i++) {
        for (var j = 0; j < q.length; j++) {
          r[i + j] ^= gfMul(p[i], q[j]);
        }
      }
      return r;
    }

    function rsGenPoly(deg) {
      var g = [1];
      for (var i = 0; i < deg; i++) {
        g = polyMul(g, [1, GF_EXP[i]]);
      }
      return g;
    }

    function rsEncode(data, ecLen) {
      var gen = rsGenPoly(ecLen);
      var msg = data.slice();
      for (var z = 0; z < ecLen; z++) msg.push(0);
      for (var i = 0; i < data.length; i++) {
        var coef = msg[i];
        if (coef !== 0) {
          for (var j = 0; j < gen.length; j++) {
            msg[i + j] ^= gfMul(gen[j], coef);
          }
        }
      }
      return msg.slice(data.length);
    }

    function utf8Bytes(str) {
      if (typeof TextEncoder !== 'undefined') {
        return Array.from(new TextEncoder().encode(str));
      }
      var out = [];
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
          var c2 = str.charCodeAt(++i);
          var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      }
      return out;
    }

    function pickVersion(byteLen) {
      for (var v = 1; v <= 12; v++) {
        var dataCw = SPEC_M[v][0];
        var ccBits = v <= 9 ? 8 : 16;
        var cap = Math.floor((dataCw * 8 - 4 - ccBits) / 8);
        if (byteLen <= cap) return v;
      }
      return 0;
    }

    function buildCodewords(bytes, v) {
      var spec = SPEC_M[v];
      var totalData = spec[0];
      var ecLen = spec[1];
      var ccBits = v <= 9 ? 8 : 16;
      var bits = [];

      function pushBits(val, len) {
        for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
      }

      pushBits(4, 4); // Byte mode
      pushBits(bytes.length, ccBits);
      for (var i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

      var maxBits = totalData * 8;
      var term = Math.min(4, maxBits - bits.length);
      for (var t = 0; t < term; t++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);

      var data = [];
      for (var b = 0; b < bits.length; b += 8) {
        var byte = 0;
        for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[b + k];
        data.push(byte);
      }
      var padSeq = [0xec, 0x11];
      var pi = 0;
      while (data.length < totalData) {
        data.push(padSeq[pi % 2]);
        pi++;
      }

      // 分块并计算 Reed-Solomon 纠错码字
      var g1b = spec[2], g1d = spec[3], g2b = spec[4], g2d = spec[5];
      var dataBlocks = [];
      var ecBlocks = [];
      var offset = 0;
      for (var a = 0; a < g1b; a++) {
        var db1 = data.slice(offset, offset + g1d);
        offset += g1d;
        dataBlocks.push(db1);
        ecBlocks.push(rsEncode(db1, ecLen));
      }
      for (var c = 0; c < g2b; c++) {
        var db2 = data.slice(offset, offset + g2d);
        offset += g2d;
        dataBlocks.push(db2);
        ecBlocks.push(rsEncode(db2, ecLen));
      }

      // 交织输出
      var out = [];
      var maxD = Math.max(g1d, g2d);
      for (var col = 0; col < maxD; col++) {
        for (var bi = 0; bi < dataBlocks.length; bi++) {
          if (col < dataBlocks[bi].length) out.push(dataBlocks[bi][col]);
        }
      }
      for (var ec = 0; ec < ecLen; ec++) {
        for (var ej = 0; ej < ecBlocks.length; ej++) {
          out.push(ecBlocks[ej][ec]);
        }
      }
      return out;
    }

    function bchFormatInfo(mask) {
      // EC Level M => 00
      var data = (0 << 3) | mask;
      var rem = data << 10;
      for (var i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) rem ^= (0x537 << (i - 10));
      }
      return ((data << 10) | rem) ^ 0x5412;
    }

    function bchVersionInfo(v) {
      var rem = v << 12;
      for (var i = 17; i >= 12; i--) {
        if ((rem >> i) & 1) rem ^= (0x1f25 << (i - 12));
      }
      return (v << 12) | rem;
    }

    function createBaseMatrix(v) {
      var n = 17 + 4 * v;
      var grid = [];
      var func = [];
      for (var r = 0; r < n; r++) {
        grid.push(new Array(n).fill(0));
        func.push(new Array(n).fill(false));
      }

      function setFunc(rr, cc, val) {
        if (rr < 0 || rr >= n || cc < 0 || cc >= n) return;
        grid[rr][cc] = val ? 1 : 0;
        func[rr][cc] = true;
      }

      // 定位图案 + 分隔带
      function drawFinder(r0, c0) {
        for (var dr = -1; dr <= 7; dr++) {
          for (var dc = -1; dc <= 7; dc++) {
            var inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            var dark = false;
            if (inOuter) {
              var maxD = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
              dark = (maxD === 3 || maxD <= 1);
            }
            setFunc(r0 + dr, c0 + dc, dark);
          }
        }
      }
      drawFinder(0, 0);
      drawFinder(0, n - 7);
      drawFinder(n - 7, 0);

      // 校正图案
      var align = SPEC_M[v][6];
      var lastIdx = align.length - 1;
      for (var ai = 0; ai < align.length; ai++) {
        for (var aj = 0; aj < align.length; aj++) {
          if ((ai === 0 && aj === 0) || (ai === 0 && aj === lastIdx) || (ai === lastIdx && aj === 0)) continue;
          var cr = align[ai], cc = align[aj];
          for (var dr = -2; dr <= 2; dr++) {
            for (var dc = -2; dc <= 2; dc++) {
              var md = Math.max(Math.abs(dr), Math.abs(dc));
              setFunc(cr + dr, cc + dc, md === 2 || md === 0);
            }
          }
        }
      }

      // 定位时序线
      for (var ti = 8; ti < n - 8; ti++) {
        var isDark = (ti % 2 === 0);
        if (!func[6][ti]) setFunc(6, ti, isDark);
        if (!func[ti][6]) setFunc(ti, 6, isDark);
      }

      // 固定暗模块
      setFunc(4 * v + 9, 8, true);

      // 预留格式信息区
      for (var fi = 0; fi < 9; fi++) {
        if (!func[8][fi]) setFunc(8, fi, false);
        if (!func[fi][8]) setFunc(fi, 8, false);
      }
      for (var fj = 0; fj < 8; fj++) {
        if (!func[8][n - 1 - fj]) setFunc(8, n - 1 - fj, false);
        if (!func[n - 1 - fj][8]) setFunc(n - 1 - fj, 8, false);
      }

      // 版本信息（V7+）
      if (v >= 7) {
        var vInfo = bchVersionInfo(v);
        for (var vi = 0; vi < 18; vi++) {
          var bit = ((vInfo >> vi) & 1) === 1;
          var vr = Math.floor(vi / 3);
          var vc = n - 11 + (vi % 3);
          setFunc(vr, vc, bit);
          setFunc(vc, vr, bit);
        }
      }

      return { n: n, grid: grid, func: func };
    }

    function applyFormatInfo(grid, n, mask) {
      var info = bchFormatInfo(mask);
      for (var i = 0; i < 15; i++) {
        var bit = (info >> i) & 1;
        // 垂直（左上 → 左下）
        if (i < 6) grid[i][8] = bit;
        else if (i < 8) grid[i + 1][8] = bit;
        else grid[n - 15 + i][8] = bit;
        // 水平（右上 → 左上）
        if (i < 8) grid[8][n - i - 1] = bit;
        else if (i < 9) grid[8][15 - i - 1 + 1] = bit;
        else grid[8][15 - i - 1] = bit;
      }
    }

    function maskBit(mask, r, c) {
      switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
        case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
        case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
      }
      return false;
    }

    function placeData(base, codewords) {
      var n = base.n;
      var grid = base.grid;
      var func = base.func;
      var totalBits = codewords.length * 8;
      var bi = 0;
      var up = true;
      for (var col = n - 1; col > 0; col -= 2) {
        if (col === 6) col = 5;
        for (var step = 0; step < n; step++) {
          var row = up ? (n - 1 - step) : step;
          for (var dx = 0; dx < 2; dx++) {
            var c = col - dx;
            if (!func[row][c]) {
              var bit = 0;
              if (bi < totalBits) {
                bit = (codewords[bi >> 3] >> (7 - (bi & 7))) & 1;
              }
              grid[row][c] = bit;
              bi++;
            }
          }
        }
        up = !up;
      }
    }

    function calcPenalty(grid, n) {
      var pen = 0;
      // 规则 1：同色连续 ≥ 5
      for (var r = 0; r < n; r++) {
        var run = 1;
        for (var c = 1; c < n; c++) {
          if (grid[r][c] === grid[r][c - 1]) run++;
          else { if (run >= 5) pen += 3 + (run - 5); run = 1; }
        }
        if (run >= 5) pen += 3 + (run - 5);
      }
      for (var cc = 0; cc < n; cc++) {
        var crun = 1;
        for (var rr = 1; rr < n; rr++) {
          if (grid[rr][cc] === grid[rr - 1][cc]) crun++;
          else { if (crun >= 5) pen += 3 + (crun - 5); crun = 1; }
        }
        if (crun >= 5) pen += 3 + (crun - 5);
      }
      // 规则 2：2×2 同色块
      for (var r2 = 0; r2 < n - 1; r2++) {
        for (var c2 = 0; c2 < n - 1; c2++) {
          var v = grid[r2][c2];
          if (v === grid[r2][c2 + 1] && v === grid[r2 + 1][c2] && v === grid[r2 + 1][c2 + 1]) pen += 3;
        }
      }
      // 规则 3：类似定位图案 1:1:3:1:1
      function checkPat(arr) {
        var count = 0;
        for (var i = 0; i <= arr.length - 11; i++) {
          var a = arr[i], b = arr[i + 1], c0 = arr[i + 2], d = arr[i + 3], e = arr[i + 4], f = arr[i + 5], g = arr[i + 6], h = arr[i + 7], ii = arr[i + 8], j = arr[i + 9], k = arr[i + 10];
          if (a === 1 && b === 0 && c0 === 1 && d === 1 && e === 1 && f === 0 && g === 1 && h === 0 && ii === 0 && j === 0 && k === 0) count += 40;
          else if (a === 0 && b === 0 && c0 === 0 && d === 0 && e === 1 && f === 0 && g === 1 && h === 1 && ii === 1 && j === 0 && k === 1) count += 40;
        }
        return count;
      }
      var colBuf = new Array(n);
      for (var r3 = 0; r3 < n; r3++) {
        pen += checkPat(grid[r3]);
        for (var k3 = 0; k3 < n; k3++) colBuf[k3] = grid[k3][r3];
        pen += checkPat(colBuf);
      }
      // 规则 4：暗模块比例偏离 50%
      var dark = 0;
      for (var r4 = 0; r4 < n; r4++) {
        for (var c4 = 0; c4 < n; c4++) if (grid[r4][c4]) dark++;
      }
      var pct = Math.floor((Math.abs(dark * 200 / (n * n) - 100)) / 5);
      pen += pct * 10;
      return pen;
    }

    function encode(text) {
      var bytes = utf8Bytes(String(text || ''));
      if (!bytes.length) return null;
      var v = pickVersion(bytes.length);
      if (!v) return null;
      var cw = buildCodewords(bytes, v);
      var base = createBaseMatrix(v);
      placeData(base, cw);

      var bestGrid = null;
      var bestPen = Infinity;
      var n = base.n;
      for (var mask = 0; mask < 8; mask++) {
        var g = base.grid.map(function (row) { return row.slice(); });
        for (var r = 0; r < n; r++) {
          for (var c = 0; c < n; c++) {
            if (!base.func[r][c] && maskBit(mask, r, c)) {
              g[r][c] ^= 1;
            }
          }
        }
        applyFormatInfo(g, n, mask);
        var pen = calcPenalty(g, n);
        if (pen < bestPen) {
          bestPen = pen;
          bestGrid = g;
        }
      }
      return { size: n, version: v, modules: bestGrid };
    }

    return { encode: encode };
  })();

  var LS_BM_SHOW_AUTHOR = 'guoxue_bm_show_author';
  var LS_BM_AUTHOR_NAME = 'guoxue_bm_author_name';

  function loadShowAuthor() {
    try { return localStorage.getItem(LS_BM_SHOW_AUTHOR) === '1'; } catch (e) { return false; }
  }
  function defaultAuthorName() {
    try {
      var saved = (localStorage.getItem(LS_BM_AUTHOR_NAME) || '').trim();
      if (saved) return saved;
    } catch (e) {}
    try {
      var u = window.GuoxueAccount && window.GuoxueAccount.getUser ? window.GuoxueAccount.getUser() : null;
      if (u && u.email) return String(u.email).split('@')[0].slice(0, 18);
      if (u && u.user_metadata && u.user_metadata.name) return String(u.user_metadata.name).trim().slice(0, 18);
    } catch (e) {}
    return '共读读者';
  }
  function formatCnFolioDate(d) {
    var digits = '〇一二三四五六七八九';
    var y = String(d.getFullYear()).split('').map(function (ch) { return digits[+ch] || ch; }).join('');
    var months = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
    var day = d.getDate();
    var dayStr = day <= 10 ? ('初' + ['','一','二','三','四','五','六','七','八','九','十'][day])
      : day < 20 ? ('十' + digits[day - 10])
      : day === 20 ? '二十'
      : day < 30 ? ('廿' + digits[day - 20])
      : day === 30 ? '三十' : '三十一';
    return y + ' · ' + months[d.getMonth()] + '月' + dayStr;
  }

  var state = {
    open: false,
    theme: 'xuan',
    layout: 'vertical', // 'vertical' | 'horizontal'
    showNote: true,
    showQr: true,
    showAuthor: loadShowAuthor(),
    authorName: defaultAuthorName(),
    payload: null,
    modalEl: null,
    canvasEl: null,
    viewerEl: null,
    viewerOpen: false
  };

  var SERIF = '"Noto Serif SC", "Songti SC", "STSong", "Kaiti SC", Georgia, serif';
  var SANS = '"Noto Sans SC", system-ui, -apple-system, sans-serif';

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function resolveShareUrl(p) {
    var raw = p && p.url ? String(p.url).trim() : '';
    if (raw) {
      if (/^https?:\/\//i.test(raw)) return raw;
      try {
        return new URL(raw, window.location.origin).href;
      } catch (e) {}
    }
    try {
      return window.location.href;
    } catch (e) {
      return '';
    }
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

  function fitTextEllipsis(ctx, text, maxWidth) {
    var s = cleanText(text);
    if (ctx.measureText(s).width <= maxWidth) return s;
    var chars = Array.from(s);
    while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxWidth) {
      chars.pop();
    }
    return chars.join('') + '…';
  }

  function splitVerticalCols(text, maxChars) {
    var raw = cleanText(text);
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
    if (ch === '。' || ch === '，' || ch === '、' || ch === '；' || ch === '：') {
      ctx.fillText(ch, cx + fs * 0.34, cy - fs * 0.34);
    } else if (ch === '「' || ch === '『' || ch === '」' || ch === '』' || ch === '—' || ch === '－' || ch === '…') {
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

  function drawQrBadge(ctx, qr, rightX, centerY, T) {
    var n = qr.size;
    // 整数像素缩放，保留规范 4 模块静区，避免模糊与反色识别失败
    var modPx = Math.max(2, Math.floor(172 / (n + 8)));
    var matrixPx = n * modPx;
    var pad = Math.max(4 * modPx, 10);
    var boxSize = matrixPx + pad * 2;
    var boxX = Math.round(rightX - boxSize);
    var boxY = Math.round(centerY - boxSize / 2);

    ctx.save();
    drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, 6);
    ctx.fillStyle = T.qrBg;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = T.qrBorder;
    ctx.stroke();

    var ox = Math.round(boxX + (boxSize - matrixPx) / 2);
    var oy = Math.round(boxY + (boxSize - matrixPx) / 2);
    ctx.fillStyle = T.qrFg;
    for (var r = 0; r < n; r++) {
      var row = qr.modules[r];
      for (var c = 0; c < n; c++) {
        if (row[c]) {
          ctx.fillRect(ox + c * modPx, oy + r * modPx, modPx, modPx);
        }
      }
    }
    ctx.restore();
    return { x: boxX, y: boxY, size: boxSize };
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

    var shareUrl = state.showQr ? resolveShareUrl(p) : '';
    var qrObj = (state.showQr && shareUrl) ? QR.encode(shareUrl) : null;

    // 1. 宣纸底色与极淡肌理
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, T.bgTop);
    grad.addColorStop(1, T.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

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

    // 典雅刊头日期（双细线夹汉字年号式排版，去生硬数字横杠）
    var folioDate = formatCnFolioDate(new Date());
    ctx.font = '400 22px ' + SERIF;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var dateW = ctx.measureText(folioDate).width;
    var flankGap = 24;
    var flankLen = Math.min(110, Math.max(48, (W - 220 - dateW) / 2 - flankGap));
    ctx.strokeStyle = T.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(W / 2 - dateW / 2 - flankGap - flankLen, 126);
    ctx.lineTo(W / 2 - dateW / 2 - flankGap, 126);
    ctx.moveTo(W / 2 + dateW / 2 + flankGap, 126);
    ctx.lineTo(W / 2 + dateW / 2 + flankGap + flankLen, 126);
    ctx.stroke();

    ctx.fillStyle = T.muted;
    ctx.fillText(folioDate, W / 2, 126);

    // 3. 主体金句排版（开启二维码时略微上收，为落款留出从容呼吸空间）
    var quote = cleanText(p.quote);
    if (quote.length > 130) quote = quote.slice(0, 126) + '…';
    var noteText = state.showNote ? cleanText(p.note) : '';

    var quoteTop = 200;
    var quoteBot = qrObj ? (noteText ? 1004 : 1134) : (noteText ? 1076 : 1188);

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
      var maxBlockH = quoteBot - quoteTop - 24;
      if (blockH > maxBlockH && maxColLen > 0) {
        var scale = maxBlockH / blockH;
        fs = Math.max(30, Math.floor(fs * scale));
        stepY = fs * 1.36;
        blockH = maxColLen * stepY;
      }
      var startY = quoteTop + Math.max(16, (quoteBot - quoteTop - blockH) / 2) + fs * 0.5;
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
      var hAreaTop = quoteTop + 40;
      var hStartY = hAreaTop + (quoteBot - hAreaTop - hBlock) / 2 + lh * 0.45;
      for (var li = 0; li < lines.length; li++) {
        ctx.fillText(lines[li], W / 2, hStartY + li * lh);
      }
    }

    // 4. 可选启发小字
    if (noteText) {
      if (noteText.length > 56) noteText = noteText.slice(0, 54) + '…';
      var noteDivY = qrObj ? 1030 : 1106;
      ctx.strokeStyle = T.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(180, noteDivY);
      ctx.lineTo(W - 180, noteDivY);
      ctx.stroke();

      ctx.fillStyle = T.soft;
      ctx.font = '400 27px ' + SERIF;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var nLines = wrapHorizontal(ctx, noteText, W - 260).slice(0, 2);
      var noteY0 = nLines.length === 1 ? noteDivY + 56 : noteDivY + 46;
      for (var ni = 0; ni < nLines.length; ni++) {
        ctx.fillText(nLines[ni], W / 2, noteY0 + ni * 42);
      }
    }

    // 5. 落款区：去除红底章节印章，统一素雅《书名·章节》格式 + 可选署名
    var rawBook = cleanText(p.bookName || '国学经典').replace(/[《》]/g, '');
    var rawCh = cleanText(p.chapterLabel || '');
    var srcLine = rawCh ? ('《' + rawBook + '·' + rawCh + '》') : ('《' + rawBook + '》');
    var authorTxt = state.showAuthor ? cleanText(state.authorName || defaultAuthorName()).slice(0, 18) : '';

    if (qrObj) {
      var colophonLineY = 1172;
      ctx.strokeStyle = T.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(112, colophonLineY);
      ctx.lineTo(W - 112, colophonLineY);
      ctx.stroke();

      // 右侧二维码印记
      var qrRight = W - 112;
      var qrCenterY = 1288;
      var qrBox = drawQrBadge(ctx, qrObj, qrRight, qrCenterY, T);

      ctx.fillStyle = T.muted;
      ctx.font = '400 19px ' + SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('扫码共读此篇', qrBox.x + qrBox.size / 2, qrBox.y + qrBox.size + 24);

      // 左侧素雅《书名·章节》+ 可选读者署名 + 品牌落款
      var leftX = 112;
      var textMaxW = Math.max(240, qrBox.x - leftX - 42);
      var srcY = authorTxt ? (qrBox.y + 42) : (qrBox.y + 56);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = T.ink;
      var srcFontSize = 31;
      ctx.font = '600 ' + srcFontSize + 'px ' + SERIF;
      while (srcFontSize > 22 && ctx.measureText(srcLine).width > textMaxW) {
        srcFontSize -= 2;
        ctx.font = '600 ' + srcFontSize + 'px ' + SERIF;
      }
      ctx.fillText(fitTextEllipsis(ctx, srcLine, textMaxW), leftX, srcY);

      if (authorTxt) {
        ctx.fillStyle = T.soft;
        ctx.font = '400 22px ' + SERIF;
        ctx.fillText(fitTextEllipsis(ctx, '— ' + authorTxt + ' 摘录', textMaxW), leftX, srcY + 46);
      }

      // 与右侧「扫码共读此篇」基线呼应
      ctx.fillStyle = T.muted;
      ctx.font = '400 20px ' + SANS;
      ctx.textAlign = 'left';
      ctx.fillText('国 学 共 读  ·  开 卷 有 益', leftX, qrBox.y + qrBox.size + 24);
    } else {
      var footY = noteText ? 1272 : 1218;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = T.ink;
      var cFontSize = 31;
      ctx.font = '600 ' + cFontSize + 'px ' + SERIF;
      while (cFontSize > 22 && ctx.measureText(srcLine).width > W - 220) {
        cFontSize -= 2;
        ctx.font = '600 ' + cFontSize + 'px ' + SERIF;
      }
      ctx.fillText(fitTextEllipsis(ctx, srcLine, W - 220), W / 2, footY);

      if (authorTxt) {
        ctx.fillStyle = T.soft;
        ctx.font = '400 22px ' + SERIF;
        ctx.fillText('— ' + authorTxt + ' 摘录', W / 2, footY + 48);
      }

      ctx.fillStyle = T.muted;
      ctx.font = '400 21px ' + SANS;
      ctx.textAlign = 'center';
      ctx.fillText('国 学 共 读  ·  开 卷 有 益', W / 2, 1396);
    }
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
      + '  <div class="bm-stage">'
      + '    <canvas id="bmCanvas" class="bm-canvas" role="button" tabindex="0" aria-label="放大查看书签图"></canvas>'
      + '    <button type="button" class="bm-zoom" data-bm="zoom" aria-label="放大查看" title="放大查看">'
      + '      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.3" cy="10.3" r="6.6"/><path d="M15.2 15.2 20 20"/><path d="M10.3 7.3v6M7.3 10.3h6"/></svg>'
      + '    </button>'
      + '  </div>'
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
      + '      </div>'
      + '    </div>'
      + '    <div class="bm-opt-row">'
      + '      <span class="bm-lbl">附注</span>'
      + '      <div class="bm-swatches">'
      + '        <button type="button" class="bm-chip" data-bm="toggle-note" id="bmNoteToggle">含启发</button>'
      + '        <button type="button" class="bm-chip" data-bm="toggle-qr" id="bmQrToggle">含二维码</button>'
      + '        <button type="button" class="bm-chip" data-bm="toggle-author" id="bmAuthorToggle">含署名</button>'
      + '      </div>'
      + '    </div>'
      + '    <div class="bm-opt-row" id="bmAuthorRow" hidden>'
      + '      <span class="bm-lbl">署名</span>'
      + '      <input type="text" id="bmAuthorInput" class="bm-author-input" maxlength="18" placeholder="输入署名（留空用账号名）" aria-label="书签署名">'
      + '    </div>'
      + '  </div>'
      + '  <div class="bm-acts">'
      + '    <button type="button" class="bm-btn ghost" data-bm="share" id="bmShareBtn">分享图片</button>'
      + '    <button type="button" class="bm-btn ghost" data-bm="copy">复制原文</button>'
      + '    <button type="button" class="bm-btn primary" data-bm="save">保存高清书签</button>'
      + '  </div>'
      + '</div>'
      + '<div class="bm-viewer" id="bmViewer" aria-hidden="true" role="dialog" aria-label="书签大图">'
      + '  <button type="button" class="bm-viewer-x" data-bm="viewer-close" aria-label="关闭大图">×</button>'
      + '  <img class="bm-viewer-img" id="bmViewerImg" alt="书签大图">'
      + '</div>';

    el.addEventListener('click', function (e) {
      if (e.target === el) { close(); return; }
      if (e.target === state.viewerEl) { closeViewer(); return; }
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
      } else if (act === 'toggle-qr') {
        var next = !state.showQr;
        if (next && !QR.encode(resolveShareUrl(state.payload))) {
          showToast('当前链接过长，暂无法生成二维码');
          return;
        }
        state.showQr = next;
        syncControls();
        renderCanvas();
      } else if (act === 'toggle-author') {
        state.showAuthor = !state.showAuthor;
        try { localStorage.setItem(LS_BM_SHOW_AUTHOR, state.showAuthor ? '1' : '0'); } catch (err) {}
        if (state.showAuthor && !state.authorName) state.authorName = defaultAuthorName();
        syncControls();
        renderCanvas();
      } else if (act === 'copy') {
        copyQuote();
      } else if (act === 'share') {
        sharePng();
      } else if (act === 'save') {
        downloadPng();
      } else if (act === 'zoom') {
        openViewer();
      } else if (act === 'viewer-close') {
        closeViewer();
      }
    });

    var ai = el.querySelector('#bmAuthorInput');
    if (ai) {
      ai.addEventListener('input', function () {
        state.authorName = ai.value.trim().slice(0, 18);
        try { localStorage.setItem(LS_BM_AUTHOR_NAME, state.authorName); } catch (err) {}
        renderCanvas();
      });
    }

    document.body.appendChild(el);
    state.modalEl = el;
    state.canvasEl = el.querySelector('#bmCanvas');
    state.viewerEl = el.querySelector('#bmViewer');
    if (state.canvasEl) {
      state.canvasEl.addEventListener('click', function () { openViewer(); });
      state.canvasEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(); }
      });
    }
    return el;
  }

  function openViewer() {
    if (!state.canvasEl || !state.viewerEl) return;
    var img = state.viewerEl.querySelector('#bmViewerImg');
    if (!img) return;
    try {
      img.src = state.canvasEl.toDataURL('image/png');
    } catch (e) {
      return;
    }
    state.viewerOpen = true;
    state.viewerEl.classList.add('is-open');
    state.viewerEl.setAttribute('aria-hidden', 'false');
  }

  function closeViewer() {
    if (!state.viewerEl) return;
    state.viewerOpen = false;
    state.viewerEl.classList.remove('is-open');
    state.viewerEl.setAttribute('aria-hidden', 'true');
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
    var qb = state.modalEl.querySelector('#bmQrToggle');
    if (qb) {
      qb.classList.toggle('is-active', !!state.showQr);
    }
    var ab = state.modalEl.querySelector('#bmAuthorToggle');
    if (ab) {
      ab.classList.toggle('is-active', !!state.showAuthor);
    }
    var ar = state.modalEl.querySelector('#bmAuthorRow');
    var ai = state.modalEl.querySelector('#bmAuthorInput');
    if (ar) ar.hidden = !state.showAuthor;
    if (ai && document.activeElement !== ai) ai.value = state.authorName || defaultAuthorName();
    var shb = state.modalEl.querySelector('#bmShareBtn');
    if (shb) {
      var canShare = canShareImage();
      shb.style.display = canShare ? '' : 'none';
      var acts = shb.parentNode;
      if (acts) acts.classList.toggle('has-share', canShare);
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

  function canShareImage() {
    if (!navigator.share || !navigator.canShare || typeof File !== 'function') return false;
    try {
      var probe = new File([new Blob([''], { type: 'image/png' })], 'probe.png', { type: 'image/png' });
      return navigator.canShare({ files: [probe] });
    } catch (e) {
      return false;
    }
  }

  function sharePng() {
    if (!state.canvasEl || !state.payload) return;
    var p = state.payload;
    var text = '「' + cleanText(p.quote) + '」\n——《' + cleanText(p.bookName || '国学经典') + '》'
      + (p.chapterLabel ? '·' + cleanText(p.chapterLabel) : '');
    var url = resolveShareUrl(p);
    try {
      state.canvasEl.toBlob(function (blob) {
        if (!blob) { showToast('书签生成失败，请重试'); return; }
        var file = new File([blob], '国学书签-' + cleanText(p.bookName || '经典') + '.png', { type: 'image/png' });
        navigator.share({ files: [file], title: '国学共读', text: text, url: url }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          downloadPng();
        });
      }, 'image/png');
    } catch (e) {
      downloadPng();
    }
  }

  function open(payload) {
    if (!payload || !cleanText(payload.quote)) return;
    state.payload = payload;
    state.showNote = !!cleanText(payload.note);
    state.showQr = true;
    state.showAuthor = loadShowAuthor();
    state.authorName = defaultAuthorName();
    state.open = true;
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
    closeViewer();
    state.open = false;
    if (state.modalEl) state.modalEl.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !state.open) return;
    if (state.viewerOpen) { closeViewer(); return; }
    close();
  });

  window.GuoxueBookmark = {
    open: open,
    close: close,
    _encodeQr: QR.encode
  };
})();

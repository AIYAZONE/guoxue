/* 国学经典共读 · 经典听读（Web Speech 逐句朗读引擎）
 * - 优先选取系统中文普通话自然音色，零外部 API 依赖、离线可用
 * - 非破坏性高亮：柔和淡染当前段落 + 底部迷你播控条同步显示当前朗读句
 * - 支持 0.75× / 1.0× / 1.15× / 1.3× 调速、上/下句跳转、自动连播下一章
 * - 平时完全隐藏，仅在播放时浮现纤细播控条（不打扰正文阅读）
 */
(function () {
  'use strict';

  var LS_RATE = 'guoxue_audio_rate';
  var RATES = [0.75, 1.0, 1.15, 1.3];

  var state = {
    supported: typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function',
    active: false,
    playing: false,
    paused: false,
    mode: '', // 'quote' | 'chapter'
    title: '',
    queue: [], // [{ text, el }]
    index: 0,
    rate: 1.0,
    autoNext: true,
    onChapterEnd: null,
    activeEl: null,
    barEl: null,
    voice: null,
    token: 0
  };

  try {
    var savedRate = parseFloat(localStorage.getItem(LS_RATE) || '1');
    if (RATES.indexOf(savedRate) >= 0) state.rate = savedRate;
  } catch (e) {}

  function pickVoice() {
    if (!state.supported) return null;
    var voices = [];
    try { voices = window.speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
    if (!voices.length) return null;
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < voices.length; i++) {
      var v = voices[i];
      var lang = String(v.lang || '').toLowerCase();
      var name = String(v.name || '');
      if (lang.indexOf('zh') !== 0 && !/chinese|mandarin|中文|普通话/i.test(name)) continue;
      var sc = 1;
      if (lang === 'zh-cn' || lang === 'zh_cn') sc += 5;
      else if (lang.indexOf('zh-hans') === 0 || lang.indexOf('cmn') === 0) sc += 4;
      if (/natural|online|enhanced|neural|ting-ting|tingting|xiaoxiao|yunxi|meijia/i.test(name)) sc += 4;
      if (v.localService) sc += 1;
      if (sc > bestScore) { bestScore = sc; best = v; }
    }
    return best;
  }

  if (state.supported) {
    state.voice = pickVoice();
    if (window.speechSynthesis.addEventListener) {
      window.speechSynthesis.addEventListener('voiceschanged', function () {
        state.voice = pickVoice();
      });
    } else {
      window.speechSynthesis.onvoiceschanged = function () {
        state.voice = pickVoice();
      };
    }
  }

  function cleanElementText(el) {
    if (!el) return '';
    var clone = el.cloneNode(true);
    var rts = clone.querySelectorAll('rt, rp, button, .para-act-bar, .para-marks, .gloss-dot');
    for (var i = 0; i < rts.length; i++) {
      if (rts[i].parentNode) rts[i].parentNode.removeChild(rts[i]);
    }
    return String(clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function splitSentences(text) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    var parts = clean.match(/[^。！？；\n]+[。！？；”」』]*/g) || [clean];
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i].trim();
      if (!s) continue;
      // 如果单句极长（>90字），按逗号再温和拆分便于听读跟读
      if (s.length > 96) {
        var sub = s.match(/[^，,]+[，,]*/g) || [s];
        var buf = '';
        for (var j = 0; j < sub.length; j++) {
          if ((buf + sub[j]).length > 72 && buf) {
            out.push(buf.trim());
            buf = sub[j];
          } else {
            buf += sub[j];
          }
        }
        if (buf.trim()) out.push(buf.trim());
      } else {
        out.push(s);
      }
    }
    return out;
  }

  function notifyListeners() {
    try {
      document.dispatchEvent(new CustomEvent('guoxue:audio-state', {
        detail: {
          active: state.active,
          playing: state.playing,
          paused: state.paused,
          mode: state.mode,
          title: state.title,
          index: state.index,
          total: state.queue.length,
          rate: state.rate
        }
      }));
    } catch (e) {}
  }

  function clearActiveHighlight() {
    if (state.activeEl) {
      state.activeEl.classList.remove('is-audio-active');
      state.activeEl = null;
    }
  }

  function setActiveHighlight(el) {
    if (state.activeEl === el) return;
    clearActiveHighlight();
    if (el) {
      el.classList.add('is-audio-active');
      state.activeEl = el;
      try {
        var rect = el.getBoundingClientRect();
        var vh = window.innerHeight || 720;
        if (rect.top < 72 || rect.bottom > vh - 120) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (e) {}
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
    el.setAttribute('role', 'status');
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('is-on'); }, 10);
    setTimeout(function () { el.classList.remove('is-on'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 250); }, 2200);
  }

  function ensureBar() {
    if (state.barEl && state.barEl.parentNode) return state.barEl;
    var el = document.createElement('div');
    el.className = 'ga-bar';
    el.id = 'gaBar';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', '经典听读播控栏');
    el.innerHTML = ''
      + '<div class="ga-bar-inner">'
      + '  <div class="ga-meta">'
      + '    <div class="ga-head">'
      + '      <span class="ga-title" id="gaTitle"></span>'
      + '      <span class="ga-idx" id="gaIdx"></span>'
      + '    </div>'
      + '    <div class="ga-line" id="gaLine"></div>'
      + '  </div>'
      + '  <div class="ga-ctrl">'
      + '    <button type="button" class="ga-btn" data-ga="prev" aria-label="上一句" title="上一句">‹</button>'
      + '    <button type="button" class="ga-btn is-play" data-ga="toggle" id="gaToggleBtn" aria-label="暂停或继续" title="暂停 / 继续">⏸</button>'
      + '    <button type="button" class="ga-btn" data-ga="next" aria-label="下一句" title="下一句">›</button>'
      + '    <button type="button" class="ga-rate" data-ga="rate" id="gaRateBtn" title="切换语速">1×</button>'
      + '    <button type="button" class="ga-btn ga-close" data-ga="stop" aria-label="停止听读" title="关闭听读">×</button>'
      + '  </div>'
      + '</div>';
    el.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-ga]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-ga');
      if (act === 'toggle') togglePause();
      else if (act === 'prev') jump(-1);
      else if (act === 'next') jump(1);
      else if (act === 'rate') cycleRate();
      else if (act === 'stop') stop();
    });
    document.body.appendChild(el);
    state.barEl = el;
    return el;
  }

  function renderBar() {
    if (!state.active) {
      if (state.barEl) state.barEl.classList.remove('is-open');
      document.body.classList.remove('has-ga-bar');
      return;
    }
    var bar = ensureBar();
    var item = state.queue[state.index] || { text: '' };
    var tEl = bar.querySelector('#gaTitle');
    var iEl = bar.querySelector('#gaIdx');
    var lEl = bar.querySelector('#gaLine');
    var pBtn = bar.querySelector('#gaToggleBtn');
    var rBtn = bar.querySelector('#gaRateBtn');
    if (tEl) tEl.textContent = state.title || '经典听读';
    if (iEl) iEl.textContent = state.queue.length > 1 ? ((state.index + 1) + '/' + state.queue.length) : '';
    if (lEl) lEl.textContent = item.text || '';
    if (pBtn) {
      pBtn.textContent = state.paused ? '▶' : '⏸';
      pBtn.setAttribute('aria-label', state.paused ? '继续朗读' : '暂停朗读');
    }
    if (rBtn) rBtn.textContent = (state.rate === 1 ? '1' : String(state.rate)) + '×';
    bar.classList.add('is-open');
    document.body.classList.add('has-ga-bar');
  }

  function speakCurrent() {
    if (!state.active || !state.supported) return;
    if (state.index < 0) state.index = 0;
    if (state.index >= state.queue.length) {
      var cb = state.mode === 'chapter' && state.autoNext ? state.onChapterEnd : null;
      if (cb) {
        clearActiveHighlight();
        cb();
        return;
      }
      stop();
      return;
    }

    var myToken = ++state.token;
    try { window.speechSynthesis.cancel(); } catch (e) {}

    var item = state.queue[state.index];
    setActiveHighlight(item.el || null);
    state.playing = true;
    state.paused = false;
    renderBar();
    notifyListeners();

    var utt = new SpeechSynthesisUtterance(item.text);
    utt.lang = 'zh-CN';
    utt.rate = state.rate;
    utt.pitch = 1.0;
    if (!state.voice) state.voice = pickVoice();
    if (state.voice) utt.voice = state.voice;

    utt.onend = function () {
      if (myToken !== state.token || !state.active || state.paused) return;
      state.index += 1;
      setTimeout(function () {
        if (myToken === state.token && state.active && !state.paused) speakCurrent();
      }, 180);
    };
    utt.onerror = function (ev) {
      if (myToken !== state.token) return;
      if (ev && (ev.error === 'canceled' || ev.error === 'interrupted')) return;
      state.playing = false;
      state.paused = true;
      renderBar();
      notifyListeners();
    };

    try {
      window.speechSynthesis.speak(utt);
    } catch (e) {
      showToast('当前浏览器暂无法朗读此句');
      stop();
    }
  }

  function ensureSupported() {
    if (!state.supported) {
      showToast('当前浏览器不支持语音朗读，建议使用新版 Chrome / Safari / Edge');
      return false;
    }
    return true;
  }

  function speakQuote(opts) {
    if (!ensureSupported()) return false;
    opts = opts || {};
    var parts = [];
    splitSentences(opts.text || '').forEach(function (s) { parts.push({ text: s, el: null }); });
    if (opts.extra) {
      splitSentences(opts.extra).forEach(function (s) { parts.push({ text: s, el: null }); });
    }
    if (!parts.length) return false;
    state.active = true;
    state.mode = 'quote';
    state.title = opts.title || '今日一读';
    state.queue = parts;
    state.index = 0;
    state.onChapterEnd = null;
    speakCurrent();
    return true;
  }

  function startChapter(opts) {
    if (!ensureSupported()) return false;
    opts = opts || {};
    var root = opts.containerEl;
    if (!root) return false;
    var pEls = root.querySelectorAll('p.para-src, .para p');
    var queue = [];
    for (var i = 0; i < pEls.length; i++) {
      var pEl = pEls[i];
      var wrap = pEl.closest ? (pEl.closest('.reading-paragraph') || pEl) : pEl;
      var txt = cleanElementText(pEl);
      var sents = splitSentences(txt);
      for (var j = 0; j < sents.length; j++) {
        queue.push({ text: sents[j], el: wrap });
      }
    }
    if (!queue.length) {
      showToast('本章暂无可朗读的正文');
      return false;
    }
    state.active = true;
    state.mode = 'chapter';
    state.title = opts.title || '经典听读';
    state.queue = queue;
    state.index = Math.min(Math.max(0, opts.startIndex || 0), queue.length - 1);
    state.onChapterEnd = typeof opts.onChapterEnd === 'function' ? opts.onChapterEnd : null;
    speakCurrent();
    return true;
  }

  function togglePause() {
    if (!state.active) return;
    if (state.paused) {
      state.paused = false;
      speakCurrent();
    } else {
      state.paused = true;
      state.playing = false;
      state.token++;
      try { window.speechSynthesis.cancel(); } catch (e) {}
      renderBar();
      notifyListeners();
    }
  }

  function jump(delta) {
    if (!state.active) return;
    var next = state.index + delta;
    if (next < 0) next = 0;
    if (next >= state.queue.length) next = state.queue.length - 1;
    state.index = next;
    state.paused = false;
    speakCurrent();
  }

  function cycleRate() {
    var idx = RATES.indexOf(state.rate);
    state.rate = RATES[(idx + 1) % RATES.length];
    try { localStorage.setItem(LS_RATE, String(state.rate)); } catch (e) {}
    if (state.active && !state.paused) {
      speakCurrent();
    } else {
      renderBar();
      notifyListeners();
    }
  }

  function stop() {
    state.token++;
    state.active = false;
    state.playing = false;
    state.paused = false;
    state.mode = '';
    state.queue = [];
    state.index = 0;
    state.onChapterEnd = null;
    clearActiveHighlight();
    if (state.supported) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
    renderBar();
    notifyListeners();
  }

  window.addEventListener('beforeunload', stop);
  document.addEventListener('pagehide', stop);

  window.GuoxueAudio = {
    isSupported: function () { return state.supported; },
    isActive: function () { return state.active; },
    speakQuote: speakQuote,
    startChapter: startChapter,
    togglePause: togglePause,
    stop: stop,
    cycleRate: cycleRate
  };
})();

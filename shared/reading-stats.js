/* 国学经典共读 · 阅读统计
 * ------------------------------------------------------------------
 * 本地优先的阅读事件日志与派生统计：
 *   - 事件写入 localStorage.guoxue_reading_v2
 *   - 每条事件经 GuoxueAccount.notifyDirty 进入既有 sync_records 同步
 *   - 所有统计（状态 / 进度 / 时长 / 遍数 / 目标 / 成就 / 年度报告）均由事件派生
 *   - 未登录、无网络、无账号模块时仍完整可用
 *
 * 对外 API：window.GuoxueReadingStats
 */
(function () {
  'use strict';

  var LS = 'guoxue_reading_v2';
  var HEARTBEAT_MS = 30 * 1000;
  var IDLE_MS = 2 * 60 * 1000;
  var MIN_VALID_MS = 60 * 1000;
  var YEAR_MS = 365 * 24 * 60 * 60 * 1000;

  var state = {
    events: [],
    books: [],
    session: null,
    hidden: false,
    lastActive: Date.now(),
  };

  // ------------------------------------------------------------- helpers ---
  function nowIso() { return new Date().toISOString(); }
  function uid(prefix) {
    return (prefix || 'e') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function localDateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function dayKey(v) {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    var d = new Date(v);
    return isNaN(d.getTime()) ? '' : localDateStr(d);
  }
  function parseTime(v) {
    if (!v) return 0;
    var t = Date.parse(v);
    return isNaN(t) ? 0 : t;
  }
  function eventTime(e) {
    if (!e) return 0;
    return parseTime(e.endedAt) || parseTime(e.at) || parseTime(e.updatedAt)
      || parseTime(e.startedAt) || parseTime(e.createdAt) || 0;
  }
  function shiftDay(base, delta) {
    var d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    d.setDate(d.getDate() + delta);
    return localDateStr(d);
  }
  function lsGetJson(k, fb) {
    try { var raw = window.localStorage.getItem(k); return raw ? JSON.parse(raw) : fb; } catch (e) { return fb; }
  }
  function emitChange(source) {
    document.dispatchEvent(new CustomEvent('guoxue:reading-stats-changed', { detail: { source: source || 'local' } }));
  }
  function accountNotify() {
    var a = window.GuoxueAccount;
    if (!a || typeof a.notifyDirty !== 'function') return;
    try { a.notifyDirty(LS); } catch (e) {}
  }
  function isMobile() { return window.innerWidth < 700; }
  function scrollRatio() {
    var h = document.documentElement.scrollHeight - window.innerHeight;
    return h > 0 ? Math.max(0, Math.min(1, window.scrollY / h)) : 0;
  }
  function currentPara() {
    var el = document.querySelector('.reading-paragraph.is-focused');
    if (!el) return 0;
    return parseInt(el.getAttribute('data-para-idx'), 10) || 0;
  }
  function fmtDuration(ms) {
    var min = Math.round((ms || 0) / 60000);
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return h + ' 小时' + (m ? ' ' + m + ' 分' : '');
  }

  // --------------------------------------------------------------- events ---
  function findEvent(id) {
    for (var i = 0; i < state.events.length; i++) {
      if (state.events[i] && state.events[i].id === id) return state.events[i];
    }
    return null;
  }
  function findEventIndex(id) {
    for (var i = 0; i < state.events.length; i++) {
      if (state.events[i] && state.events[i].id === id) return i;
    }
    return -1;
  }
  function compact(events) {
    var byId = {}, order = [];
    (events || []).forEach(function (e) {
      if (!e || !e.id || !e.type) return;
      if (!byId[e.id]) order.push(e.id);
      byId[e.id] = e;
    });
    var all = order.map(function (id) { return byId[id]; });
    var cutoff = Date.now() - YEAR_MS;
    var summaries = {}, kept = [];
    all.forEach(function (e) {
      var startTime = e.type === 'session' ? parseTime(e.startedAt || e.createdAt) : 0;
      if (startTime && startTime < cutoff) {
        var dk = dayKey(e.startedAt || e.createdAt);
        var month = dk ? dk.slice(0, 7) : 'unknown';
        var bk = e.bookKey || 'unknown';
        var sk = bk + '|' + month;
        if (!summaries[sk]) {
          summaries[sk] = {
            id: 'month_' + bk + '_' + month,
            type: 'monthly_summary',
            bookKey: e.bookKey || '',
            bookName: e.bookName || '',
            month: month,
            durationMs: 0,
            chapters: {},
            days: {},
            createdAt: e.createdAt || nowIso(),
            updatedAt: e.updatedAt || nowIso(),
          };
        }
        var s = summaries[sk];
        s.durationMs += e.durationMs || 0;
        (e.chapters || []).forEach(function (c) { s.chapters[c] = 1; });
        if (dk) s.days[dk] = 1;
        return;
      }
      kept.push(e);
    });
    Object.keys(summaries).forEach(function (k) {
      var s = summaries[k];
      s.chapters = Object.keys(s.chapters).map(function (c) { return parseInt(c, 10) || 0; }).filter(Boolean);
      s.days = Object.keys(s.days);
      var prev = byId[s.id];
      if (prev) s.updatedAt = prev.updatedAt || s.updatedAt;
      kept.push(s);
    });
    kept.sort(function (a, b) {
      return String(a.updatedAt || a.createdAt || '').localeCompare(String(b.updatedAt || b.createdAt || ''));
    });
    return kept;
  }
  function load() {
    var raw = lsGetJson(LS, []);
    state.events = compact(Array.isArray(raw) ? raw : []);
  }
  function save(silent) {
    try { window.localStorage.setItem(LS, JSON.stringify(state.events)); } catch (e) {}
    if (!silent) emitChange('local');
  }
  function addEvent(ev, silent) {
    ev.id = ev.id || uid('ev');
    ev.createdAt = ev.createdAt || nowIso();
    ev.updatedAt = ev.updatedAt || ev.createdAt;
    state.events = compact(state.events.concat([ev]));
    save(silent);
    accountNotify();
    return ev;
  }
  function replaceEvent(ev, silent) {
    if (!ev || !ev.id) return;
    var idx = findEventIndex(ev.id);
    if (idx >= 0) state.events[idx] = ev;
    else state.events.push(ev);
    state.events = compact(state.events);
    save(silent);
    accountNotify();
  }

  // ---------------------------------------------------------------- books ---
  function loadBooks() {
    if (window.BOOKS && window.BOOKS.length) {
      state.books = window.BOOKS;
      return Promise.resolve(state.books);
    }
    return fetch('/books.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (list) {
        state.books = Array.isArray(list) ? list : [];
        emitChange('books');
        return state.books;
      })
      .catch(function () { return state.books; });
  }
  function bookMeta(key) {
    var i, b;
    for (i = 0; i < state.books.length; i++) {
      b = state.books[i];
      if (b && b.key === key) return { key: key, book: b.book || key, total: parseInt(b.total, 10) || 0 };
    }
    var r = window.GuoxueReader;
    if (r && typeof r.getBookKey === 'function' && r.getBookKey() === key && typeof r.getData === 'function') {
      var d = r.getData() || {};
      return {
        key: key,
        book: (d.meta && d.meta.book) || key,
        total: d.chapters && d.chapters.length ? d.chapters.length : 0,
      };
    }
    return { key: key, book: key, total: 0 };
  }
  function readSet(key) {
    var m = lsGetJson(key + '_read_v1', {});
    return m && typeof m === 'object' ? m : {};
  }
  function shengData(key) {
    var out = {};
    ['_sheng_v1', '_sheng_'].forEach(function (suf) {
      var m = lsGetJson(key + suf, {});
      if (!m || typeof m !== 'object') return;
      Object.keys(m).forEach(function (ch) { if (m[ch]) out[ch] = m[ch]; });
    });
    return out;
  }
  function notesFor(key) {
    var cards = lsGetJson('guoxue_cards_v1', []);
    if (!Array.isArray(cards)) return [];
    return cards.filter(function (c) { return c && c.bookKey === key; });
  }
  function allNotes() {
    var cards = lsGetJson('guoxue_cards_v1', []);
    return Array.isArray(cards) ? cards : [];
  }
  function reflectKeysFor(key) {
    var m = lsGetJson('guoxue_reflect_v1', {});
    if (!m || typeof m !== 'object') return [];
    return Object.keys(m).filter(function (k) { return k.indexOf(key + ':') === 0; });
  }
  function validSession(e) {
    if (!e || e.type !== 'session') return false;
    if (typeof e.valid === 'boolean') return e.valid;
    return (e.durationMs || 0) >= MIN_VALID_MS;
  }
  function sumDuration(events) {
    return (events || []).reduce(function (n, e) { return n + ((e && e.durationMs) || 0); }, 0);
  }
  function uniqueDays(events) {
    var set = {};
    (events || []).forEach(function (e) {
      if (!e) return;
      var d = dayKey(e.startedAt || e.endedAt || e.at || e.updatedAt);
      if (d) set[d] = 1;
      if (Array.isArray(e.days)) e.days.forEach(function (x) { if (x) set[x] = 1; });
    });
    return Object.keys(set).sort();
  }
  function streakFromDays(days) {
    var set = {}, sorted = (days || []).slice().sort();
    sorted.forEach(function (d) { set[d] = 1; });
    var today = localDateStr(new Date());
    var cursor = set[today] ? today : shiftDay(new Date(), -1);
    var current = 0;
    while (set[cursor]) { current++; cursor = shiftDay(new Date(cursor + 'T12:00:00'), -1); }

    var longest = 0, run = 0, prev = '';
    sorted.forEach(function (d) {
      if (prev && shiftDay(new Date(prev + 'T12:00:00'), 1) === d) run++;
      else run = 1;
      if (run > longest) longest = run;
      prev = d;
    });
    return { current: current, longest: longest };
  }

  // -------------------------------------------------------------- counters ---
  function completionInfo(key) {
    var undone = {};
    state.events.forEach(function (e) {
      if (e && e.type === 'completion_undo' && e.bookKey === key) undone[e.targetId] = 1;
    });
    var count = 0, last = null;
    state.events.forEach(function (e) {
      if (e && e.type === 'completion' && e.bookKey === key && !undone[e.id]) { count++; last = e; }
    });
    return { count: count, last: last };
  }
  function restartCount(key) {
    var n = 0;
    state.events.forEach(function (e) { if (e && e.type === 'restart' && e.bookKey === key) n++; });
    return n;
  }
  function lastShelfStatus(key) {
    var best = null;
    state.events.forEach(function (e) {
      if (!e || e.type !== 'shelf' || e.bookKey !== key || !e.status) return;
      if (!best || eventTime(e) >= eventTime(best)) best = e;
    });
    return best ? best.status : '';
  }
  function durationEventsFor(key) {
    return state.events.filter(function (e) {
      return e && e.bookKey === key && (e.type === 'session' || e.type === 'monthly_summary');
    });
  }
  function allChaptersRead(key, total) {
    var r = readSet(key);
    for (var i = 1; i <= total; i++) {
      if (!r[i] && !r[String(i)]) return false;
    }
    return total > 0;
  }

  // ---------------------------------------------------------------- stats ---
  function statsForBook(key) {
    var meta = bookMeta(key);
    var sessions = state.events.filter(function (e) { return e && e.type === 'session' && e.bookKey === key; });
    var valid = sessions.filter(validSession);
    var summaries = durationEventsFor(key).filter(function (e) { return e.type === 'monthly_summary'; });
    var comp = completionInfo(key);
    var restarts = restartCount(key);
    var manual = lastShelfStatus(key);
    var rd = readSet(key);
    var readChapters = Object.keys(rd).filter(function (n) { return rd[n] && parseInt(n, 10) > 0; }).map(function (n) { return parseInt(n, 10); });
    var prog = rd && rd.progress ? rd.progress : null;
    var status;
    if (manual) status = manual;
    else if (comp.count > restarts) status = 'finished';
    else if (restarts > 0) status = 'rereading';
    else if (sessions.length || parseInt(window.localStorage.getItem(key + '_last_v1') || '0', 10) > 0) {
      var last = 0;
      sessions.forEach(function (e) { var t = eventTime(e); if (t > last) last = t; });
      status = (last && Date.now() - last < 30 * 86400000) ? 'reading' : 'paused';
    } else status = 'want';

    var lastReadAt = 0, firstReadAt = 0;
    sessions.forEach(function (e) {
      var end = parseTime(e.endedAt) || eventTime(e);
      var start = parseTime(e.startedAt) || eventTime(e);
      if (end > lastReadAt) lastReadAt = end;
      if (start && (!firstReadAt || start < firstReadAt)) firstReadAt = start;
    });
    var startRaw = window.localStorage.getItem(key + '_start_v1');
    if (!firstReadAt && startRaw) firstReadAt = parseTime(startRaw) || 0;

    var days = uniqueDays(valid.concat(summaries));
    var recentDays = days.filter(function (d) { return Date.now() - parseTime(d) < 30 * 86400000; });
    var totalMs = sumDuration(valid) + sumDuration(summaries);

    return {
      key: key,
      book: meta.book,
      status: status,
      manualStatus: manual,
      totalChapters: meta.total,
      readChapters: readChapters,
      progressPct: meta.total ? Math.min(100, Math.round(readChapters.length / meta.total * 100)) : 0,
      currentChapter: parseInt(window.localStorage.getItem(key + '_last_v1') || '0', 10)
        || (sessions.length ? sessions[sessions.length - 1].lastChapter : 0) || 1,
      firstReadAt: firstReadAt ? new Date(firstReadAt).toISOString() : '',
      lastReadAt: lastReadAt ? new Date(lastReadAt).toISOString() : '',
      finishedAt: (comp.count > restarts && comp.last) ? (comp.last.at || comp.last.createdAt || '') : '',
      completionCount: comp.count,
      restartCount: restarts,
      sessionCount: sessions.length,
      durationMs: totalMs,
      activeDays: days.length,
      last30dDays: recentDays.length,
      notes: notesFor(key).length,
      reflects: reflectKeysFor(key).length,
      sheng: Object.keys(shengData(key)).length,
      progress: prog,
    };
  }
  function computeOverview() {
    var map = {};
    state.books.forEach(function (b) { if (b && b.key) map[b.key] = 1; });
    state.events.forEach(function (e) { if (e && e.bookKey) map[e.bookKey] = 1; });
    var books = Object.keys(map).map(statsForBook);
    books.sort(function (a, b) {
      return (parseTime(b.lastReadAt) - parseTime(a.lastReadAt)) || (b.progressPct - a.progressPct) || a.book.localeCompare(b.book);
    });

    var counts = { reading: 0, finished: 0, rereading: 0, paused: 0, want: 0 };
    var totalDurationMs = 0, totalSessions = 0, totalChapters = 0, totalNotes = 0, totalReflects = 0, totalSheng = 0;
    books.forEach(function (b) {
      if (counts[b.status] == null) counts[b.status] = 0;
      counts[b.status]++;
      totalDurationMs += b.durationMs;
      totalSessions += b.sessionCount;
      totalChapters += b.readChapters.length;
      totalNotes += b.notes;
      totalReflects += b.reflects;
      totalSheng += b.sheng;
    });

    var valid = state.events.filter(validSession);
    var summaries = state.events.filter(function (e) { return e && e.type === 'monthly_summary'; });
    var days = uniqueDays(valid.concat(summaries));
    var streak = streakFromDays(days);

    return {
      books: books,
      bookCount: books.length,
      reading: counts.reading,
      finished: counts.finished,
      rereading: counts.rereading,
      paused: counts.paused,
      want: counts.want,
      finishedBooks: counts.finished,
      totalDurationMs: totalDurationMs,
      totalSessions: totalSessions,
      totalChapters: totalChapters,
      totalNotes: totalNotes,
      totalReflects: totalReflects,
      totalSheng: totalSheng,
      activeDays: days.length,
      streak: streak.current,
      longestStreak: streak.longest,
      days: days,
    };
  }

  // ---------------------------------------------------------- achievements ---
  function achievementDefs(o) {
    var unlocked = {};
    state.events.forEach(function (e) {
      if (e && e.type === 'achievement' && e.achievementId) unlocked[e.achievementId] = e.at || e.createdAt || '';
    });
    var defs = [
      { id: 'first_finish', name: '初读有成', desc: '完成第一部经典', test: function (x) { return x.finished >= 1; } },
      { id: 'streak_7', name: '七日不辍', desc: '连续阅读 7 天', test: function (x) { return x.streak >= 7 || x.longestStreak >= 7; } },
      { id: 'chapters_100', name: '百章之行', desc: '累计阅读 100 章', test: function (x) { return x.totalChapters >= 100; } },
      { id: 'hours_10', name: '十小时共读', desc: '累计阅读满 10 小时', test: function (x) { return x.totalDurationMs >= 10 * 3600000; } },
      { id: 'notes_100', name: '札记成卷', desc: '写下 100 条笔记', test: function (x) { return x.totalNotes >= 100; } },
      { id: 'three_books', name: '三部皆通', desc: '完成三部经典', test: function (x) { return x.finished >= 3; } },
    ];
    defs.forEach(function (d) {
      d.unlocked = !!unlocked[d.id];
      d.unlockedAt = unlocked[d.id] || '';
      d.ok = !!d.test(o);
    });
    return defs;
  }
  function syncAchievements(o) {
    achievementDefs(o).forEach(function (a) {
      if (!a.ok || a.unlocked) return;
      addEvent({ type: 'achievement', achievementId: a.id, at: nowIso() }, true);
    });
  }

  // ------------------------------------------------------------- goals ---
  function getGoal(date) {
    var target = null;
    state.events.forEach(function (e) {
      if (e && e.type === 'goal' && e.date === date) {
        if (!target || eventTime(e) >= eventTime(target)) target = e;
      }
    });
    return target
      ? { date: date, targetMinutes: parseInt(target.targetMinutes, 10) || 30, targetChapters: parseInt(target.targetChapters, 10) || 1 }
      : { date: date, targetMinutes: 30, targetChapters: 1 };
  }
  function getGoalProgress(date) {
    var goal = getGoal(date);
    var sessions = state.events.filter(function (e) {
      return e && validSession(e) && dayKey(e.startedAt || e.endedAt) === date;
    });
    var chapters = {};
    sessions.forEach(function (e) {
      (e.chapters || []).forEach(function (c) { chapters[(e.bookKey || '') + ':' + c] = 1; });
    });
    var minutes = Math.round(sumDuration(sessions) / 60000);
    var doneChapters = Object.keys(chapters).length;
    return {
      date: date,
      targetMinutes: goal.targetMinutes,
      targetChapters: goal.targetChapters,
      minutes: minutes,
      chapters: doneChapters,
      minutesPct: Math.min(100, Math.round(minutes / goal.targetMinutes * 100)),
      chaptersPct: Math.min(100, Math.round(doneChapters / goal.targetChapters * 100)),
    };
  }
  function getCalendar(weeks) {
    weeks = Math.max(1, parseInt(weeks, 10) || 12);
    var days = {}, byDay = {};
    state.events.filter(validSession).forEach(function (e) {
      var d = dayKey(e.startedAt || e.endedAt);
      if (!d) return;
      if (!byDay[d]) byDay[d] = { minutes: 0, chapters: {} };
      byDay[d].minutes += (e.durationMs || 0) / 60000;
      (e.chapters || []).forEach(function (c) { byDay[d].chapters[c] = 1; });
    });
    var out = [];
    for (var i = weeks * 7 - 1; i >= 0; i--) {
      var d = shiftDay(new Date(), -i);
      var v = byDay[d] || { minutes: 0, chapters: {} };
      var m = Math.round(v.minutes);
      out.push({
        date: d,
        minutes: m,
        chapters: Object.keys(v.chapters).length,
        level: m === 0 ? 0 : (m < 15 ? 1 : (m < 30 ? 2 : (m < 60 ? 3 : 4))),
      });
    }
    return out;
  }
  function getYearReport(year) {
    year = parseInt(year, 10) || new Date().getFullYear();
    var y = String(year);
    var sessions = state.events.filter(function (e) {
      return e && validSession(e) && dayKey(e.startedAt || e.endedAt).slice(0, 4) === y;
    });
    var completions = state.events.filter(function (e) {
      return e && e.type === 'completion' && dayKey(e.at || e.createdAt).slice(0, 4) === y;
    });
    var months = [];
    for (var m = 1; m <= 12; m++) months.push({ month: m, minutes: 0, chapters: {} });
    var byBook = {};
    sessions.forEach(function (e) {
      var mk = parseInt(dayKey(e.startedAt || e.endedAt).slice(5, 7), 10) - 1;
      if (months[mk]) {
        months[mk].minutes += (e.durationMs || 0) / 60000;
        (e.chapters || []).forEach(function (c) { months[mk].chapters[c] = 1; });
      }
      var bk = e.bookKey || '';
      if (!byBook[bk]) byBook[bk] = { bookKey: bk, bookName: e.bookName || bk, durationMs: 0, chapters: {} };
      byBook[bk].durationMs += e.durationMs || 0;
      (e.chapters || []).forEach(function (c) { byBook[bk].chapters[c] = 1; });
    });
    months.forEach(function (x) { x.minutes = Math.round(x.minutes); x.chapters = Object.keys(x.chapters).length; });
    var top = null;
    Object.keys(byBook).forEach(function (k) { if (!top || byBook[k].durationMs > top.durationMs) top = byBook[k]; });
    var notes = allNotes().filter(function (c) { return c && dayKey(c.createdAt).slice(0, 4) === y; }).length;
    var days = uniqueDays(sessions);
    var streak = streakFromDays(days);
    var totalMs = sumDuration(sessions);
    var text = year + ' 年，你共阅读 ' + fmtDuration(totalMs) + '，读完 ' + completions.length
      + ' 部经典，累计打卡 ' + days.length + ' 天，最长连续 ' + streak.longest + ' 天，写下 '
      + notes + ' 条笔记' + (top ? '；最常读的是《' + top.bookName + '》' : '') + '。';
    return {
      year: year,
      totalDurationMs: totalMs,
      sessionCount: sessions.length,
      completions: completions.length,
      activeDays: days.length,
      longestStreak: streak.longest,
      notes: notes,
      topBook: top,
      months: months,
      text: text,
    };
  }

  // --------------------------------------------------------- manual ops ---
  function getBookEvents(bookKey, types) {
    return state.events.filter(function (e) {
      return e && e.bookKey === bookKey && (!types || types.indexOf(e.type) >= 0);
    });
  }
  function setShelfStatus(bookKey, status) {
    if (!bookKey || !status) return;
    var id = 'shelf_' + bookKey;
    var ev = findEvent(id) || { id: id, type: 'shelf', createdAt: nowIso() };
    ev.bookKey = bookKey;
    ev.bookName = bookMeta(bookKey).book;
    ev.status = status;
    ev.manual = true;
    ev.at = nowIso();
    ev.updatedAt = nowIso();
    replaceEvent(ev);
  }
  function markCompletion(bookKey, trigger) {
    if (!bookKey) return;
    var s = statsForBook(bookKey);
    addEvent({
      type: 'completion',
      bookKey: bookKey,
      bookName: s.book,
      at: nowIso(),
      roundNo: s.completionCount + 1,
      trigger: trigger || 'manual',
    });
  }
  function markRestart(bookKey) {
    if (!bookKey) return;
    var s = statsForBook(bookKey);
    addEvent({
      type: 'restart',
      bookKey: bookKey,
      bookName: s.book,
      at: nowIso(),
      fromChapter: 1,
      roundNo: s.restartCount + 1,
      trigger: 'manual',
    });
  }
  function undoCompletion(bookKey) {
    if (!bookKey) return;
    var comp = completionInfo(bookKey);
    if (!comp.last) return;
    addEvent({ type: 'completion_undo', bookKey: bookKey, targetId: comp.last.id, at: nowIso() });
  }
  function setGoal(date, minutes, chapters) {
    date = date || localDateStr(new Date());
    var id = 'goal_' + date;
    var ev = findEvent(id) || { id: id, type: 'goal', createdAt: nowIso() };
    ev.date = date;
    ev.targetMinutes = Math.max(1, parseInt(minutes, 10) || 30);
    ev.targetChapters = Math.max(1, parseInt(chapters, 10) || 1);
    ev.updatedAt = nowIso();
    replaceEvent(ev);
  }

  // ------------------------------------------------------- session hooks ---
  function activity() { state.lastActive = Date.now(); }
  function activeNow(force) {
    return !!force || (!state.hidden && Date.now() - state.lastActive <= IDLE_MS);
  }
  function touchSession(silent, force) {
    var s = state.session;
    if (!s) return;
    var now = Date.now();
    var delta = now - s.lastTick;
    if (delta > 0 && activeNow(force)) s.ev.durationMs += delta;
    s.lastTick = now;
    s.ev.endedAt = nowIso();
    s.ev.scrollRatio = scrollRatio();
    s.ev.lastParaIndex = currentPara();
    s.ev.updatedAt = nowIso();
    replaceEvent(s.ev, !!silent);
  }
  function maybeAutoRestart(bookKey, chapter) {
    if (parseInt(chapter, 10) !== 1) return;
    var s = statsForBook(bookKey);
    if (s.completionCount <= s.restartCount) return;
    var last = null;
    state.events.forEach(function (e) {
      if (e && e.type === 'restart' && e.bookKey === bookKey) last = e;
    });
    if (last && Date.now() - parseTime(last.at) < 60000) return;
    addEvent({
      type: 'restart',
      bookKey: bookKey,
      bookName: s.book,
      at: nowIso(),
      fromChapter: 1,
      roundNo: s.restartCount + 1,
      trigger: 'auto',
    });
  }
  function maybeAutoCompletion(sess) {
    if (!sess || !validSession(sess)) return;
    var meta = bookMeta(sess.bookKey);
    if (!meta.total) return;
    if ((sess.chapters || []).indexOf(meta.total) < 0) return;
    if (!allChaptersRead(sess.bookKey, meta.total)) return;
    var s = statsForBook(sess.bookKey);
    if (s.completionCount > s.restartCount) return;
    addEvent({
      type: 'completion',
      bookKey: sess.bookKey,
      bookName: sess.bookName || meta.book,
      at: nowIso(),
      roundNo: s.completionCount + 1,
      trigger: 'auto',
    });
  }
  function onReaderReady() {
    var r = window.GuoxueReader;
    if (!r || typeof r.getBookKey !== 'function') return;
    var key = r.getBookKey();
    if (!key) return;
    if (state.session && state.session.ev.bookKey === key) return;
    if (state.session) finishSession();

    var meta = bookMeta(key);
    var ch = (typeof r.getCurrentChapter === 'function' ? r.getCurrentChapter() : 1) || 1;
    var ev = {
      type: 'session',
      bookKey: key,
      bookName: meta.book,
      startedAt: nowIso(),
      endedAt: nowIso(),
      durationMs: 0,
      chapters: [],
      lastChapter: ch,
      lastParaIndex: currentPara(),
      scrollRatio: scrollRatio(),
      device: isMobile() ? 'mobile' : 'desktop',
      valid: false,
      finished: false,
    };
    state.session = { ev: ev, lastTick: Date.now() };
    addEvent(ev, true);
    recordChapter(ch, currentPara());
  }
  function recordChapter(n, para) {
    var s = state.session;
    if (!s) return;
    n = parseInt(n, 10) || 1;
    if (s.ev.chapters.indexOf(n) < 0) s.ev.chapters.push(n);
    s.ev.lastChapter = n;
    if (para != null) s.ev.lastParaIndex = para;
    s.ev.updatedAt = nowIso();
    replaceEvent(s.ev, true);
    maybeAutoRestart(s.ev.bookKey, n);
  }
  function finishSession() {
    var s = state.session;
    if (!s) return;
    touchSession(true, true);
    var ev = s.ev;
    ev.finished = true;
    ev.valid = ev.durationMs >= MIN_VALID_MS;
    ev.updatedAt = nowIso();
    replaceEvent(ev, false);
    state.session = null;
    maybeAutoCompletion(ev);
  }

  // --------------------------------------------------------------- API ---
  function getOverview() {
    var o = computeOverview();
    syncAchievements(o);
    return o;
  }
  function getBookStats(bookKey) { return statsForBook(bookKey); }
  function getAchievements() { return achievementDefs(computeOverview()); }
  function exportSummary() {
    return { overview: getOverview(), events: state.events.slice() };
  }

  window.GuoxueReadingStats = {
    ready: true,
    LS_KEY: LS,
    getEvents: function () { return state.events.slice(); },
    getBookEvents: getBookEvents,
    getBookStats: getBookStats,
    getStatus: function (bookKey) { return statsForBook(bookKey).status; },
    getOverview: getOverview,
    getAchievements: getAchievements,
    getGoal: getGoal,
    getGoalProgress: getGoalProgress,
    setGoal: setGoal,
    getCalendar: getCalendar,
    getYearReport: getYearReport,
    setShelfStatus: setShelfStatus,
    markCompletion: markCompletion,
    markRestart: markRestart,
    undoCompletion: undoCompletion,
    fmtDuration: fmtDuration,
    exportSummary: exportSummary,
  };

  // --------------------------------------------------------------- init ---
  function init() {
    load();
    loadBooks();

    document.addEventListener('guoxue:readerready', onReaderReady);
    document.addEventListener('guoxue:viewchange', function (e) {
      var d = e && e.detail;
      if (d && d.view === 'ch' && d.chapter) recordChapter(d.chapter, currentPara());
    });

    ['pointerdown', 'keydown', 'scroll'].forEach(function (type) {
      window.addEventListener(type, activity, { passive: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        touchSession(true, true);
        state.hidden = true;
      } else {
        state.hidden = false;
        activity();
        if (state.session) state.session.lastTick = Date.now();
      }
    });
    window.addEventListener('pagehide', finishSession);
    window.addEventListener('beforeunload', finishSession);
    setInterval(function () { if (state.session) touchSession(true); }, HEARTBEAT_MS);

    setTimeout(function () {
      if (!state.session && document.body && document.body.getAttribute('data-book') && window.GuoxueReader) onReaderReady();
    }, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

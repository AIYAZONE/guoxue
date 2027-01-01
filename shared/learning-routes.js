/* 国学经典共读 · 温和熏陶打卡与进阶学习路线
 * - 本机记录累计熏陶天数（guoxue_daily_checkin_v1）：无红点、无断签惩罚
 * - 精选 5 条进阶路线（跨书 + 道家专书），章节全部来自真实馆藏并自动读取既有已读进度
 */
(function () {
  'use strict';

  var LS_CHECKIN = 'guoxue_daily_checkin_v1';
  var LS_ROUTE_OPEN = 'guoxue_routes_open_v1';

  var ROUTES = [
    {
      id: 'beginner',
      title: '七日立身入门',
      tag: '零基础推荐',
      est: '共 7 站 · 宜逐日细读',
      desc: '从三纲领、日日新到修身立本，用七篇短章搭起国学最稳妥的心法底盘。',
      steps: [
        { bookKey: 'daxue', bookName: '大学', n: 1, label: '经一章', tip: '总纲：明明德、亲民、止于至善' },
        { bookKey: 'daxue', bookName: '大学', n: 3, label: '传之二章·释新民', tip: '苟日新，日日新，又日新' },
        { bookKey: 'daxue', bookName: '大学', n: 4, label: '传之三章·释止于至善', tip: '知止而后有定，切磋琢磨' },
        { bookKey: 'daxue', bookName: '大学', n: 7, label: '传之六章·释诚意', tip: '毋自欺与慎独功夫' },
        { bookKey: 'zhongyong', bookName: '中庸', n: 1, label: '天命之谓性', tip: '喜怒哀乐发而皆中节谓之和' },
        { bookKey: 'zhongyong', bookName: '中庸', n: 14, label: '素其位而行', tip: '安于当下位置，反求诸己' },
        { bookKey: 'zhixue', bookName: '止学', n: 10, label: '修身卷十', tip: '服人者德也，万法归于修身' }
      ]
    },
    {
      id: 'zhiren',
      title: '观人识微格局',
      tag: '识人用人',
      est: '共 6 站 · 宜静心对照',
      desc: '由外而内、由静而动，结合《冰鉴》与《长短经》察神骨、辨刚柔、听余韵。',
      steps: [
        { bookKey: 'bingjian', bookName: '冰鉴', n: 1, label: '神骨', tip: '观人先观神藏于目、骨显于面' },
        { bookKey: 'bingjian', bookName: '冰鉴', n: 2, label: '刚柔', tip: '刚柔先天种子：不足补之，有余泄之' },
        { bookKey: 'bingjian', bookName: '冰鉴', n: 4, label: '情态', tip: '弱而不媚，狂而不哗，贵在有度' },
        { bookKey: 'bingjian', bookName: '冰鉴', n: 6, label: '声音', tip: '闻声相思，分辨底气与余韵' },
        { bookKey: 'changduanjing', bookName: '长短经', n: 5, label: '知人第五', tip: '识人之难在于察微与防伪' },
        { bookKey: 'changduanjing', bookName: '长短经', n: 11, label: '德表第十一', tip: '以德行为表，慎看迁染与习惯' }
      ]
    },
    {
      id: 'strategy',
      title: '审势权变处世',
      tag: '处世谋略',
      est: '共 7 站 · 宜慢读悟势',
      desc: '在原则与变通之间守住分寸，借《素书》《止学》《长短经》读懂大势与知止。',
      steps: [
        { bookKey: 'sushu', bookName: '素书', n: 1, label: '原始章第一', tip: '潜居抱道，以待其时' },
        { bookKey: 'sushu', bookName: '素书', n: 2, label: '正道章第二', tip: '德信义才明，以德为先' },
        { bookKey: 'zhixue', bookName: '止学', n: 1, label: '智卷一', tip: '智极则愚，懂得何时收锋' },
        { bookKey: 'zhixue', bookName: '止学', n: 2, label: '用势卷二', tip: '势无常也，借势而不恃势' },
        { bookKey: 'zhixue', bookName: '止学', n: 3, label: '利卷三', tip: '众见其利者非利，利无独据' },
        { bookKey: 'sushu', bookName: '素书', n: 5, label: '遵义章第五', tip: '治己为先，警惕略己责人' },
        { bookKey: 'changduanjing', bookName: '长短经', n: 1, label: '大体第一', tip: '先立大体与格局，不困琐碎' }
      ]
    },
    {
      id: 'inner',
      title: '修心定静安顿',
      tag: '情绪心境',
      est: '共 7 站 · 宜晨昏静品',
      desc: '面对浮躁、委屈与起伏，用儒道两家的定静智慧把心安回当下。',
      steps: [
        { bookKey: 'zhongyong', bookName: '中庸', n: 2, label: '君子中庸', tip: '不偏不倚，随时守中' },
        { bookKey: 'daxue', bookName: '大学', n: 8, label: '传之七章·释正心修身', tip: '察觉四个「有所」，不被情绪牵走' },
        { bookKey: 'zhixue', bookName: '止学', n: 6, label: '情卷六', tip: '情滥无行，其色如一的自律' },
        { bookKey: 'zhixue', bookName: '止学', n: 7, label: '蹇卷七', tip: '困厄之中，先稳内心不慌乱' },
        { bookKey: 'zhixue', bookName: '止学', n: 8, label: '释怨卷八', tip: '不念旧恶，释怨是放过自己' },
        { bookKey: 'zhixue', bookName: '止学', n: 9, label: '心卷九', tip: '苦乐荣辱皆成于心' },
        { bookKey: 'zhongyong', bookName: '中庸', n: 26, label: '至诚无息', tip: '厚积薄发，日久自见悠远' }
      ]
    },
    {
      id: 'daode',
      title: '返本归真 · 道德经精读',
      tag: '道家精读',
      defOpen: true,
      est: '共 7 站 · 宜静气慢品',
      desc: '从「道可道，非常道」立道，经上善若水、致虚守静、知雄守雌与「反者道之动」，终以慈、俭、不争「三宝」践履，走完《道德经》修身主干七站。',
      steps: [
        { bookKey: 'daodejing', bookName: '道德经', n: 1,  label: '体道第一',     tip: '道可道，非常道——立起全书「道」的总纲' },
        { bookKey: 'daodejing', bookName: '道德经', n: 8,  label: '易性第八',     tip: '上善若水：处下不争，利万物而不争' },
        { bookKey: 'daodejing', bookName: '道德经', n: 16, label: '归根第十六',   tip: '致虚极，守静笃——在静定中归根复命' },
        { bookKey: 'daodejing', bookName: '道德经', n: 28, label: '反朴第二十八', tip: '知其雄，守其雌——抱朴守柔，复归于朴' },
        { bookKey: 'daodejing', bookName: '道德经', n: 33, label: '辩德第三十三', tip: '知人者智，自知者明；知足者富' },
        { bookKey: 'daodejing', bookName: '道德经', n: 40, label: '去用第四十',   tip: '反者道之动，弱者道之用——看懂循环与柔用' },
        { bookKey: 'daodejing', bookName: '道德经', n: 67, label: '三宝第六十七', tip: '慈、俭、不敢为天下先——把道落回日用' }
      ]
    }
  ];

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + '-'
      + String(d.getMonth() + 1).padStart(2, '0') + '-'
      + String(d.getDate()).padStart(2, '0');
  }

  function loadCheckinRaw() {
    try {
      var raw = localStorage.getItem(LS_CHECKIN);
      if (!raw) return { days: [] };
      var obj = JSON.parse(raw);
      if (!obj || !Array.isArray(obj.days)) return { days: [] };
      return obj;
    } catch (e) {
      return { days: [] };
    }
  }

  function saveCheckinRaw(obj) {
    try { localStorage.setItem(LS_CHECKIN, JSON.stringify(obj)); } catch (e) {}
  }

  function getCheckin() {
    var obj = loadCheckinRaw();
    var uniq = [];
    var seen = {};
    for (var i = 0; i < obj.days.length; i++) {
      var k = String(obj.days[i] || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && !seen[k]) {
        seen[k] = true;
        uniq.push(k);
      }
    }
    uniq.sort();
    var tk = todayKey();
    return {
      todayKey: tk,
      todayDone: !!seen[tk],
      totalDays: uniq.length,
      days: uniq,
      lastQuote: obj.lastQuote || ''
    };
  }

  function markToday(meta) {
    var obj = loadCheckinRaw();
    var tk = todayKey();
    var days = Array.isArray(obj.days) ? obj.days.slice() : [];
    if (days.indexOf(tk) < 0) days.push(tk);
    // 仅保留最近 3650 天记录，极轻量
    if (days.length > 3650) days = days.slice(days.length - 3650);
    var next = {
      days: days,
      lastQuote: (meta && meta.quote) ? String(meta.quote).slice(0, 80) : (obj.lastQuote || ''),
      lastAt: new Date().toISOString()
    };
    saveCheckinRaw(next);
    var info = getCheckin();
    try {
      document.dispatchEvent(new CustomEvent('guoxue:checkin-change', { detail: info }));
    } catch (e) {}
    return info;
  }

  function getReadMap(bookKey) {
    try {
      var raw = localStorage.getItem(bookKey + '_read_v1');
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') return obj;
      }
    } catch (e) {}
    return {};
  }

  function isStepRead(step) {
    var rm = getReadMap(step.bookKey);
    if (rm[step.n] || rm[String(step.n)]) return true;
    return false;
  }

  function getRouteProgress(route) {
    var steps = (route && route.steps ? route.steps : []).map(function (st) {
      return {
        bookKey: st.bookKey,
        bookName: st.bookName,
        n: st.n,
        label: st.label,
        tip: st.tip,
        done: isStepRead(st)
      };
    });
    var done = 0;
    var nextStep = null;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].done) done++;
      else if (!nextStep) nextStep = steps[i];
    }
    var total = steps.length;
    var pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return {
      done: done,
      total: total,
      pct: pct,
      nextStep: nextStep || steps[0] || null,
      steps: steps
    };
  }

  function getTotalChaptersRead(books) {
    var sum = 0;
    var list = Array.isArray(books) ? books : [];
    for (var i = 0; i < list.length; i++) {
      var rm = getReadMap(list[i].key);
      sum += Object.keys(rm).filter(function (k) { return !!rm[k]; }).length;
    }
    return sum;
  }

  function escKey(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* 记住每条路线的展开 / 折叠状态（跨刷新保持，键为路线 id） */
  function getOpenMap() {
    try {
      var raw = localStorage.getItem(LS_ROUTE_OPEN);
      var o = raw ? JSON.parse(raw) : null;
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }

  function saveOpenMap(map) {
    try { localStorage.setItem(LS_ROUTE_OPEN, JSON.stringify(map)); } catch (e) {}
  }

  /* 生成进阶路线的可展开列表 HTML（进度取自本地已读数据） */
  function routeListHtml() {
    var openMap = getOpenMap();
    return ROUTES.map(function (rt, idx) {
      var prog = getRouteProgress(rt);
      // 默认展开：首条路线、标记 defOpen 的路线，或已开始阅读（含已读完 100%）的路线；其余默认折叠
      var defOpen = idx === 0 || !!rt.defOpen || prog.done > 0;
      var isOpen = Object.prototype.hasOwnProperty.call(openMap, rt.id) ? !!openMap[rt.id] : defOpen;
      var stepsHtml = prog.steps.map(function (st, si) {
        return '<a class="me-step' + (st.done ? ' is-done' : '') + '" href="/' + escKey(st.bookKey) + '/#ch-' + st.n + '">'
          + '  <span class="me-step-mark">' + (st.done ? '✓' : (si + 1)) + '</span>'
          + '  <span class="me-step-main">'
          + '    <span class="me-step-name">《' + escKey(st.bookName) + '》· ' + escKey(st.label) + '</span>'
          + '    <span class="me-step-tip">' + escKey(st.tip) + '</span>'
          + '  </span>'
          + '  <span class="me-step-go">' + (st.done ? '重温' : '去读 →') + '</span>'
          + '</a>';
      }).join('');
      return '<details class="me-route" data-route-id="' + escKey(rt.id) + '"' + (isOpen ? ' open' : '') + '>'
        + '  <summary>'
        + '    <div class="me-route-head">'
        + '      <div class="me-route-title-wrap">'
        + '        <span class="me-route-title">' + escKey(rt.title) + '</span>'
        + '        <span class="me-route-tag">' + escKey(rt.tag) + '</span>'
        + '      </div>'
        + '      <span class="me-route-meta">' + prog.done + ' / ' + prog.total + ' 站 · ' + prog.pct + '%</span>'
        + '    </div>'
        + '    <div class="me-route-desc">' + escKey(rt.desc) + '</div>'
        + '    <div class="me-prog-bar"><i style="width:' + prog.pct + '%"></i></div>'
        + '  </summary>'
        + '  <div class="me-route-steps">' + stepsHtml + '</div>'
        + '</details>';
    }).join('');
  }

  /* 挂载到指定容器（/routes 独立页调用） */
  function mountRoutes(rootEl) {
    if (!rootEl) return;
    rootEl.innerHTML = '<div class="me-route-list">' + routeListHtml() + '</div>';
    // 展开 / 折叠后写回本地，刷新后保持原状
    var items = rootEl.querySelectorAll('details.me-route');
    for (var i = 0; i < items.length; i++) {
      (function (el) {
        el.addEventListener('toggle', function () {
          var id = el.getAttribute('data-route-id');
          if (!id) return;
          var map = getOpenMap();
          map[id] = !!el.open;
          saveOpenMap(map);
        });
      })(items[i]);
    }
  }

  window.GuoxueLearning = {
    LS_CHECKIN: LS_CHECKIN,
    ROUTES: ROUTES,
    getCheckin: getCheckin,
    markToday: markToday,
    getRouteProgress: getRouteProgress,
    getTotalChaptersRead: getTotalChaptersRead,
    isStepRead: isStepRead,
    routeListHtml: routeListHtml,
    mountRoutes: mountRoutes
  };
})();

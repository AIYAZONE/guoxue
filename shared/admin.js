/* ================================================================
   站长兑换码生成与码池管理后台（/admin）
   - 会话令牌仅存当前页面内存，不写入 localStorage/sessionStorage
   - 所有接口请求通过同源 /api/admin/* 完成
   ================================================================ */
(function () {
  'use strict';

  var PRESETS = [
    { id: 'pro-year', label: 'Pro 年卡 (365天)', plan: 'pro', durationDays: 365, aiCredits: 0, maxUses: 1, count: 10, prefix: 'GX', note: 'Pro年卡' },
    { id: 'pro-month', label: 'Pro 月卡 (30天)', plan: 'pro', durationDays: 30, aiCredits: 0, maxUses: 1, count: 10, prefix: 'GXM', note: 'Pro月卡' },
    { id: 'lifetime', label: '终身版直通', plan: 'lifetime', durationDays: 0, aiCredits: 100, maxUses: 1, count: 5, prefix: 'GXL', note: '终身版' },
    { id: 'credits', label: 'AI 加油包 (+100)', plan: 'credits', durationDays: 0, aiCredits: 100, maxUses: 1, count: 10, prefix: 'GXAI', note: 'AI加油包100次' },
    { id: 'camp', label: '多人活动码 (100人)', plan: 'pro', durationDays: 30, aiCredits: 20, maxUses: 100, count: 1, prefix: 'CAMP', note: '共读营活动码' },
  ];

  var PLAN_NAMES = {
    pro: '修身智囊 Pro',
    lifetime: '修身智囊 终身版',
    credits: 'AI 加油包',
  };

  var STATUS_LABELS = {
    active: '可用',
    exhausted: '已用完',
    expired: '已过期',
  };

  var state = {
    adminToken: '',
    status: null,
    loadingStatus: true,
    loadingPool: false,
    poolError: '',
    submittingLogin: false,
    generating: false,
    codes: [],
    summary: { totalCodes: 0, activeCodes: 0, exhaustedCodes: 0, expiredCodes: 0, totalRedemptions: 0 },
    lastBatch: [],
    activePreset: 'pro-year',
    form: {
      plan: 'pro',
      durationDays: 365,
      aiCredits: 0,
      maxUses: 1,
      count: 10,
      prefix: 'GX',
      expiresAt: '',
      note: 'Pro年卡',
    },
    filterStatus: 'all',
    filterPlan: 'all',
    searchQuery: '',
    loginError: '',
  };

  var toastTimer = null;

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    var el = $('admToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 2400);
  }

  function formatDate(iso) {
    if (!iso) return '永久';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function describeEntitlement(row) {
    var parts = [];
    if (row.plan === 'lifetime') {
      parts.push('终身版');
    } else if (row.plan === 'pro') {
      parts.push(row.durationDays > 0 ? ('Pro · ' + row.durationDays + ' 天') : 'Pro · 不限期');
    } else {
      parts.push('AI 加油包');
    }
    if (row.aiCredits > 0) {
      parts.push('+' + row.aiCredits + ' 次 AI');
    }
    return parts.join(' · ');
  }

  function neutralizeCsvCell(val) {
    var s = String(val == null ? '' : val);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportCodesCsv(rows, filenamePrefix) {
    if (!rows || !rows.length) {
      showToast('当前列表没有可导出的兑换码');
      return;
    }
    var headers = ['兑换码', '权益类型', '权益说明', '有效天数', 'AI点数', '已用次数', '可用上限', '状态', '过期时间', '批次备注', '创建时间'];
    var lines = [headers.map(neutralizeCsvCell).join(',')];
    rows.forEach(function (r) {
      lines.push([
        r.code,
        PLAN_NAMES[r.plan] || r.plan,
        describeEntitlement(r),
        r.durationDays,
        r.aiCredits,
        r.usedCount,
        r.maxUses,
        STATUS_LABELS[r.status] || r.status,
        r.expiresAt ? formatDate(r.expiresAt) : '不过期',
        r.note || '',
        r.createdAt ? formatDateTime(r.createdAt) : '',
      ].map(neutralizeCsvCell).join(','));
    });
    var csvContent = '\uFEFF' + lines.join('\r\n');
    var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var day = formatDate(new Date().toISOString());
    a.href = url;
    a.download = (filenamePrefix || 'guoxue-codes') + '-' + day + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('已导出 ' + rows.length + ' 条兑换码 CSV');
  }

  function buildFulfillmentText(rows) {
    var redeemUrl = window.location.origin + '/account';
    if (rows.length === 1) {
      var r = rows[0];
      return [
        '【国学经典共读 · 权益兑换码】',
        '兑换码：' + r.code,
        '包含权益：' + describeEntitlement(r),
        r.expiresAt ? ('有效期至：' + formatDate(r.expiresAt)) : '',
        '兑换方式：打开 ' + redeemUrl + ' 登录账号后，在「阅读权益与 AI 额度」输入上方兑换码即可立即激活。',
      ].filter(Boolean).join('\n');
    }
    var first = rows[0];
    var listText = rows.map(function (r, idx) {
      return (idx + 1) + '. ' + r.code;
    }).join('\n');
    return [
      '【国学经典共读 · 批次兑换码清单】',
      '包含权益：' + describeEntitlement(first) + '（共 ' + rows.length + ' 个）',
      first.expiresAt ? ('有效期至：' + formatDate(first.expiresAt)) : '',
      '',
      listText,
      '',
      '兑换方式：打开 ' + redeemUrl + ' 登录账号后，在「阅读权益与 AI 额度」输入兑换码即可激活。',
    ].filter(function (line, i, arr) {
      return line !== '' || (i > 0 && arr[i - 1] !== '');
    }).join('\n');
  }

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(okMsg || '已复制到剪贴板');
      }).catch(function () {
        fallbackCopy(text, okMsg);
      });
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(okMsg || '已复制到剪贴板');
    } catch (e) {
      showToast('复制失败，请手动选中复制');
    }
    document.body.removeChild(ta);
  }

  async function apiJson(url, opts) {
    var options = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (state.adminToken) {
      headers.Authorization = 'Bearer ' + state.adminToken;
    }
    var res = await fetch(url, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });
    var data = await res.json().catch(function () { return {}; });
    if (res.status === 401 && state.adminToken) {
      state.adminToken = '';
      state.codes = [];
      state.lastBatch = [];
      state.loginError = data.error || '管理会话已过期，请重新输入口令';
      render();
    }
    return { ok: res.ok, status: res.status, data: data };
  }

  function getFilteredCodes() {
    var q = state.searchQuery.trim().toLowerCase();
    return state.codes.filter(function (c) {
      if (state.filterStatus !== 'all' && c.status !== state.filterStatus) return false;
      if (state.filterPlan !== 'all' && c.plan !== state.filterPlan) return false;
      if (q) {
        var codeMatch = c.code.toLowerCase().indexOf(q) >= 0;
        var noteMatch = (c.note || '').toLowerCase().indexOf(q) >= 0;
        if (!codeMatch && !noteMatch) return false;
      }
      return true;
    });
  }

  function renderPreviewText() {
    var f = state.form;
    var prefix = String(f.prefix || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').replace(/^[-_]+|[-_]+$/g, '').slice(0, 12);
    var sampleCode = (prefix ? prefix + '-' : '') + '7K9M-P4Q2';
    var desc = describeEntitlement({
      plan: f.plan,
      durationDays: Number(f.durationDays) || 0,
      aiCredits: Number(f.aiCredits) || 0,
    });
    return '示例码：<span class="adm-preview-code">' + esc(sampleCode) + '</span> · ' + esc(desc)
      + ' · 单码可兑 ' + esc(Math.max(1, Number(f.maxUses) || 1)) + ' 次';
  }

  function renderGate() {
    var root = $('admRoot');
    var lockBtn = $('admLockBtn');
    if (lockBtn) lockBtn.hidden = true;

    var st = state.status;
    var configNotice = '';
    var disableSubmit = false;

    if (state.loadingStatus) {
      configNotice = '<div class="adm-notice">正在检测服务端管理口令与数据库连接配置…</div>';
      disableSubmit = true;
    } else if (st && !st.configured) {
      var missing = [];
      if (!st.passcodeConfigured) missing.push('<code>ADMIN_PASSCODE</code>（站长管理口令）');
      if (!st.originConfigured) missing.push('<code>SUPABASE_ORIGIN</code>');
      if (!st.serviceConfigured) missing.push('<code>SUPABASE_SERVICE_ROLE_KEY</code>');
      configNotice = '<div class="adm-notice adm-notice--warn">'
        + '<strong>后台尚未完成环境配置</strong><br>'
        + '请在 <code>.env</code> 或 Vercel 环境变量中补充以下变量后刷新页面：<br>'
        + missing.join('、')
        + '</div>';
      disableSubmit = true;
    }

    var errHtml = state.loginError
      ? '<div class="adm-notice adm-notice--err">' + esc(state.loginError) + '</div>'
      : '';

    root.innerHTML = ''
      + '<div class="adm-gate-wrap">'
      + '  <section class="adm-gate" aria-label="站长口令验证">'
      + '    <h1 class="adm-gate-title">站长发码管理台</h1>'
      + '    <p class="adm-gate-desc">请输入服务端配置的独立站长口令以解锁兑换码生成与码池管理。会话令牌仅在当前标签页内存中有效。</p>'
      + configNotice
      + errHtml
      + '    <form id="admLoginForm">'
      + '      <div class="adm-field">'
      + '        <label class="adm-label" for="admPassInput">站长口令</label>'
      + '        <div class="adm-pw-wrap">'
      + '          <input id="admPassInput" class="adm-input adm-input--mono" type="password" autocomplete="current-password" placeholder="请输入 ADMIN_PASSCODE" ' + (disableSubmit ? 'disabled' : 'required') + '>'
      + '          <button type="button" class="adm-pw-toggle" id="admPwToggle" aria-label="显示或隐藏口令">显示</button>'
      + '        </div>'
      + '      </div>'
      + '      <button type="submit" class="adm-btn adm-btn--primary adm-btn--full" ' + (disableSubmit || state.submittingLogin ? 'disabled' : '') + '>'
      + (state.submittingLogin ? '正在校验…' : '解锁管理台')
      + '      </button>'
      + '    </form>'
      + '  </section>'
      + '</div>';

    var toggle = $('admPwToggle');
    var input = $('admPassInput');
    if (toggle && input) {
      toggle.addEventListener('click', function () {
        var nextType = input.type === 'password' ? 'text' : 'password';
        input.type = nextType;
        toggle.textContent = nextType === 'password' ? '显示' : '隐藏';
      });
      if (!disableSubmit) {
        setTimeout(function () { input.focus(); }, 30);
      }
    }

    var form = $('admLoginForm');
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (state.submittingLogin || disableSubmit) return;
        var passcode = input ? input.value.trim() : '';
        if (!passcode) return;
        state.submittingLogin = true;
        state.loginError = '';
        render();
        try {
          var res = await apiJson('/api/admin/login', {
            method: 'POST',
            body: { passcode: passcode },
          });
          if (!res.ok || !res.data.token) {
            state.loginError = res.data.error || '验证失败，请重试';
            state.submittingLogin = false;
            render();
            return;
          }
          state.adminToken = res.data.token;
          state.submittingLogin = false;
          render();
          await fetchCodePool();
        } catch (err) {
          state.loginError = '网络请求失败，请检查服务是否在线';
          state.submittingLogin = false;
          render();
        }
      });
    }
  }

  function renderWorkspace() {
    var root = $('admRoot');
    var lockBtn = $('admLockBtn');
    if (lockBtn) lockBtn.hidden = false;

    var f = state.form;
    var filtered = getFilteredCodes();
    var sum = state.summary;

    var presetsHtml = PRESETS.map(function (p) {
      return '<button type="button" class="adm-preset' + (state.activePreset === p.id ? ' active' : '') + '" data-preset="' + esc(p.id) + '">'
        + esc(p.label)
        + '</button>';
    }).join('');

    var batchHtml = '';
    if (state.lastBatch && state.lastBatch.length > 0) {
      var batchItems = state.lastBatch.map(function (c) {
        return '<span>' + esc(c.code) + '</span>';
      }).join('');
      batchHtml = ''
        + '<section class="adm-batch" aria-label="最新生成批次">'
        + '  <div class="adm-batch-head">'
        + '    <div class="adm-batch-title">本批已入库 ' + esc(state.lastBatch.length) + ' 个兑换码 · ' + esc(describeEntitlement(state.lastBatch[0])) + '</div>'
        + '    <div class="adm-batch-actions">'
        + '      <button type="button" class="adm-btn adm-btn--primary adm-btn--sm" id="admBatchCopyFulfill">一键复制发货文案</button>'
        + '      <button type="button" class="adm-btn adm-btn--secondary adm-btn--sm" id="admBatchCopyCodes">仅复制全部兑换码</button>'
        + '      <button type="button" class="adm-btn adm-btn--secondary adm-btn--sm" id="admBatchCsv">导出本批 CSV</button>'
        + '    </div>'
        + '  </div>'
        + '  <div class="adm-batch-list">' + batchItems + '</div>'
        + '</section>';
    }

    var tableBodyHtml = '';
    if (state.loadingPool) {
      tableBodyHtml = '<div class="adm-skeleton-row"></div><div class="adm-skeleton-row"></div><div class="adm-skeleton-row"></div><div class="adm-skeleton-row"></div>';
    } else if (state.poolError) {
      tableBodyHtml = '<div class="adm-notice adm-notice--err">' + esc(state.poolError)
        + ' <button type="button" class="adm-link-btn" id="admRetryPool">重试</button></div>';
    } else if (filtered.length === 0) {
      tableBodyHtml = '<div class="adm-empty">'
        + (state.codes.length === 0
          ? '当前码池为空，请在左侧选择预设并生成首批兑换码。'
          : '没有符合当前筛选条件的兑换码，可清空搜索关键词查看全部。')
        + '</div>';
    } else {
      var rowsHtml = filtered.map(function (c, idx) {
        var statusCls = 'adm-status adm-status--' + c.status;
        var expiryText = c.expiresAt ? ('至 ' + formatDate(c.expiresAt)) : '长期有效';
        return ''
          + '<tr>'
          + '  <td class="adm-code-cell">' + esc(c.code) + '</td>'
          + '  <td>' + esc(describeEntitlement(c)) + '</td>'
          + '  <td class="num">' + esc(c.usedCount) + ' / ' + esc(c.maxUses) + '</td>'
          + '  <td><span class="' + statusCls + '">' + esc(STATUS_LABELS[c.status] || c.status) + '</span></td>'
          + '  <td><span class="adm-meta-line">' + esc(c.note || '—') + '</span></td>'
          + '  <td><span class="adm-meta-line">' + esc(expiryText) + (c.createdAt ? (' · ' + esc(formatDate(c.createdAt))) : '') + '</span></td>'
          + '  <td>'
          + '    <span class="adm-row-actions">'
          + '      <button type="button" class="adm-link-btn" data-copy-code="' + idx + '">复制码</button>'
          + '      <button type="button" class="adm-link-btn" data-copy-msg="' + idx + '">发货文案</button>'
          + '    </span>'
          + '  </td>'
          + '</tr>';
      }).join('');
      tableBodyHtml = ''
        + '<div class="adm-table-wrap">'
        + '  <table class="adm-table">'
        + '    <thead>'
        + '      <tr>'
        + '        <th>兑换码</th>'
        + '        <th>包含权益</th>'
        + '        <th class="num">已兑 / 上限</th>'
        + '        <th>状态</th>'
        + '        <th>批次备注</th>'
        + '        <th>有效期 · 创建</th>'
        + '        <th>操作</th>'
        + '      </tr>'
        + '    </thead>'
        + '    <tbody>' + rowsHtml + '</tbody>'
        + '  </table>'
        + '</div>';
    }

    var durDisabled = f.plan !== 'pro';

    root.innerHTML = ''
      + '<div class="adm-grid">'
      + '  <section class="adm-panel" aria-label="批量生成兑换码">'
      + '    <div class="adm-panel-head">'
      + '      <h1 class="adm-panel-title">批量生成兑换码</h1>'
      + '      <span class="adm-panel-sub">单批最多 200 个</span>'
      + '    </div>'
      + '    <div class="adm-presets">' + presetsHtml + '</div>'
      + '    <form id="admGenForm">'
      + '      <div class="adm-field">'
      + '        <label class="adm-label" for="fPlan">权益类型</label>'
      + '        <select class="adm-select" id="fPlan">'
      + '          <option value="pro"' + (f.plan === 'pro' ? ' selected' : '') + '>修身智囊 Pro</option>'
      + '          <option value="lifetime"' + (f.plan === 'lifetime' ? ' selected' : '') + '>修身智囊 终身版</option>'
      + '          <option value="credits"' + (f.plan === 'credits' ? ' selected' : '') + '>纯 AI 加油包</option>'
      + '        </select>'
      + '      </div>'
      + '      <div class="adm-form-row">'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fDays">有效天数<span class="adm-label-sub">(0=不限期)</span></label>'
      + '          <input class="adm-input adm-input--mono" id="fDays" type="number" min="0" max="3650" value="' + esc(durDisabled ? 0 : f.durationDays) + '"' + (durDisabled ? ' disabled' : '') + '>'
      + '        </div>'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fCredits">AI 加油点数</label>'
      + '          <input class="adm-input adm-input--mono" id="fCredits" type="number" min="' + (f.plan === 'credits' ? 1 : 0) + '" max="100000" value="' + esc(f.aiCredits) + '">'
      + '        </div>'
      + '      </div>'
      + '      <div class="adm-form-row">'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fCount">生成数量<span class="adm-label-sub">(1-200)</span></label>'
      + '          <input class="adm-input adm-input--mono" id="fCount" type="number" min="1" max="200" value="' + esc(f.count) + '">'
      + '        </div>'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fMaxUses">单码可兑次数</label>'
      + '          <input class="adm-input adm-input--mono" id="fMaxUses" type="number" min="1" max="100000" value="' + esc(f.maxUses) + '">'
      + '        </div>'
      + '      </div>'
      + '      <div class="adm-form-row">'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fPrefix">兑换码前缀</label>'
      + '          <input class="adm-input adm-input--mono" id="fPrefix" type="text" maxlength="12" placeholder="GX" value="' + esc(f.prefix) + '">'
      + '        </div>'
      + '        <div class="adm-field">'
      + '          <label class="adm-label" for="fExpires">码过期日<span class="adm-label-sub">(可选)</span></label>'
      + '          <input class="adm-input adm-input--mono" id="fExpires" type="date" value="' + esc(f.expiresAt) + '">'
      + '        </div>'
      + '      </div>'
      + '      <div class="adm-field">'
      + '        <label class="adm-label" for="fNote">批次备注 / 售卖渠道</label>'
      + '        <input class="adm-input" id="fNote" type="text" maxlength="120" placeholder="如：小红书第一批 / 企业内训" value="' + esc(f.note) + '">'
      + '      </div>'
      + '      <div class="adm-preview" id="admFormPreview">' + renderPreviewText() + '</div>'
      + '      <button type="submit" class="adm-btn adm-btn--primary adm-btn--full" ' + (state.generating ? 'disabled' : '') + '>'
      + (state.generating ? '正在生成入库…' : '立即生成并入库')
      + '      </button>'
      + '    </form>'
      + '  </section>'
      + '  <div class="adm-right">'
      + '    <section class="adm-stats" aria-label="码池数据概览">'
      + '      <div class="adm-stat"><div class="adm-stat-label">总发码数</div><div class="adm-stat-val">' + esc(sum.totalCodes) + '</div></div>'
      + '      <div class="adm-stat"><div class="adm-stat-label">当前可用码</div><div class="adm-stat-val">' + esc(sum.activeCodes) + '</div></div>'
      + '      <div class="adm-stat"><div class="adm-stat-label">累计核销人次</div><div class="adm-stat-val">' + esc(sum.totalRedemptions) + '</div></div>'
      + '    </section>'
      + batchHtml
      + '    <section class="adm-panel" aria-label="兑换码池列表">'
      + '      <div class="adm-panel-head">'
      + '        <h2 class="adm-panel-title">码池与核销追踪</h2>'
      + '        <span class="adm-panel-sub">展示最近 500 条 · 当前匹配 ' + esc(filtered.length) + ' 条</span>'
      + '      </div>'
      + '      <div class="adm-toolbar">'
      + '        <input class="adm-input adm-search" id="admSearch" type="search" placeholder="搜索兑换码或备注…" value="' + esc(state.searchQuery) + '">'
      + '        <div class="adm-seg" role="tablist" aria-label="状态筛选">'
      + ['all', 'active', 'exhausted', 'expired'].map(function (stKey) {
          var label = stKey === 'all' ? '全部' : STATUS_LABELS[stKey];
          return '<button type="button" class="adm-seg-btn' + (state.filterStatus === stKey ? ' active' : '') + '" data-status="' + stKey + '">' + label + '</button>';
        }).join('')
      + '        </div>'
      + '        <select class="adm-select adm-filter-plan" id="admFilterPlan" aria-label="权益类型筛选">'
      + '          <option value="all"' + (state.filterPlan === 'all' ? ' selected' : '') + '>全部类型</option>'
      + '          <option value="pro"' + (state.filterPlan === 'pro' ? ' selected' : '') + '>Pro 会员</option>'
      + '          <option value="lifetime"' + (state.filterPlan === 'lifetime' ? ' selected' : '') + '>终身版</option>'
      + '          <option value="credits"' + (state.filterPlan === 'credits' ? ' selected' : '') + '>AI 加油包</option>'
      + '        </select>'
      + '        <button type="button" class="adm-btn adm-btn--secondary adm-btn--sm" id="admExportFiltered">导出 CSV</button>'
      + '        <button type="button" class="adm-btn adm-btn--secondary adm-btn--sm" id="admRefreshPool">刷新</button>'
      + '      </div>'
      + tableBodyHtml
      + '    </section>'
      + '  </div>'
      + '</div>';

    bindWorkspaceEvents(filtered);
  }

  function bindWorkspaceEvents(filtered) {
    document.querySelectorAll('[data-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var pid = btn.getAttribute('data-preset');
        var found = PRESETS.find(function (p) { return p.id === pid; });
        if (!found) return;
        state.activePreset = found.id;
        state.form.plan = found.plan;
        state.form.durationDays = found.durationDays;
        state.form.aiCredits = found.aiCredits;
        state.form.maxUses = found.maxUses;
        state.form.count = found.count;
        state.form.prefix = found.prefix;
        state.form.note = found.note;
        render();
      });
    });

    var syncForm = function () {
      state.activePreset = '';
      state.form.plan = $('fPlan').value;
      state.form.durationDays = Number($('fDays').value) || 0;
      state.form.aiCredits = Number($('fCredits').value) || 0;
      state.form.count = Number($('fCount').value) || 1;
      state.form.maxUses = Number($('fMaxUses').value) || 1;
      state.form.prefix = $('fPrefix').value;
      state.form.expiresAt = $('fExpires').value;
      state.form.note = $('fNote').value;
      var prevEl = $('admFormPreview');
      if (prevEl) prevEl.innerHTML = renderPreviewText();
    };

    var planEl = $('fPlan');
    if (planEl) {
      planEl.addEventListener('change', function () {
        syncForm();
        if (state.form.plan === 'credits' && state.form.aiCredits <= 0) {
          state.form.aiCredits = 100;
        }
        if (state.form.plan === 'pro' && state.form.durationDays === 0) {
          state.form.durationDays = 365;
        }
        render();
      });
    }

    ['fDays', 'fCredits', 'fCount', 'fMaxUses', 'fPrefix', 'fExpires', 'fNote'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', syncForm);
    });

    var genForm = $('admGenForm');
    if (genForm) {
      genForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (state.generating) return;
        syncForm();
        state.generating = true;
        render();
        try {
          var res = await apiJson('/api/admin/codes', {
            method: 'POST',
            body: {
              plan: state.form.plan,
              durationDays: state.form.durationDays,
              aiCredits: state.form.aiCredits,
              maxUses: state.form.maxUses,
              count: state.form.count,
              prefix: state.form.prefix,
              expiresAt: state.form.expiresAt,
              note: state.form.note,
            },
          });
          state.generating = false;
          if (!res.ok) {
            showToast(res.data.error || '生成失败，请检查参数');
            render();
            return;
          }
          state.lastBatch = Array.isArray(res.data.created) ? res.data.created : [];
          showToast('成功生成并入库 ' + state.lastBatch.length + ' 个兑换码');
          await fetchCodePool();
        } catch (err) {
          state.generating = false;
          showToast('网络请求异常，请重试');
          render();
        }
      });
    }

    var bCopyFulfill = $('admBatchCopyFulfill');
    if (bCopyFulfill) {
      bCopyFulfill.addEventListener('click', function () {
        copyText(buildFulfillmentText(state.lastBatch), '已复制本批发货文案');
      });
    }
    var bCopyCodes = $('admBatchCopyCodes');
    if (bCopyCodes) {
      bCopyCodes.addEventListener('click', function () {
        copyText(state.lastBatch.map(function (c) { return c.code; }).join('\n'), '已复制全部兑换码');
      });
    }
    var bCsv = $('admBatchCsv');
    if (bCsv) {
      bCsv.addEventListener('click', function () {
        exportCodesCsv(state.lastBatch, 'guoxue-batch');
      });
    }

    var searchEl = $('admSearch');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        var pos = searchEl.selectionStart;
        state.searchQuery = searchEl.value;
        render();
        var nextSearch = $('admSearch');
        if (nextSearch) {
          nextSearch.focus();
          try { nextSearch.setSelectionRange(pos, pos); } catch (err) {}
        }
      });
    }

    document.querySelectorAll('[data-status]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filterStatus = btn.getAttribute('data-status') || 'all';
        render();
      });
    });

    var filterPlanEl = $('admFilterPlan');
    if (filterPlanEl) {
      filterPlanEl.addEventListener('change', function () {
        state.filterPlan = filterPlanEl.value;
        render();
      });
    }

    var exportEl = $('admExportFiltered');
    if (exportEl) {
      exportEl.addEventListener('click', function () {
        exportCodesCsv(filtered, 'guoxue-codes');
      });
    }

    var refreshEl = $('admRefreshPool');
    if (refreshEl) {
      refreshEl.addEventListener('click', function () {
        fetchCodePool();
      });
    }

    var retryEl = $('admRetryPool');
    if (retryEl) {
      retryEl.addEventListener('click', function () {
        fetchCodePool();
      });
    }

    document.querySelectorAll('[data-copy-code]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-copy-code'));
        var row = filtered[idx];
        if (row) copyText(row.code, '已复制兑换码 ' + row.code);
      });
    });

    document.querySelectorAll('[data-copy-msg]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-copy-msg'));
        var row = filtered[idx];
        if (row) copyText(buildFulfillmentText([row]), '已复制发货文案');
      });
    });
  }

  async function fetchCodePool() {
    if (!state.adminToken) return;
    state.loadingPool = true;
    state.poolError = '';
    render();
    try {
      var res = await apiJson('/api/admin/codes');
      state.loadingPool = false;
      if (!res.ok) {
        state.poolError = res.data.error || '读取码池失败';
        render();
        return;
      }
      state.codes = Array.isArray(res.data.codes) ? res.data.codes : [];
      state.summary = res.data.summary || state.summary;
      render();
    } catch (err) {
      state.loadingPool = false;
      state.poolError = '网络请求异常，请检查服务是否在线';
      render();
    }
  }

  function render() {
    if (!state.adminToken) {
      renderGate();
    } else {
      renderWorkspace();
    }
  }

  async function init() {
    var lockBtn = $('admLockBtn');
    if (lockBtn) {
      lockBtn.addEventListener('click', function () {
        state.adminToken = '';
        state.codes = [];
        state.lastBatch = [];
        state.loginError = '';
        render();
        showToast('已锁定管理台');
      });
    }

    render();
    try {
      var res = await apiJson('/api/admin/status');
      state.loadingStatus = false;
      state.status = res.ok ? res.data : null;
    } catch (err) {
      state.loadingStatus = false;
      state.status = null;
      state.loginError = '无法获取服务端状态，请检查服务是否已启动';
    }
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

// === KẾT NỐI SUPABASE (Tự động dùng supabaseClient từ supabase-config.js chung của Hub) ===
const sb = (typeof supabaseClient !== 'undefined' && supabaseClient) ? supabaseClient : null;
const isConfigured = Boolean(sb);

// === ĐA NGÔN NGỮ (6 NGÔN NGỮ) ===
let currentLang = localStorage.getItem('fs_lang') || localStorage.getItem('arsmart_lang') || 'vi';
const t = (key, vars = {}) => {
  let str = (window.CF_I18N?.[currentLang]?.[key]) || (window.CF_I18N?.vi?.[key]) || key;
  Object.entries(vars).forEach(([k, v]) => {
    str = str.replace(`{${k}}`, v);
  });
  return str;
};

// State ứng dụng
let state = {
  mode: '7d', // '7d' | '30d'
  conservative: false,
  settings: { current_balance: 0, low_balance_threshold: 100000000, updated_at: new Date().toISOString() },
  events: [],
  internalOutflows: [],
  companyId: null,
  chart: null
};

const fmt = (n) => new Intl.NumberFormat('vi-VN').format(Math.round(n || 0)) + ' đ';
const fmtShort = (n) => {
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (abs >= 1e6) return Math.round(n / 1e6) + 'M';
  return Math.round(n / 1e3) + 'K';
};
const addDays = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
};

function applyLanguage() {
  document.documentElement.lang = currentLang;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  const langSel = document.getElementById('langSelect');
  if (langSel) langSel.value = currentLang;
  updateStatusLabel();
  render();
}

function updateStatusLabel() {
  const el = document.getElementById('lastUpdatedLabel');
  if (!el) return;
  if (!isConfigured) {
    el.textContent = t('demo_mode');
  } else {
    const time = new Date(state.settings.updated_at || Date.now()).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    el.textContent = t('updated_at', { time });
  }
}

// Dữ liệu mẫu fallback nếu chưa có supabase-config.js
function getDemoData() {
  return {
    settings: { current_balance: 415000000, low_balance_threshold: 100000000, updated_at: new Date().toISOString() },
    events: [
      { source_module: 'ARSmart', flow_type: 'IN', party_name: 'Công ty Nam Hải', ref_code: 'INV2026-002', due_date: addDays(-5), amount: 180000000, status_tag: 'overdue' },
      { source_module: 'ARSmart', flow_type: 'IN', party_name: 'Công ty Toàn Cầu', ref_code: 'INV2026-009', due_date: addDays(0), amount: 240000000, status_tag: 'due_today' },
      { source_module: 'ARSmart', flow_type: 'IN', party_name: 'TNHH Đại Phát', ref_code: 'INV2026-014', due_date: addDays(5), amount: 145000000, status_tag: 'upcoming' },
      { source_module: 'ARSmart', flow_type: 'IN', party_name: 'Công ty Việt Nhật', ref_code: 'INV2026-021', due_date: addDays(18), amount: 310000000, status_tag: 'upcoming' },
      { source_module: 'APSmart', flow_type: 'OUT', party_name: 'NCC Nguyên liệu Miền Nam', ref_code: 'HD2026-0036', due_date: addDays(1), amount: 155000000, status_tag: 'upcoming' },
      { source_module: 'APSmart', flow_type: 'OUT', party_name: 'NCC Vận tải & Logistics', ref_code: 'HD2026-0025', due_date: addDays(4), amount: 117000000, status_tag: 'upcoming' },
      { source_module: 'APSmart', flow_type: 'OUT', party_name: 'NCC Giải pháp Công nghệ', ref_code: 'HD2026-0026', due_date: addDays(16), amount: 190000000, status_tag: 'upcoming' },
      { source_module: 'Internal', flow_type: 'OUT', party_name: 'Chi lương nhân sự', ref_code: 'SALARY', due_date: addDays(5), amount: 200000000, status_tag: 'upcoming' },
      { source_module: 'LegalSmart', flow_type: 'FROZEN', party_name: 'CT TNHH Nông Dược Long An', ref_code: 'HQ-2026-008', due_date: addDays(25), amount: 935200000, status_tag: 'disputed' }
    ],
    internal: [
      { id: 'demo-1', category: 'salary', description: 'Chi lương nhân sự', due_date: addDays(5), amount: 200000000, status: 'planned' }
    ]
  };
}

async function loadData() {
  if (!isConfigured) {
    const demo = getDemoData();
    state.settings = demo.settings;
    state.events = demo.events;
    state.internalOutflows = demo.internal;
    applyLanguage();
    return;
  }

  try {
    const { data: { user } } = await sb.auth.getUser();
    if (user) {
      const { data: profile } = await sb.from('profiles').select('company_id').eq('id', user.id).single();
      state.companyId = profile?.company_id || null;
    }

    const [setRes, evRes, outRes] = await Promise.all([
      state.companyId
        ? sb.from('cf_settings').select('*').eq('company_id', state.companyId).maybeSingle()
        : sb.from('cf_settings').select('*').limit(1).maybeSingle(),
      sb.from('v_cashflow_events').select('*').order('due_date', { ascending: true }),
      sb.from('cf_outflows').select('*').order('due_date', { ascending: true })
    ]);

    if (setRes.data) state.settings = setRes.data;
    state.events = evRes.data || [];
    state.internalOutflows = outRes.data || [];
  } catch (err) {
    console.error('Lỗi tải dữ liệu Supabase:', err);
  }
  applyLanguage();
}

function render() {
  const daysLimit = state.mode === '7d' ? 7 : 30;
  const limitDate = addDays(daysLimit);
  const isInRange = (d) => !d || d <= limitDate;

  let cashInList = state.events.filter(e => e.flow_type === 'IN' && isInRange(e.due_date));
  if (state.conservative) {
    cashInList = cashInList.filter(e => e.status_tag !== 'overdue');
  }
  const cashOutList = state.events.filter(e => e.flow_type === 'OUT' && isInRange(e.due_date));
  const frozenList = state.events.filter(e => e.flow_type === 'FROZEN');

  const totalIn = cashInList.reduce((s, e) => s + Number(e.amount), 0);
  const totalOutAP = cashOutList.filter(e => e.source_module === 'APSmart').reduce((s, e) => s + Number(e.amount), 0);
  const totalOutInternal = cashOutList.filter(e => e.source_module === 'Internal').reduce((s, e) => s + Number(e.amount), 0);
  const totalOut = totalOutAP + totalOutInternal;
  const totalFrozen = frozenList.reduce((s, e) => s + Number(e.amount), 0);
  const opening = Number(state.settings.current_balance || 0);
  const closing = opening + totalIn - totalOut;

  document.getElementById('pageTitle').textContent = state.mode === '7d' ? t('page_title_7d') : t('page_title_30d');
  document.getElementById('chartTitle').textContent = state.mode === '7d' ? t('chart_title_7d') : t('chart_title_30d');

  document.getElementById('kpiOpening').textContent = fmt(opening);
  document.getElementById('kpiCashIn').textContent = `+ ${fmt(totalIn)}`;
  document.getElementById('subCashIn').textContent = t('sub_cash_in', { n: cashInList.length });
  document.getElementById('kpiFrozen').textContent = fmt(totalFrozen);
  document.getElementById('kpiCashOut').textContent = `- ${fmt(totalOut)}`;
  document.getElementById('subCashOut').textContent = t('sub_cash_out', { ap: fmtShort(totalOutAP), internal: fmtShort(totalOutInternal) });

  const closingEl = document.getElementById('kpiClosing');
  closingEl.textContent = (closing >= 0 ? '+ ' : '') + fmt(closing);
  closingEl.className = 'kpi-value ' + (closing >= 0 ? 'text-green' : 'text-red');

  const badge = document.getElementById('closingStatusBadge');
  const alertBar = document.getElementById('cashAlertBar');
  const alertText = document.getElementById('cashAlertText');
  const threshold = Number(state.settings.low_balance_threshold || 0);

  if (closing < 0) {
    badge.textContent = t('status_danger'); badge.className = 'status-badge danger';
    alertBar.className = 'alert-bar danger';
    alertText.textContent = t('alert_danger', { closing: fmt(Math.abs(closing)) });
  } else if (closing < threshold) {
    badge.textContent = t('status_warn'); badge.className = 'status-badge';
    alertBar.className = 'alert-bar';
    alertText.textContent = t('alert_warn', { closing: fmt(closing), threshold: fmt(threshold) });
  } else {
    badge.textContent = t('status_safe'); badge.className = 'status-badge';
    alertBar.className = 'alert-bar safe';
    alertText.textContent = t('alert_safe', { closing: fmt(closing), frozen: fmt(totalFrozen) });
  }

  renderTables(cashInList, cashOutList);
  renderActions(cashInList, cashOutList, frozenList);
  renderChart(totalIn, totalOut, closing);
  renderInternalView();
}

function tagHtml(status) {
  if (status === 'overdue') return `<span class="tag tag-overdue">${t('tag_overdue')}</span>`;
  if (status === 'due_today') return `<span class="tag tag-today">${t('tag_today')}</span>`;
  return `<span class="tag tag-upcoming">${t('tag_upcoming')}</span>`;
}

function renderTables(inList, outList) {
  document.getElementById('tableCashIn').innerHTML = inList.length
    ? inList.map(e => `<tr><td>${e.party_name}</td><td>${e.ref_code}</td><td>${e.due_date || '-'}</td><td class="text-right"><strong>${fmt(e.amount)}</strong></td><td>${tagHtml(e.status_tag)}</td></tr>`).join('')
    : `<tr><td colspan="5" style="text-align:center;color:#94a3b8;">${t('empty_in')}</td></tr>`;

  document.getElementById('tableCashOut').innerHTML = outList.length
    ? outList.map(e => `<tr><td>${e.party_name}</td><td>${e.source_module}</td><td>${e.due_date || '-'}</td><td class="text-right"><strong>${fmt(e.amount)}</strong></td><td>${tagHtml(e.status_tag)}</td></tr>`).join('')
    : `<tr><td colspan="5" style="text-align:center;color:#94a3b8;">${t('empty_out')}</td></tr>`;
}

function renderActions(inList, outList, frozenList) {
  const topIn = [...inList].sort((a, b) => b.amount - a.amount).slice(0, 2);
  const topOut = [...outList].sort((a, b) => b.amount - a.amount).slice(0, 2);
  const items = [
    ...topIn.map(e => `<div class="action-item"><div><div class="action-title">${t('act_collect', { name: e.party_name })}</div><div class="action-meta">ARSmart • ${e.ref_code}</div></div><div class="action-amount text-green">${fmtShort(e.amount)}</div></div>`),
    ...topOut.map(e => `<div class="action-item"><div><div class="action-title">${t('act_pay', { name: e.party_name })}</div><div class="action-meta">${e.source_module} • ${t('due_prefix', { date: e.due_date })}</div></div><div class="action-amount text-red">${fmtShort(e.amount)}</div></div>`),
    ...frozenList.slice(0, 1).map(e => `<div class="action-item"><div><div class="action-title">${t('act_frozen', { name: e.party_name })}</div><div class="action-meta">LegalSmart • ${e.ref_code}</div></div><div class="action-amount" style="color:#d97706;">${fmtShort(e.amount)}</div></div>`)
  ];
  document.getElementById('actionList').innerHTML = items.join('');
}

// Plugin vẽ % lên đầu cột và số tiền vào giữa cột
const barLabelPlugin = {
  id: 'barLabelPlugin',
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    const total = chart.data.datasets[0].data.reduce((a, b) => a + Math.abs(b), 0) || 1;
    chart.data.datasets[0].data.forEach((val, idx) => {
      const meta = chart.getDatasetMeta(0).data[idx];
      if (!meta) return;
      const pct = Math.round((Math.abs(val) / total) * 100);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 12px Inter';
      ctx.fillText(`${pct}%`, meta.x, meta.y - 8);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px Inter';
      const midY = (meta.y + meta.base) / 2;
      if (Math.abs(meta.base - meta.y) > 28) ctx.fillText(fmtShort(val), meta.x, midY + 4);
      ctx.restore();
    });
  }
};

function renderChart(totalIn, totalOut, closing) {
  const ctx = document.getElementById('cashflowChart').getContext('2d');
  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: [t('chart_in'), t('chart_out'), t('chart_closing')],
      datasets: [{
        data: [totalIn, totalOut, Math.max(closing, 0)],
        backgroundColor: ['#10b981', '#ef4444', closing >= 0 ? '#0284c7' : '#991b1b'],
        borderRadius: 8,
        maxBarThickness: 80
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { callback: (v) => fmtShort(v) } }
      }
    },
    plugins: [barLabelPlugin]
  });
}

function renderInternalView() {
  const mapCat = { salary: t('cat_salary'), rent: t('cat_rent'), tax: t('cat_tax'), other: t('cat_other') };
  document.getElementById('tableInternalOutflows').innerHTML = state.internalOutflows.length
    ? state.internalOutflows.map(r => `
      <tr>
        <td>${mapCat[r.category] || r.category}</td>
        <td>${r.description}</td>
        <td>${r.due_date}</td>
        <td class="text-right"><strong>${fmt(r.amount)}</strong></td>
        <td><span class="tag tag-upcoming">${r.status === 'paid' ? t('status_paid') : t('status_planned')}</span></td>
        <td class="text-right"><button class="btn btn-secondary" onclick="deleteOutflow('${r.id}')">${t('btn_delete')}</button></td>
      </tr>`).join('')
    : `<tr><td colspan="6" style="text-align:center;color:#94a3b8;">${t('empty_internal')}</td></tr>`;
}

window.deleteOutflow = async (id) => {
  if (!confirm(t('confirm_delete'))) return;
  if (isConfigured) await sb.from('cf_outflows').delete().eq('id', id);
  state.internalOutflows = state.internalOutflows.filter(x => x.id !== id);
  state.events = state.events.filter(x => !(x.source_module === 'Internal' && x.id === id));
  loadData();
};

// === EVENT LISTENERS ===
document.getElementById('langSelect')?.addEventListener('change', (e) => {
  currentLang = e.target.value;
  localStorage.setItem('fs_lang', currentLang);
  localStorage.setItem('arsmart_lang', currentLang);
  applyLanguage();
});

document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item[data-view]').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`view-${btn.dataset.view}`).classList.add('active');
  });
});

document.querySelectorAll('.mode-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    state.mode = tab.dataset.mode;
    render();
  });
});

document.getElementById('conservativeToggle').addEventListener('change', (e) => {
  state.conservative = e.target.checked;
  render();
});

document.getElementById('moduleSwitcherBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  document.getElementById('moduleSwitcherMenu').classList.toggle('open');
});
document.addEventListener('click', () => document.getElementById('moduleSwitcherMenu').classList.remove('open'));

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => document.getElementById(btn.dataset.close).classList.remove('open'));
});

document.getElementById('editBalanceBtn').addEventListener('click', () => {
  document.getElementById('inputBalance').value = state.settings.current_balance;
  document.getElementById('inputThreshold').value = state.settings.low_balance_threshold;
  document.getElementById('balanceModal').classList.add('open');
});

document.getElementById('balanceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const bal = Number(document.getElementById('inputBalance').value);
  const thr = Number(document.getElementById('inputThreshold').value);
  state.settings.current_balance = bal;
  state.settings.low_balance_threshold = thr;
  state.settings.updated_at = new Date().toISOString();

  if (isConfigured && state.companyId) {
    await sb.from('cf_settings').upsert({
      company_id: state.companyId,
      current_balance: bal,
      low_balance_threshold: thr,
      updated_at: state.settings.updated_at
    }, { onConflict: 'company_id' });
  }
  document.getElementById('balanceModal').classList.remove('open');
  updateStatusLabel();
  render();
});

['openAddOutflowBtn', 'openAddOutflowBtn2'].forEach(id => {
  document.getElementById(id).addEventListener('click', () => {
    document.getElementById('outflowDate').value = addDays(3);
    document.getElementById('outflowModal').classList.add('open');
  });
});

document.getElementById('outflowForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const row = {
    category: document.getElementById('outflowCategory').value,
    description: document.getElementById('outflowDesc').value,
    amount: Number(document.getElementById('outflowAmount').value),
    due_date: document.getElementById('outflowDate').value,
    status: 'planned'
  };
  if (isConfigured && state.companyId) {
    await sb.from('cf_outflows').insert({ ...row, company_id: state.companyId });
    await loadData();
  } else {
    state.internalOutflows.push({ ...row, id: 'demo-' + Date.now() });
    state.events.push({ source_module: 'Internal', flow_type: 'OUT', party_name: row.description, ref_code: row.category.toUpperCase(), due_date: row.due_date, amount: row.amount, status_tag: 'upcoming' });
    render();
  }
  e.target.reset();
  document.getElementById('outflowModal').classList.remove('open');
});

loadData();

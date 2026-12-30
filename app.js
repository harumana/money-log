/* FIN LOG — calendar ledger PWA */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * constants
   * ------------------------------------------------------------------ */
  const DEFAULT_API = 'https://money-log.hrmnt8687.workers.dev';
  const DEFAULT_METHODS = ['현대카드', '하나카드', '우리은행', '네이버페이', '카카오페이', '토스페이', '체크/계좌', '현금'];
  const CATS = {
    expense: ['식비', '카페·간식', '교통', '쇼핑', '생활', '문화·여가', '의료·건강', '덕질', '경조사', '주거·고정비', '구독', '기타'],
    income: ['급여', '부수입', '이체', '기타'],
    transfer: ['카드대금', '이체', '저축'],
  };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const EXIT_TRANSFER = '↔';

  // 대한민국 법정공휴일 · 대체공휴일 (2026~2027)
  const HOLIDAYS = {
    '2026-01-01': '신정',
    '2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴',
    '2026-03-01': '삼일절', '2026-03-02': '대체공휴일',
    '2026-05-01': '노동절', '2026-05-05': '어린이날',
    '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일',
    '2026-06-03': '전국동시지방선거', '2026-06-06': '현충일',
    '2026-07-17': '제헌절',
    '2026-08-15': '광복절', '2026-08-17': '대체공휴일',
    '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
    '2026-10-03': '개천절', '2026-10-05': '대체공휴일', '2026-10-09': '한글날',
    '2026-12-25': '성탄절',
    '2027-01-01': '신정',
    '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일',
    '2027-03-01': '삼일절',
    '2027-05-01': '노동절', '2027-05-03': '대체공휴일', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날',
    '2027-06-06': '현충일',
    '2027-07-17': '제헌절', '2027-07-19': '대체공휴일',
    '2027-08-15': '광복절', '2027-08-16': '대체공휴일',
    '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
    '2027-10-03': '개천절', '2027-10-04': '대체공휴일', '2027-10-09': '한글날', '2027-10-11': '대체공휴일',
    '2027-12-25': '성탄절', '2027-12-27': '대체공휴일',
  };
  const CARD_BILL_RE = /현대카드|신한카드|삼성카드|롯데카드|국민카드|KB카드|하나카드|비씨카드|BC카드|우리카드|카드\s*대금|카드\s*결제|카드\s*청구|카드\s*값|카드값/;

  /* ------------------------------------------------------------------ *
   * state
   * ------------------------------------------------------------------ */
  const qs = new URLSearchParams(location.search);
  const DEMO = qs.get('demo') === '1';
  const NS = DEMO ? 'money-log:demo:' : 'money-log:';
  const view = document.getElementById('view');
  const sheetEl = document.getElementById('sheet');
  const sheetHead = document.getElementById('sheet-head');
  const sheetBody = document.getElementById('sheet-body');
  const backdrop = document.getElementById('backdrop');

  const S = {
    tab: 'cal',
    cal: { y: 0, m: 0 },
    stats: { mode: 'month', y: 0, m: 0 },
    hist: { q: '', type: 'all', method: 'all', cat: 'all', tag: 'all' },
    api: DEFAULT_API,
    token: '',
    remote: false,
    syncing: false,
    tx: [],
    fixed: [],
    lastMethod: '현대카드',
    methods: [],
  };
  let sheetOpen = false;
  let onboardOpen = false;

  /* ------------------------------------------------------------------ *
   * tiny helpers
   * ------------------------------------------------------------------ */
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const wday = (y, m, d) => new Date(y, m - 1, d).getDay();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('ko-KR');
  const fmtSigned = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n));
  const $ = (sel, el = document) => el.querySelector(sel);
  const ic = (name, size = 22, style = '') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"${style ? ` style="${style}"` : ''}><use href="#i-${name}"/></svg>`;

  function today() {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
  }
  function relMonth(y, m, delta) {
    const t = y * 12 + (m - 1) + delta;
    return { y: Math.floor(t / 12), m: (((t % 12) + 12) % 12) + 1 };
  }
  function parseYMD(s) {
    const p = String(s || '').split('-').map(Number);
    return { y: p[0], m: p[1], d: p[2] };
  }
  function genId(prefix) {
    return `${prefix || 'tx'}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }
  function hashStr(str) {
    const s = String(str);
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193);
      h2 ^= c; h2 = Math.imul(h2, 0x85ebca6b); h2 = (h2 << 13) | (h2 >>> 19);
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }
  const sigOf = (t) => `${t.date}|${t.amount}|${t.merchant}|${t.type}|${t.isCancel ? 'c' : ''}`;

  /* ------------------------------------------------------------------ *
   * storage
   * ------------------------------------------------------------------ */
  const ls = {
    get(k, def) {
      try { const v = localStorage.getItem(NS + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
    },
    set(k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(NS + k); } catch (e) {} },
  };
  function persistLocal() { ls.set('tx', S.tx); ls.set('fixed', S.fixed); }
  function cacheSet() { if (!DEMO) ls.set('cache', { tx: S.tx, fixed: S.fixed, t: Date.now() }); }
  function saveSettings() { if (!DEMO) ls.set('settings', { api: S.api, token: S.token }); }

  /* ------------------------------------------------------------------ *
   * payment methods (localStorage: money-log:methods)
   * ------------------------------------------------------------------ */
  function cleanMethod(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 16); }
  function loadMethods() {
    const v = ls.get('methods', null);
    if (!Array.isArray(v)) return DEFAULT_METHODS.slice();
    const out = [];
    for (const x of v) { const n = cleanMethod(x); if (n && !out.includes(n)) out.push(n); }
    return out.length ? out : DEFAULT_METHODS.slice();
  }
  function saveMethods() { ls.set('methods', S.methods); }
  function allMethodNames() {
    const out = S.methods.slice();
    const used = new Map();
    for (const t of S.tx) if (t.method) used.set(t.method, (used.get(t.method) || 0) + 1);
    [...used.entries()].sort((a, b) => b[1] - a[1]).forEach(([m]) => { if (!out.includes(m)) out.push(m); });
    return out;
  }
  function defaultMethod() {
    if (S.methods.includes(S.lastMethod)) return S.lastMethod;
    if (S.methods.includes('현대카드')) return '현대카드';
    return S.methods[0] || '현금';
  }
  function addMethod(raw) {
    const n = cleanMethod(raw);
    if (!n) return { ok: false, reason: 'empty' };
    if (S.methods.includes(n)) return { ok: true, name: n, existed: true };
    S.methods.push(n);
    saveMethods();
    return { ok: true, name: n, existed: false };
  }
  function removeMethod(name) {
    const i = S.methods.indexOf(name);
    if (i < 0) return false;
    S.methods.splice(i, 1);
    saveMethods();
    return true;
  }
  function restoreDefaultMethods() {
    const added = DEFAULT_METHODS.filter((m) => !S.methods.includes(m));
    const customs = S.methods.filter((m) => !DEFAULT_METHODS.includes(m));
    S.methods = DEFAULT_METHODS.concat(customs);
    saveMethods();
    return added;
  }
  function methodChipsHtml(selected) {
    const list = S.methods.slice();
    if (selected && !list.includes(selected)) list.push(selected);
    return list.map((m) => `<button type="button" class="chip${selected === m ? ' on' : ''}" data-v="${esc(m)}">${esc(m)}</button>`).join('')
      + `<button type="button" class="chip add" data-method-add="1" aria-label="결제수단 추가">${ic('plus', 13)} 추가</button>`;
  }
  // chip picker + inline "+ 추가" composer inside add/edit sheets
  function bindMethodPicker(el, st, onChange) {
    const comp = document.createElement('div');
    comp.className = 'method-add-row';
    comp.hidden = true;
    comp.innerHTML = `<input type="text" class="method-add-input" placeholder="새 결제수단 이름" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="method-add-ok">추가</button>`;
    el.insertAdjacentElement('afterend', comp);
    const inp = comp.querySelector('input');
    function render() { el.innerHTML = methodChipsHtml(st.method); }
    function closeComposer() { comp.hidden = true; }
    function commit() {
      const r = addMethod(inp.value);
      if (!r.ok) { showToast('결제수단 이름을 입력해 주세요'); inp.focus(); return; }
      st.method = r.name;
      render();
      closeComposer();
      if (onChange) onChange(r.name);
      if (r.existed) showToast('이미 있는 결제수단이에요');
    }
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-method-add]')) {
        if (comp.hidden) { comp.hidden = false; inp.value = ''; setTimeout(() => inp.focus(), 20); }
        else closeComposer();
        return;
      }
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      st.method = b.dataset.v;
      el.querySelectorAll('button[data-v]').forEach((x) => x.classList.toggle('on', x === b));
      if (onChange) onChange(st.method);
    });
    comp.addEventListener('click', (e) => { if (e.target.closest('.method-add-ok')) commit(); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
    render();
    return { render, openComposer: () => { comp.hidden = false; inp.value = ''; setTimeout(() => inp.focus(), 20); } };
  }

  /* ------------------------------------------------------------------ *
   * ledger calculations
   * ------------------------------------------------------------------ */
  function txInMonth(y, m) {
    const pre = `${y}-${pad(m)}-`;
    return S.tx.filter((t) => String(t.date || '').startsWith(pre));
  }
  function fixedOcc(y, m) {
    const out = [];
    const ym = `${y}-${pad(m)}`;
    for (const f of S.fixed) {
      if (f.autoApply === false) continue;
      const start = f.startMonth || (f.createdAt ? String(f.createdAt).slice(0, 7) : null);
      if (start && ym < start) continue;
      const d = Math.min(Math.max(1, Number(f.day) || 1), daysIn(y, m));
      out.push({
        id: `fx:${f.id}:${y}-${pad(m)}`, virtual: true, fixedId: f.id, kind: f.kind || 'fixed',
        type: 'expense', isCancel: false, isCardBill: false, currency: 'KRW', amount: Number(f.amount) || 0,
        merchant: f.name || '고정비', category: f.category || ((f.kind === 'subscription') ? '구독' : '고정비'),
        memo: f.memo || '', date: ymd(y, m, d), time: null, method: f.method || '체크/계좌', tags: [],
        installmentMonths: 0, source: 'fixed',
      });
    }
    return out;
  }
  function entriesInMonth(y, m) { return txInMonth(y, m).concat(fixedOcc(y, m)); }

  function monthSummary(y, m) {
    let income = 0, spend = 0, fixed = 0;
    for (const t of entriesInMonth(y, m)) {
      if (t.currency && t.currency !== 'KRW') continue;
      if (t.type === 'income') income += t.amount;
      else if (t.type === 'expense') {
        const a = t.isCancel ? -t.amount : t.amount;
        if (t.source === 'fixed') fixed += a; else spend += a;
      }
    }
    return { income, spend, fixed, total: spend + fixed, left: income - spend - fixed };
  }
  function yearSummary(y) {
    const s = { income: 0, spend: 0, fixed: 0, total: 0, left: 0, months: [] };
    for (let m = 1; m <= 12; m++) {
      const ms = monthSummary(y, m);
      s.income += ms.income; s.spend += ms.spend; s.fixed += ms.fixed; s.total += ms.total;
      s.months.push(ms.total);
    }
    s.left = s.income - s.spend - s.fixed;
    return s;
  }
  function categoryBreakdown(mode, y, m) {
    const list = mode === 'month' ? entriesInMonth(y, m) : (() => { const a = []; for (let mm = 1; mm <= 12; mm++) a.push(...entriesInMonth(y, mm)); return a; })();
    const map = new Map();
    let total = 0;
    for (const t of list) {
      if (t.currency && t.currency !== 'KRW') continue;
      if (t.type !== 'expense') continue;
      const cat = t.category || '기타';
      const amt = t.isCancel ? -t.amount : t.amount;
      map.set(cat, (map.get(cat) || 0) + amt);
      total += amt;
    }
    const arr = [...map.entries()].filter((x) => x[1] > 0.5).sort((a, b) => b[1] - a[1]);
    return { arr, total };
  }
  function installments() {
    const t0 = today();
    const out = [];
    for (const t of S.tx) {
      if (t.type !== 'expense' || t.isCancel || !(t.installmentMonths > 1) || (t.currency && t.currency !== 'KRW')) continue;
      const p = parseYMD(t.date);
      if (!p.y) continue;
      const elapsed = (t0.y - p.y) * 12 + (t0.m - p.m);
      const remain = t.installmentMonths - elapsed;
      if (remain > 0 && elapsed >= 0) out.push({ t, no: elapsed + 1, remain });
    }
    return out.sort((a, b) => (b.t.date || '').localeCompare(a.t.date || ''));
  }
  function nextBilling(day) {
    const t = today();
    const d = Math.min(day, daysIn(t.y, t.m));
    if (d >= t.d) return { y: t.y, m: t.m, d };
    const nm = relMonth(t.y, t.m, 1);
    return { y: nm.y, m: nm.m, d: Math.min(day, daysIn(nm.y, nm.m)) };
  }

  /* ------------------------------------------------------------------ *
   * API
   * ------------------------------------------------------------------ */
  async function api(path, opts) {
    opts = opts || {};
    const res = await fetch(S.api.replace(/\/+$/, '') + path, {
      method: opts.method || 'GET',
      headers: {
        Authorization: 'Bearer ' + S.token,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && data.error) || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  async function syncRemote() {
    const d = await api('/api/data');
    S.tx = Array.isArray(d.transactions) ? d.transactions : [];
    S.fixed = Array.isArray(d.fixed) ? d.fixed : [];
    cacheSet();
  }

  async function addTxRecord(raw) {
    if (S.remote) {
      const r = await api('/api/transactions', { method: 'POST', body: { tx: raw } });
      if (r.tx) S.tx.push(r.tx);
      cacheSet();
      return r.tx;
    }
    const now = new Date().toISOString();
    const tx = { ...raw, id: raw.id || genId('tx'), createdAt: raw.createdAt || now, updatedAt: now };
    S.tx.push(tx);
    persistLocal();
    return tx;
  }
  async function updateTxRecord(tx, oldDate) {
    if (S.remote) {
      const r = await api('/api/transactions/' + encodeURIComponent(tx.id), { method: 'PATCH', body: { oldDate, tx } });
      const i = S.tx.findIndex((x) => x.id === tx.id);
      if (i >= 0) S.tx[i] = r.tx; else S.tx.push(r.tx);
      cacheSet();
      return r.tx;
    }
    const i = S.tx.findIndex((x) => x.id === tx.id);
    const upd = { ...tx, updatedAt: new Date().toISOString() };
    if (i >= 0) S.tx[i] = upd; else S.tx.push(upd);
    persistLocal();
    return upd;
  }
  async function deleteTxRecord(tx) {
    if (S.remote) {
      await api('/api/transactions/' + encodeURIComponent(tx.id) + '?date=' + encodeURIComponent(tx.date), { method: 'DELETE' });
      const i = S.tx.findIndex((x) => x.id === tx.id);
      if (i >= 0) S.tx.splice(i, 1);
      cacheSet();
      return;
    }
    const i = S.tx.findIndex((x) => x.id === tx.id);
    if (i >= 0) S.tx.splice(i, 1);
    persistLocal();
  }
  async function bulkAddRecords(items) {
    if (S.remote) {
      const r = await api('/api/transactions/bulk', { method: 'POST', body: { items } });
      await syncRemote();
      return r;
    }
    const sigs = new Set(S.tx.map(sigOf));
    const ids = [];
    let added = 0, skipped = 0;
    for (const it of items) {
      if (sigs.has(sigOf(it))) { skipped++; continue; }
      S.tx.push(it);
      sigs.add(sigOf(it));
      added++;
      ids.push({ id: it.id, date: it.date });
    }
    persistLocal();
    return { added, skipped, ids };
  }
  async function bulkDeleteRecords(items) {
    if (!items || !items.length) return;
    if (S.remote) {
      await api('/api/transactions/bulk-delete', { method: 'POST', body: { items } });
      await syncRemote();
      return;
    }
    const set = new Set(items.map((x) => x.id));
    S.tx = S.tx.filter((t) => !set.has(t.id));
    persistLocal();
  }
  async function saveFixedList(items) {
    if (S.remote) {
      const r = await api('/api/fixed', { method: 'PUT', body: { items } });
      S.fixed = Array.isArray(r.items) ? r.items : items;
      cacheSet();
    } else {
      S.fixed = items;
      persistLocal();
    }
  }

  /* ------------------------------------------------------------------ *
   * toast
   * ------------------------------------------------------------------ */
  let toastTimer = null;
  function showToast(msg, actionLabel, fn, ms) {
    const el = document.getElementById('toast');
    el.innerHTML = `<span>${esc(msg)}</span>` + (actionLabel ? `<button id="toast-act">${esc(actionLabel)}</button>` : '');
    el.classList.add('on');
    if (actionLabel) {
      const b = document.getElementById('toast-act');
      if (b) b.onclick = () => { el.classList.remove('on'); if (fn) fn(); };
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), ms || (actionLabel ? 7000 : 2200));
  }

  /* ------------------------------------------------------------------ *
   * calendar tab
   * ------------------------------------------------------------------ */
  function renderCalendar() {
    const { y, m } = S.cal;
    const sum = monthSummary(y, m);
    const t = today();
    const isNow = t.y === y && t.m === m;
    const lbl = isNow ? '이번 달 여윳돈' : `${m}월 여윳돈`;
    const pct = sum.income > 0 ? Math.max(0, Math.min(100, (sum.left / sum.income) * 100)) : 0;

    const dm = {};
    for (const x of entriesInMonth(y, m)) {
      if (x.currency && x.currency !== 'KRW') continue;
      if (x.type === 'transfer') continue;
      const o = dm[x.date] || (dm[x.date] = { inc: 0, exp: 0 });
      if (x.type === 'income' || x.isCancel) o.inc += x.amount; else o.exp += x.amount;
    }

    const first = wday(y, m, 1);
    const todayS = ymd(t.y, t.m, t.d);
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const dt = new Date(y, m - 1, 1 + i - first);
      const cy = dt.getFullYear(), cm = dt.getMonth() + 1, cd = dt.getDate();
      const ds = ymd(cy, cm, cd);
      const other = cm !== m;
      const wd = dt.getDay();
      const isHol = !!HOLIDAYS[ds];
      const cls = ['cell'];
      if (other) cls.push('other');
      else {
        if (wd === 0 || isHol) cls.push('red');
        else if (wd === 6) cls.push('sat');
        if (ds === todayS) cls.push('today');
      }
      let amtHtml = '';
      if (!other) {
        const o = dm[ds];
        if (o) {
          if (o.inc > 0) {
            const s = fmt(o.inc);
            amtHtml += `<span class="amt inc${s.length > 7 ? ' long' : ''}">+${s}</span>`;
          }
          if (o.exp > 0) {
            const s = fmt(o.exp);
            amtHtml += `<span class="amt${s.length > 8 ? ' long' : ''}">-${s}</span>`;
          }
        }
      }
      cells += `<button class="${cls.join(' ')}" data-act="cell" data-date="${ds}"><span class="d">${cd}</span>${amtHtml}</button>`;
    }

    view.innerHTML = `<div class="page">
      <div class="top">
        <div class="headcol">
          <span class="brand">FIN LOG</span>
          <div class="month">
            <button class="nav" data-act="cal-prev" aria-label="이전 달">${ic('left', 17)}</button>
            <span>${y}년 ${m}월</span>
            <button class="nav" data-act="cal-next" aria-label="다음 달">${ic('right', 17)}</button>
          </div>
        </div>
        <button class="add" data-act="open-add" aria-label="추가">${ic('plus', 20)}</button>
      </div>
      <div class="card">
        <div class="lbl">${lbl}</div>
        <div class="big">${sum.left < 0 ? '-' : sum.left > 0 ? '+' : ''}${fmt(Math.abs(sum.left))}<span class="unit">원</span></div>
        <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <div class="three">
          <div><div class="k">벌 돈</div><div class="v">${fmt(sum.income)}</div></div>
          <div><div class="k">쓴 돈</div><div class="v">${fmt(sum.spend)}</div></div>
          <div><div class="k">고정비</div><div class="v">${fmt(sum.fixed)}</div></div>
        </div>
      </div>
      <div class="cal">
        <div class="wk"><span class="sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span></div>
        <div class="grid">${cells}</div>
      </div>
    </div>`;
  }

  /* ------------------------------------------------------------------ *
   * entry helpers
   * ------------------------------------------------------------------ */
  function entrySort(a, b) {
    return String(b.time || '').localeCompare(String(a.time || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  }
  function entryMeta(t) {
    const parts = [];
    if (t.source === 'fixed') parts.push(t.kind === 'subscription' ? '구독' : '고정비');
    if (t.type === 'transfer') parts.push(t.isCardBill ? '카드대금' : '이체');
    else if (t.category) parts.push(t.category);
    if (t.isCancel && t.category !== '취소·환불') parts.push('취소');
    if (t.method) parts.push(t.cardName ? `${t.method} · ${t.cardName}` : t.method);
    if (t.installmentMonths > 1) parts.push(`할부 ${t.installmentMonths}개월`);
    if (t.tags && t.tags.length) parts.push(t.tags.map((x) => '#' + x).join(' '));
    if (t.currency && t.currency !== 'KRW') parts.push(t.currency);
    if (t.memo) parts.push(t.memo);
    return parts.join(' · ');
  }
  function entryAmt(t) {
    if (t.currency && t.currency !== 'KRW') return `<span class="ramt">${Number(t.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${esc(t.currency)}</span>`;
    if (t.type === 'transfer') return `<span class="ramt tr">${fmt(t.amount)}원</span>`;
    if (t.type === 'income' || t.isCancel) return `<span class="ramt inc">+${fmt(t.amount)}원</span>`;
    return `<span class="ramt">-${fmt(t.amount)}원</span>`;
  }

  /* ------------------------------------------------------------------ *
   * history tab
   * ------------------------------------------------------------------ */
  function histPool() {
    const cats = new Map();
    const tags = new Map();
    for (const t of S.tx) {
      if (t.category) cats.set(t.category, (cats.get(t.category) || 0) + 1);
      for (const g of (t.tags || [])) tags.set(g, (tags.get(g) || 0) + 1);
    }
    return {
      cats: [...cats.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]),
      tags: [...tags.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]),
    };
  }
  function filteredTx() {
    const q = S.hist.q.trim().toLowerCase();
    const qn = q.replace(/[,\s]/g, '');
    return S.tx.filter((t) => {
      if (S.hist.type !== 'all' && t.type !== S.hist.type) return false;
      if (S.hist.method !== 'all' && t.method !== S.hist.method) return false;
      if (S.hist.cat !== 'all' && (t.category || '기타') !== S.hist.cat) return false;
      if (S.hist.tag !== 'all' && !(t.tags || []).includes(S.hist.tag)) return false;
      if (q) {
        const hay = [t.merchant, t.memo, t.category, t.method, (t.tags || []).map((x) => '#' + x).join(' '), String(t.amount), fmt(t.amount)].join(' ').toLowerCase();
        if (!hay.includes(q) && !(qn && String(t.amount).includes(qn))) return false;
      }
      return true;
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.time || '').localeCompare(String(a.time || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  function historyListHtml() {
    const list = filteredTx();
    if (!list.length) {
      return `<div class="empty">${S.tx.length ? '조건에 맞는 내역이 없어요' : '아직 내역이 없어요'}</div>`;
    }
    const groups = new Map();
    for (const t of list) {
      if (!groups.has(t.date)) groups.set(t.date, []);
      groups.get(t.date).push(t);
    }
    let html = '';
    for (const [date, items] of groups) {
      const p = parseYMD(date);
      const hol = HOLIDAYS[date];
      let dayExp = 0;
      for (const t of items) {
        if (t.type === 'expense' && !(t.currency && t.currency !== 'KRW')) dayExp += t.isCancel ? -t.amount : t.amount;
      }
      html += `<div class="date-head"><span class="dh-l">${p.m}월 ${p.d}일 ${WD[wday(p.y, p.m, p.d)]}요일${hol ? ' · ' + hol : ''}</span><span class="dh-r">${dayExp ? (dayExp > 0 ? '-' : '+') + fmt(Math.abs(dayExp)) + '원' : ''}</span></div>`;
      html += `<div class="list">${items.map((t) => `
        <div class="row" data-act="edit-entry" data-id="${esc(t.id)}" data-date="${esc(t.date)}">
          <div class="rbody">
            <div class="rname">${esc(t.merchant || '(이름 없음)')}${t.isCancel ? ' <span class="fx-tag">취소</span>' : ''}</div>
            <div class="rsub">${esc(entryMeta(t))}</div>
          </div>
          ${entryAmt(t)}
        </div>`).join('')}</div>`;
    }
    return html;
  }
  function filterChipsHtml() {
    const pool = histPool();
    const h = S.hist;
    const row = (label, chips) => `<div class="chips filter-row"><span class="flabel">${label}</span>${chips}</div>`;
    const chip = (act, val, cur, text) => `<button class="chip${cur === val ? ' on' : ''}" data-act="${act}" data-v="${esc(val)}">${esc(text)}</button>`;
    let html = '';
    const mlist = allMethodNames();
    if (h.method !== 'all' && !mlist.includes(h.method)) h.method = 'all';
    html += row('결제', chip('f-method', 'all', h.method, '전체') + mlist.map((m) => chip('f-method', m, h.method, m)).join(''));
    html += row('유형', chip('f-type', 'all', h.type, '전체') + [['expense', '지출'], ['income', '수입'], ['transfer', '이체']].map(([v, t]) => chip('f-type', v, h.type, t)).join(''));
    if (pool.cats.length) {
      html += row('분류', chip('f-cat', 'all', h.cat, '전체') + pool.cats.slice(0, 14).map((c) => chip('f-cat', c, h.cat, c)).join(''));
    }
    if (pool.tags.length) {
      html += row('태그', chip('f-tag', 'all', h.tag, '#전체') + pool.tags.slice(0, 16).map((g) => chip('f-tag', g, h.tag, '#' + g)).join(''));
    }
    return html;
  }
  function renderHistory() {
    view.innerHTML = `<div class="page">
      <div class="top">
        <div class="headcol"><span class="brand">FIN LOG</span><div class="title">내역</div></div>
        <div class="top-actions">
          <button class="icon-btn" data-act="open-settings" aria-label="설정">${ic('sliders', 19)}</button>
          <button class="add" data-act="open-add" aria-label="추가">${ic('plus', 20)}</button>
        </div>
      </div>
      <div class="search">
        ${ic('search', 18)}
        <input id="hist-q" type="search" placeholder="가맹점 · 메모 · 태그 검색" value="${esc(S.hist.q)}" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button class="clr" data-act="hist-clear" aria-label="검색어 지우기" style="visibility:${S.hist.q ? 'visible' : 'hidden'}">${ic('x', 15)}</button>
      </div>
      ${filterChipsHtml()}
      <div id="hist-list">${historyListHtml()}</div>
    </div>`;
  }

  /* ------------------------------------------------------------------ *
   * stats tab
   * ------------------------------------------------------------------ */
  function renderStats() {
    const st = S.stats;
    const mode = st.mode;
    const y = st.y, m = st.m;
    const sum = mode === 'month' ? monthSummary(y, m) : yearSummary(y);
    let prevSum;
    if (mode === 'month') { const pm = relMonth(y, m, -1); prevSum = monthSummary(pm.y, pm.m); }
    else prevSum = yearSummary(y - 1);

    let badge = '';
    if (prevSum.total > 0 && (sum.total > 0 || prevSum.total > 0)) {
      const diff = sum.total - prevSum.total;
      const cls = diff < 0 ? '' : diff > 0 ? 'up' : 'flat';
      badge = `<span class="badge ${cls}">${mode === 'month' ? '지난달 대비' : '작년 대비'} ${diff > 0 ? '+' : diff < 0 ? '-' : ''}${fmt(Math.abs(diff))}원</span>`;
    }
    const pct = sum.income > 0 ? Math.max(0, Math.min(100, (sum.left / sum.income) * 100)) : 0;
    const lbl = mode === 'month' ? `${m}월 여윳돈` : `${y}년 여윳돈`;

    const nav = mode === 'month'
      ? `<button class="nav" data-act="stat-prev" aria-label="이전 달">${ic('left', 17)}</button><span>${y}년 ${m}월</span><button class="nav" data-act="stat-next" aria-label="다음 달">${ic('right', 17)}</button>`
      : `<button class="nav" data-act="stat-prev" aria-label="이전 해">${ic('left', 17)}</button><span>${y}년</span><button class="nav" data-act="stat-next" aria-label="다음 해">${ic('right', 17)}</button>`;

    let extra = '';
    if (mode === 'year') {
      const totals = sum.months;
      const max = Math.max(1, ...totals);
      const t = today();
      extra += `<div class="sec-head"><span class="sec-title">월별 지출</span><span class="sec-meta">${fmt(sum.total)}원</span></div>
        <div class="hbars"><div class="mbars">${totals.map((v, i) => `
          <button class="mbar${t.y === y && t.m === i + 1 ? ' now' : ''}" data-act="stat-goto-month" data-m="${i + 1}"><i style="height:${Math.max(2, Math.round((v / max) * 100))}%"></i><span>${i + 1}</span></button>`).join('')}</div></div>`;
    }

    const cb = categoryBreakdown(mode, y, m);
    let catHtml;
    if (!cb.arr.length) {
      catHtml = `<div class="empty">내역이 없어요</div>`;
    } else {
      const maxV = Math.max(1, ...cb.arr.map((x) => x[1]));
      catHtml = `<div class="hbars">${cb.arr.map(([name, v]) => `
        <div class="hbar">
          <div class="hbar-top"><span class="hbar-name">${esc(name)}</span><span class="hbar-val">${fmt(Math.round(v))}원<small>${Math.round((v / cb.total) * 100)}%</small></span></div>
          <div class="hbar-track"><div class="hbar-fill" style="width:${Math.max(2, (v / maxV) * 100).toFixed(1)}%"></div></div>
        </div>`).join('')}</div>`;
    }

    view.innerHTML = `<div class="page">
      <div class="top">
        <div class="headcol"><span class="brand">FIN LOG</span><div class="title">통계</div></div>
        <div class="top-actions"><button class="add" data-act="open-add" aria-label="추가">${ic('plus', 20)}</button></div>
      </div>
      <div class="stats-wrap">
        <div class="seg full" style="grid-template-columns:1fr 1fr">
          <button data-act="stat-mode" data-mode="month" class="${mode === 'month' ? 'on' : ''}">월간</button>
          <button data-act="stat-mode" data-mode="year" class="${mode === 'year' ? 'on' : ''}">연간</button>
        </div>
      </div>
      <div class="top" style="justify-content:center;min-height:44px;padding-top:8px">
        <div class="month" style="font-size:17px">${nav}</div>
      </div>
      <div class="card" style="margin-top:0">
        <div class="lbl">${lbl}</div>
        <div class="big">${sum.left < 0 ? '-' : sum.left > 0 ? '+' : ''}${fmt(Math.abs(sum.left))}<span class="unit">원</span></div>
        <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <div class="three">
          <div><div class="k">벌 돈</div><div class="v">${fmt(sum.income)}</div></div>
          <div><div class="k">쓴 돈</div><div class="v">${fmt(sum.spend)}</div></div>
          <div><div class="k">고정비</div><div class="v">${fmt(sum.fixed)}</div></div>
        </div>
        ${badge ? `<div>${badge}</div>` : ''}
      </div>
      ${extra}
      <div class="sec-head"><span class="sec-title">카테고리</span><span class="sec-meta">${fmt(Math.round(cb.total))}원</span></div>
      ${catHtml}
    </div>`;
  }

  /* ------------------------------------------------------------------ *
   * fixed tab
   * ------------------------------------------------------------------ */
  function renderFixed() {
    const fixedItems = S.fixed.filter((f) => (f.kind || 'fixed') === 'fixed');
    const subs = S.fixed.filter((f) => f.kind === 'subscription');
    const inst = installments();

    const rowHtml = (f) => {
      const isSub = f.kind === 'subscription';
      let subLine;
      if (isSub) {
        const nb = nextBilling(Number(f.day) || 1);
        subLine = `<span class="fx-next">다음 결제 ${nb.m}월 ${nb.d}일</span> · 매달 ${f.day}일${f.category ? ' · ' + esc(f.category) : ''}`;
      } else {
        subLine = `매달 ${f.day}일${f.category ? ' · ' + esc(f.category) : ''}${f.method ? ' · ' + esc(f.method) : ''}`;
      }
      return `<div class="row fx-row" data-act="edit-fixed" data-id="${esc(f.id)}">
        <div class="rbody"><div class="rname">${esc(f.name)}</div><div class="rsub">${subLine}</div></div>
        <div class="ramt">${fmt(f.amount)}원</div>
        <button class="switch${f.autoApply === false ? '' : ' on'}" data-act="toggle-fixed" data-id="${esc(f.id)}" aria-label="매달 자동 반영"></button>
      </div>`;
    };

    let html = `<div class="page">
      <div class="top">
        <div class="headcol"><span class="brand">FIN LOG</span><div class="title">고정비</div></div>
        <div class="top-actions"><button class="add" data-act="open-add" aria-label="고정비 추가">${ic('plus', 20)}</button></div>
      </div>`;

    html += `<div class="sec-head"><span class="sec-title">고정비</span><span class="sec-meta">${fixedItems.length ? fmt(fixedItems.reduce((a, b) => a + (b.autoApply === false ? 0 : Number(b.amount) || 0), 0)) + '원' : ''}</span></div>`;
    html += fixedItems.length ? `<div class="list">${fixedItems.map(rowHtml).join('')}</div>` : `<div class="empty">등록된 고정비가 없어요</div>`;

    html += `<div class="sec-head"><span class="sec-title">구독</span><span class="sec-meta">${subs.length ? fmt(subs.reduce((a, b) => a + (b.autoApply === false ? 0 : Number(b.amount) || 0), 0)) + '원' : ''}</span></div>`;
    html += subs.length ? `<div class="list">${subs.map(rowHtml).join('')}</div>` : `<div class="empty">등록된 구독이 없어요</div>`;

    if (inst.length) {
      html += `<div class="sec-head"><span class="sec-title">할부</span><span class="sec-meta">${inst.length}건</span></div>`;
      html += `<div class="list">${inst.map(({ t, no, remain }) => `
        <div class="row" data-act="edit-entry" data-id="${esc(t.id)}" data-date="${esc(t.date)}">
          <div class="rbody">
            <div class="rname">${esc(t.merchant)}</div>
            <div class="rsub">${t.installmentMonths}개월 중 ${Math.min(no, t.installmentMonths)}회차 · 남은 ${remain}회 · 월 ${fmt(Math.round(t.amount / t.installmentMonths))}원</div>
          </div>
          <div class="ramt">${fmt(t.amount)}원</div>
        </div>`).join('')}</div>`;
    }
    html += `</div>`;
    view.innerHTML = html;
  }

  /* ------------------------------------------------------------------ *
   * render dispatcher
   * ------------------------------------------------------------------ */
  function render() {
    document.querySelectorAll('#tabbar .tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
    if (S.tab === 'cal') renderCalendar();
    else if (S.tab === 'hist') renderHistory();
    else if (S.tab === 'stats') renderStats();
    else renderFixed();
  }
  function setTab(tab) {
    if (S.tab === tab) { view.scrollTop = 0; return; }
    S.tab = tab;
    view.scrollTop = 0;
    render();
  }

  /* ------------------------------------------------------------------ *
   * bottom sheet
   * ------------------------------------------------------------------ */
  function openSheet(opts) {
    sheetHead.innerHTML = `<div><div class="sheet-title">${opts.title || ''}</div>${opts.sub ? `<div class="sheet-sub">${opts.sub}</div>` : ''}</div><button class="sheet-x" data-act="close-sheet" aria-label="닫기">${ic('x', 16)}</button>`;
    sheetBody.innerHTML = opts.body || '';
    sheetEl.classList.add('on');
    sheetEl.setAttribute('aria-hidden', 'false');
    backdrop.classList.add('on');
    sheetOpen = true;
    sheetBody.scrollTop = 0;
    if (opts.onOpen) opts.onOpen();
  }
  function closeSheet() {
    sheetEl.classList.remove('on');
    sheetEl.setAttribute('aria-hidden', 'true');
    backdrop.classList.remove('on');
    sheetOpen = false;
    if (onboardOpen) { onboardOpen = false; if (!DEMO) ls.set('init', true); }
    setTimeout(() => { if (!sheetOpen) { sheetHead.innerHTML = ''; sheetBody.innerHTML = ''; } }, 320);
  }

  /* ------------------------------------------------------------------ *
   * date sheet
   * ------------------------------------------------------------------ */
  function openDateSheet(ds) {
    const p = parseYMD(ds);
    const entries = entriesInMonth(p.y, p.m).filter((t) => t.date === ds).sort(entrySort);
    const hol = HOLIDAYS[ds];
    const title = `${p.m}월 ${p.d}일 ${WD[wday(p.y, p.m, p.d)]}요일`;
    let inc = 0, exp = 0;
    for (const t of entries) {
      if (t.currency && t.currency !== 'KRW') continue;
      if (t.type === 'transfer') continue;
      if (t.type === 'income' || t.isCancel) inc += t.amount; else exp += t.amount;
    }
    let body = '';
    if (entries.length) {
      const parts = [];
      if (exp) parts.push(`쓴 돈 ${fmt(exp)}`);
      if (inc) parts.push(`번 돈 ${fmt(inc)}`);
      body += `<div class="dsheet-total"><span class="t1">${parts.join(' · ')}</span><span class="t2">${fmtSigned(inc - exp)}원</span></div>`;
      body += `<div class="dlist">${entries.map((t) => `
        <div class="drow" data-act="edit-entry" data-id="${esc(t.id)}" data-date="${esc(ds)}">
          <div class="rbody">
            <div class="rname">${esc(t.merchant)}${t.isCancel ? ' <span class="fx-tag">취소</span>' : ''}${t.source === 'fixed' ? ` <span class="fx-tag${t.kind === 'subscription' ? ' sub' : ''}">${t.kind === 'subscription' ? '구독' : '고정비'}</span>` : ''}</div>
            <div class="rsub">${esc(entryMeta(t).replace(/^고정비 · |^구독 · /, ''))}</div>
          </div>
          ${entryAmt(t)}
        </div>`).join('')}</div>`;
    } else {
      body += `<div class="empty" style="padding:26px 20px 8px">기록이 없어요</div>`;
    }
    body += `<button class="btn-primary with-ic" data-act="day-add" data-date="${ds}">${ic('plus', 18)} 이 날짜에 적기</button>`;
    openSheet({ title, sub: hol ? hol : '', body });
  }

  /* ------------------------------------------------------------------ *
   * transaction add/edit sheet
   * ------------------------------------------------------------------ */
  function merchantIndex() {
    const map = new Map();
    const sorted = [...S.tx].filter((t) => t.merchant && t.source !== 'fixed').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
    for (const t of sorted) if (!map.has(t.merchant)) map.set(t.merchant, t);
    return [...map.entries()];
  }
  function allTags() {
    const m = new Map();
    for (const t of S.tx) for (const g of (t.tags || [])) m.set(g, (m.get(g) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }
  function catPool(type) {
    const base = CATS[type] || CATS.expense;
    const counts = new Map();
    for (const t of S.tx) if (t.type === type && t.category) counts.set(t.category, (counts.get(t.category) || 0) + 1);
    const used = [...counts.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    return [...new Set([...used, ...base])];
  }

  function openTxSheet(existing, opts) {
    opts = opts || {};
    const editing = !!existing;
    const d = existing ? { ...existing } : {
      type: 'expense', amount: null, merchant: '', category: '', memo: '',
      date: opts.date || ymd(today().y, today().m, today().d), time: null,
      method: defaultMethod(), tags: [], installmentMonths: 0,
    };
    const st = {
      type: d.type || 'expense',
      method: d.method || defaultMethod(),
      inst: d.installmentMonths || 0,
      tags: [...(d.tags || [])],
      original: editing ? { ...existing } : null,
    };

    const html = `
      <div class="seg full" id="tx-type" style="grid-template-columns:repeat(3,1fr)">
        ${[['expense', '지출'], ['income', '수입'], ['transfer', '이체']].map(([v, t]) => `<button type="button" data-v="${v}" class="${st.type === v ? 'on' : ''}">${t}</button>`).join('')}
      </div>
      <div class="amt-wrap">
        <input id="tx-amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${d.amount ? fmt(d.amount) : ''}">
        <span class="won">원</span>
      </div>
      <div class="amt-line"></div>
      <div class="field">
        <label>가맹점 · 항목</label>
        <input id="tx-merchant" type="text" placeholder="예: 스타벅스" value="${esc(d.merchant || '')}" autocomplete="off" autocapitalize="off">
        <div id="tx-sugg" class="sugg"></div>
      </div>
      <div class="row2">
        <div class="field"><label>날짜</label><input id="tx-date" type="date" value="${esc(d.date || ymd(today().y, today().m, today().d))}"></div>
      </div>
      <div class="field">
        <label>카테고리</label>
        <input id="tx-cat" type="text" placeholder="선택" value="${esc(d.category || '')}" autocomplete="off">
        <div id="tx-cat-chips" class="chips wrap"></div>
      </div>
      <div class="field">
        <label class="with-note"><span>결제수단</span>${d.cardName ? `<span class="lbl-note" id="tx-card-name">${esc(d.method || '')} · ${esc(d.cardName)}</span>` : ''}</label>
        <div class="chips wrap method-chips" id="tx-method"></div>
      </div>
      <div class="field" id="tx-inst-box" style="${st.type === 'expense' ? '' : 'display:none'}">
        <label>할부</label>
        <div class="chips wrap" id="tx-inst">
          ${[0, 2, 3, 6, 12].map((n) => `<button type="button" class="chip${st.inst === n ? ' on' : ''}" data-v="${n}">${n ? n + '개월' : '일시불'}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>태그</label>
        <div id="tx-tags-sel" class="chips wrap"></div>
        <input id="tx-tag-input" type="text" placeholder="#칭다오 #덕질 #경조사" style="margin-top:8px" autocomplete="off" autocapitalize="off">
        <div id="tx-tag-sugg" class="chips wrap" style="margin-top:8px"></div>
      </div>
      <div class="field">
        <label>메모</label>
        <input id="tx-memo" type="text" value="${esc(d.memo || '')}" autocomplete="off">
      </div>
      <button class="btn-primary with-ic" id="tx-save" type="button">저장</button>
      ${editing ? `<button class="btn-ghost" id="tx-del" type="button">삭제</button>` : ''}
    `;

    openSheet({
      title: editing ? '내역 수정' : '내역 추가',
      body: html,
      onOpen: () => bindTxSheet(st, editing, opts),
    });
  }

  function bindTxSheet(st, editing, opts) {
    const q = (id) => document.getElementById(id);
    const amtEl = q('tx-amount');
    const merEl = q('tx-merchant');
    const catEl = q('tx-cat');
    const suggEl = q('tx-sugg');
    const catChips = q('tx-cat-chips');
    const instBox = q('tx-inst-box');
    const methodPicker = bindMethodPicker(q('tx-method'), st, (m) => {
      const note = q('tx-card-name');
      if (note) note.style.display = (st.original && m === (st.original.method || '')) ? '' : 'none';
    });

    function renderCatChips() {
      const cur = (catEl.value || '').trim();
      const qv = cur.toLowerCase();
      const pool = catPool(st.type).filter((c) => !qv || c.toLowerCase().includes(qv)).slice(0, 14);
      catChips.innerHTML = pool.map((c) => `<button type="button" class="chip${cur === c ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    }
    function renderTagSel() {
      q('tx-tags-sel').innerHTML = st.tags.map((g) => `<button type="button" class="chip on" data-rm="${esc(g)}">#${esc(g)}<span class="x">×</span></button>`).join('');
    }
    function renderTagSugg() {
      const inp = q('tx-tag-input');
      const qv = (inp.value || '').replace(/^#/, '').trim().toLowerCase();
      const pool = allTags().filter((g) => !st.tags.includes(g) && (!qv || g.toLowerCase().includes(qv))).slice(0, 10);
      q('tx-tag-sugg').innerHTML = pool.map((g) => `<button type="button" class="chip" data-tg="${esc(g)}">#${esc(g)}</button>`).join('');
    }
    function addTag(raw) {
      const g = String(raw || '').replace(/[#\s,]/g, '').slice(0, 24);
      if (g && !st.tags.includes(g)) st.tags.push(g);
      q('tx-tag-input').value = '';
      renderTagSel();
      renderTagSugg();
    }
    function renderSugg() {
      const qv = (merEl.value || '').trim().toLowerCase();
      if (!qv) { suggEl.classList.remove('on'); suggEl.innerHTML = ''; return; }
      const idx = merchantIndex();
      const starts = idx.filter((x) => x[0].toLowerCase().startsWith(qv));
      const incl = idx.filter((x) => !x[0].toLowerCase().startsWith(qv) && x[0].toLowerCase().includes(qv));
      const list = starts.concat(incl).slice(0, 6);
      if (!list.length) { suggEl.classList.remove('on'); suggEl.innerHTML = ''; return; }
      suggEl.innerHTML = list.map(([n, t]) => `<button type="button" class="sugg-item" data-m="${esc(n)}"><span class="sn">${esc(n)}</span><span class="sm">${esc([t.category, t.method ? (t.cardName ? t.method + ' · ' + t.cardName : t.method) : ''].filter(Boolean).join(' · '))}</span></button>`).join('');
      suggEl.classList.add('on');
    }
    function syncTypeUi() {
      document.querySelectorAll('#tx-type button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.type));
      instBox.style.display = st.type === 'expense' ? '' : 'none';
    }
    function syncMethodUi() {
      methodPicker.render();
    }

    // amount
    amtEl.addEventListener('input', () => {
      const digits = amtEl.value.replace(/[^\d]/g, '').slice(0, 12);
      amtEl.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    });
    // type
    q('tx-type').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      st.type = b.dataset.v;
      syncTypeUi();
      renderCatChips();
    });
    // merchant autocomplete
    merEl.addEventListener('input', renderSugg);
    merEl.addEventListener('focus', renderSugg);
    suggEl.addEventListener('click', (e) => {
      const b = e.target.closest('.sugg-item');
      if (!b) return;
      const name = b.dataset.m;
      const hit = merchantIndex().find((x) => x[0] === name);
      merEl.value = name;
      if (hit) {
        const t = hit[1];
        if (t.category) catEl.value = t.category;
        if (t.method) st.method = t.method;
        if (t.type === 'expense' || t.type === 'income') st.type = t.type;
        for (const g of (t.tags || [])) if (!st.tags.includes(g)) st.tags.push(g);
        syncTypeUi(); syncMethodUi(); renderCatChips(); renderTagSel(); renderTagSugg();
      }
      suggEl.classList.remove('on');
    });
    // category
    catEl.addEventListener('input', renderCatChips);
    catChips.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cat]');
      if (!b) return;
      catEl.value = b.dataset.cat;
      renderCatChips();
    });
    // method
    // (chip selection and "+ 추가" are handled by bindMethodPicker)
    // installment
    q('tx-inst').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      st.inst = Number(b.dataset.v);
      document.querySelectorAll('#tx-inst button').forEach((x) => x.classList.toggle('on', x === b));
    });
    // tags
    q('tx-tag-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ' ') { e.preventDefault(); addTag(e.target.value); }
    });
    q('tx-tag-input').addEventListener('input', renderTagSugg);
    q('tx-tag-sugg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tg]');
      if (!b) return;
      addTag(b.dataset.tg);
    });
    q('tx-tags-sel').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-rm]');
      if (!b) return;
      st.tags = st.tags.filter((g) => g !== b.dataset.rm);
      renderTagSel();
      renderTagSugg();
    });

    renderCatChips();
    renderTagSel();
    renderTagSugg();

    // save
    q('tx-save').onclick = async () => {
      const amount = Number(String(amtEl.value).replace(/[^\d]/g, ''));
      if (!amount) { showToast('금액을 입력해 주세요'); amtEl.focus(); return; }
      const date = q('tx-date').value || ymd(today().y, today().m, today().d);
      const merchant = (merEl.value || '').trim() || (catEl.value || '').trim() || (st.type === 'income' ? '수입' : st.type === 'transfer' ? '이체' : '지출');
      const payload = {
        ...(editing ? st.original : {}),
        type: st.type,
        amount,
        currency: 'KRW',
        merchant,
        category: (catEl.value || '').trim() || null,
        memo: (q('tx-memo').value || '').trim(),
        date,
        method: st.method,
        tags: st.tags.slice(),
        installmentMonths: st.type === 'expense' ? st.inst : 0,
        source: editing ? (st.original.source || 'manual') : 'manual',
      };
      if (!editing) payload.id = genId('tx');
      if (payload.cardName && editing && st.original && payload.method !== st.original.method) delete payload.cardName;
      try {
        if (editing) await updateTxRecord(payload, st.original.date);
        else await addTxRecord(payload);
        S.lastMethod = st.method;
        closeSheet();
        render();
        showToast(editing ? '수정했어요' : '저장했어요');
        if (opts.fromDate) openDateSheet(date);
      } catch (e) {
        showToast('저장하지 못했어요');
      }
    };

    if (editing) {
      q('tx-del').onclick = () => {
        const orig = st.original;
        closeSheet();
        deleteTxFlow(orig, opts.fromDate);
      };
    }
  }

  async function deleteTxFlow(tx, fromDate) {
    try {
      await deleteTxRecord(tx);
      render();
      if (fromDate) openDateSheet(tx.date);
      showToast('삭제했어요', '되돌리기', async () => {
        try {
          await addTxRecord(tx);
          render();
          if (fromDate) openDateSheet(tx.date);
          showToast('복구했어요');
        } catch (e) {}
      }, 8000);
    } catch (e) {
      showToast('삭제하지 못했어요');
    }
  }

  /* ------------------------------------------------------------------ *
   * fixed add/edit sheet
   * ------------------------------------------------------------------ */
  function openFixedSheet(id) {
    const editing = !!id;
    const f = editing ? S.fixed.find((x) => x.id === id) : null;
    const d = f || { kind: 'fixed', name: '', amount: null, day: today().d, category: '', method: '체크/계좌', memo: '', autoApply: true };
    const defFxMethod = (d.method || (S.methods.includes('체크/계좌') ? '체크/계좌' : defaultMethod()));
    const st = { kind: d.kind || 'fixed', method: defFxMethod, auto: d.autoApply !== false, original: editing ? { ...f } : null };

    const html = `
      <div class="seg full" id="fx-kind" style="grid-template-columns:1fr 1fr">
        <button type="button" data-v="fixed" class="${st.kind === 'fixed' ? 'on' : ''}">고정비</button>
        <button type="button" data-v="subscription" class="${st.kind === 'subscription' ? 'on' : ''}">구독</button>
      </div>
      <div class="amt-wrap">
        <input id="fx-amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${d.amount ? fmt(d.amount) : ''}">
        <span class="won">원</span>
      </div>
      <div class="amt-line"></div>
      <div class="field">
        <label>이름</label>
        <input id="fx-name" type="text" placeholder="예: 월세" value="${esc(d.name || '')}" autocomplete="off">
      </div>
      <div class="row2">
        <div class="field">
          <label>매달 결제일</label>
          <select id="fx-day">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}"${Number(d.day) === i + 1 ? ' selected' : ''}>${i + 1}일</option>`).join('')}</select>
        </div>
        <div class="field">
          <label>카테고리</label>
          <input id="fx-cat" type="text" placeholder="${st.kind === 'subscription' ? '구독' : '고정비'}" value="${esc(d.category || '')}" autocomplete="off">
        </div>
      </div>
      <div class="field">
        <label>결제수단</label>
        <div class="chips wrap method-chips" id="fx-method"></div>
      </div>
      <div class="field">
        <label>메모</label>
        <input id="fx-memo" type="text" value="${esc(d.memo || '')}" autocomplete="off">
      </div>
      <div class="kv" style="margin-top:10px;padding:12px 4px">
        <span class="k" style="font-size:13.5px;color:#26303f;font-weight:500">매달 자동 반영</span>
        <button type="button" class="switch${st.auto ? ' on' : ''}" id="fx-auto" aria-label="매달 자동 반영"></button>
      </div>
      <button class="btn-primary" id="fx-save" type="button">저장</button>
      ${editing ? `<button class="btn-ghost" id="fx-del" type="button">삭제</button>` : ''}
    `;

    openSheet({
      title: editing ? (st.kind === 'subscription' ? '구독 수정' : '고정비 수정') : (S.tab === 'fixed' ? '고정비 추가' : '고정비 추가'),
      body: html,
      onOpen: () => {
        const q = (x) => document.getElementById(x);
        const amtEl = q('fx-amount');
        amtEl.addEventListener('input', () => {
          const digits = amtEl.value.replace(/[^\d]/g, '').slice(0, 12);
          amtEl.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
        });
        q('fx-kind').addEventListener('click', (e) => {
          const b = e.target.closest('button[data-v]');
          if (!b) return;
          st.kind = b.dataset.v;
          document.querySelectorAll('#fx-kind button').forEach((x) => x.classList.toggle('on', x === b));
        });
        bindMethodPicker(q('fx-method'), st);
        q('fx-auto').onclick = () => { st.auto = !st.auto; q('fx-auto').classList.toggle('on', st.auto); };

        q('fx-save').onclick = async () => {
          const amount = Number(String(amtEl.value).replace(/[^\d]/g, ''));
          const name = (q('fx-name').value || '').trim();
          if (!amount) { showToast('금액을 입력해 주세요'); amtEl.focus(); return; }
          if (!name) { showToast('이름을 입력해 주세요'); q('fx-name').focus(); return; }
          const item = {
            ...(editing ? st.original : {}),
            id: editing ? st.original.id : genId('fx'),
            kind: st.kind,
            name,
            amount,
            day: Number(q('fx-day').value) || 1,
            category: (q('fx-cat').value || '').trim() || (st.kind === 'subscription' ? '구독' : '고정비'),
            method: st.method,
            memo: (q('fx-memo').value || '').trim(),
            autoApply: st.auto,
            startMonth: editing ? (st.original.startMonth || null) : ymd(today().y, today().m, today().d).slice(0, 7),
            createdAt: editing ? st.original.createdAt : new Date().toISOString(),
          };
          const items = [...S.fixed];
          if (editing) {
            const i = items.findIndex((x) => x.id === item.id);
            if (i >= 0) items[i] = item; else items.push(item);
          } else items.push(item);
          try {
            await saveFixedList(items);
            closeSheet(); render();
            showToast(editing ? '수정했어요' : '저장했어요');
          } catch (e) { showToast('저장하지 못했어요'); }
        };

        if (editing) {
          q('fx-del').onclick = async () => {
            const orig = st.original;
            const items = S.fixed.filter((x) => x.id !== orig.id);
            try {
              await saveFixedList(items);
              closeSheet(); render();
              showToast('삭제했어요', '되돌리기', async () => {
                try { await saveFixedList([...S.fixed, orig]); render(); showToast('복구했어요'); } catch (e) {}
              }, 8000);
            } catch (e) { showToast('삭제하지 못했어요'); }
          };
        }
      },
    });
  }

  /* ------------------------------------------------------------------ *
   * settings sheet
   * ------------------------------------------------------------------ */
  function openSettingsSheet(opts) {
    opts = opts || {};
    onboardOpen = !!opts.onboard;
    const status = S.remote
      ? `<span class="status-dot"></span>연결됨 · ${S.tx.length}건`
      : `<span class="status-dot off"></span>이 기기에만 저장`;
    const body = `
      <div class="field">
        <label>API 주소</label>
        <input id="set-api" type="url" value="${esc(S.api)}" placeholder="https://..." autocomplete="off" autocapitalize="off" spellcheck="false">
      </div>
      <div class="field">
        <label>토큰</label>
        <input id="set-token" type="password" value="" placeholder="${S.token ? '토큰 저장됨 · 바꾸려면 새로 입력' : '발급받은 토큰'}" autocomplete="off" autocapitalize="off" spellcheck="false">
      </div>
      <div class="kv" style="margin-top:12px"><span class="k">상태</span><span class="v ${S.remote ? 'ok' : ''}">${status}</span></div>
      <button class="btn-primary" data-act="settings-connect" type="button">연결하기</button>
      ${S.remote ? `<button class="btn-ghost" data-act="settings-disconnect" type="button">연결 해제</button>` : ''}
      ${onboardOpen ? '' : methodManageHtml()}
      ${onboardOpen ? '' : `
      <div class="sec-head" style="padding:22px 2px 8px"><span class="sec-title">데이터</span></div>
      <div class="inline-actions" style="margin-top:0">
        <button data-act="import-csv" type="button">${ic('upload', 16)} CSV 불러오기</button>
        <button data-act="export-json" type="button">${ic('download', 16)} JSON 내보내기</button>
      </div>
      <div class="inline-actions" style="margin-top:8px">
        <button data-act="import-json" type="button">JSON 가져오기</button>
        <button data-act="wipe-data" class="danger" type="button">전체 삭제</button>
      </div>`}
      ${onboardOpen ? `<button class="btn-soft" data-act="onboard-skip" type="button">이 기기에만 쓰기</button>` : ''}
    `;
    openSheet({
      title: onboardOpen ? 'FIN LOG 연결' : '설정', body,
      onOpen: () => { if (!onboardOpen) bindMethodManage(); },
    });
  }

  function methodManageHtml() {
    const rows = S.methods.map((m) => `
      <div class="mng-row">
        <span class="mng-name">${esc(m)}</span>
        <button type="button" class="mng-del" data-m-del="${esc(m)}" aria-label="${esc(m)} 삭제">${ic('x', 13)}</button>
      </div>`).join('');
    return `<div id="method-manage">
      <div class="sec-head" style="padding:22px 2px 8px"><span class="sec-title">결제수단 관리</span><span class="sec-meta">${S.methods.length}개</span></div>
      <div class="mng-list">${rows || `<div class="empty" style="padding:16px">등록된 결제수단이 없어요</div>`}</div>
      <div class="method-add-row">
        <input type="text" class="method-add-input" id="set-method-input" placeholder="새 결제수단 (예: 신한카드)" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button type="button" class="method-add-ok" id="set-method-add">추가</button>
      </div>
      <button class="btn-soft" id="set-method-restore" type="button" style="margin-top:10px">기본값 복원</button>
    </div>`;
  }
  function bindMethodManage() {
    const box = document.getElementById('method-manage');
    if (!box) return;
    const redraw = () => {
      box.outerHTML = methodManageHtml();
      bindMethodManage();
      render();
    };
    const inp = document.getElementById('set-method-input');
    const commit = () => {
      const r = addMethod(inp.value);
      if (!r.ok) { showToast('결제수단 이름을 입력해 주세요'); inp.focus(); return; }
      redraw();
      showToast(r.existed ? '이미 있는 결제수단이에요' : `'${r.name}' 추가했어요`);
    };
    box.addEventListener('click', (e) => {
      const del = e.target.closest('[data-m-del]');
      if (del) {
        removeMethod(del.dataset.mDel);
        redraw();
        showToast('결제수단을 뺐어요');
        return;
      }
      if (e.target.closest('#set-method-add')) commit();
      else if (e.target.closest('#set-method-restore')) {
        const added = restoreDefaultMethods();
        redraw();
        showToast(added.length ? '기본 결제수단을 되살렸어요' : '이미 기본값이에요');
      }
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  }

  async function connectSettings() {
    const apiEl = document.getElementById('set-api');
    const tokEl = document.getElementById('set-token');
    const url = (apiEl.value || '').trim().replace(/\/+$/, '');
    const tokIn = (tokEl.value || '').trim();
    if (!url) { showToast('API 주소를 입력해 주세요'); return; }
    S.api = url;
    if (tokIn) S.token = tokIn;
    saveSettings();
    if (S.token) {
      S.remote = true;
      S.syncing = true;
      try {
        await syncRemote();
        S.syncing = false;
        if (!DEMO) ls.set('init', true);
        onboardOpen = false;
        closeSheet();
        render();
        showToast('연결됐어요');
      } catch (e) {
        S.syncing = false;
        showToast('연결 실패 — 주소와 토큰을 확인해 주세요');
      }
    } else {
      S.remote = false;
      if (!DEMO) ls.set('init', true);
      onboardOpen = false;
      closeSheet();
      render();
    }
  }

  /* ------------------------------------------------------------------ *
   * CSV import / JSON back up
   * ------------------------------------------------------------------ */
  function decodeBytes(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('euc-kr').decode(buf); }
      catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }
  function parseCsvText(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
    const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
    const rows = [];
    let row = [], cur = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === delim) { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
      else if (ch === '\r') { /* skip */ }
      else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }
  const normCell = (s) => String(s == null ? '' : s).replace(/\s+/g, '').replace(/[()\[\]]/g, '').toLowerCase();
  const CSV_COLS = {
    date: ['거래일시', '이용일시', '거래일자', '이용일자', '승인일시', '승인일자', '사용일자', '거래일', '이용일', '사용일', '날짜', '일시', '일자'],
    merchant: ['가맹점명', '이용가맹점', '가맹점', '적요', '사용처', '거래처', '상호명', '상호'],
    memo: ['기재내용', '내용', '메모', '비고', '적요내용'],
    out: ['출금액', '출금금액', '출금', '지출액', '지출금액', '사용금액', '이용금액', '승인금액', '결제금액'],
    in: ['입금액', '입금금액', '입금'],
    amount: ['금액', '거래금액', '승인금액', '이용금액'],
    dir: ['구분', '유형', '거래구분', '입출금구분', '입출금', '결제구분', '승인구분', '거래유형'],
    method: ['카드명', '카드종류', '결제수단', '이용카드', '카드'],
    inst: ['할부개월', '할부기간', '할부', '결제방법'],
    category: ['카테고리', '분류', '업종'],
  };
  function mapCsvHeader(row) {
    const h = row.map(normCell);
    const idx = {};
    for (const key of Object.keys(CSV_COLS)) {
      const names = CSV_COLS[key].map(normCell);
      let ix = -1;
      for (const n of names) { ix = h.findIndex((c) => c === n); if (ix >= 0) break; }
      if (ix < 0) { for (const n of names) { ix = h.findIndex((c) => c && c.includes(n)); if (ix >= 0) break; } }
      idx[key] = ix;
    }
    return idx;
  }
  function parseMoney(v) {
    let s = String(v == null ? '' : v).trim();
    if (!s) return 0;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (s.includes('-')) neg = true;
    const n = Number(s.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(n)) return 0;
    return neg ? -n : n;
  }
  function parseCsvDate(raw) {
    const s = String(raw || '').trim();
    let m = s.match(/(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?)?/);
    let y, mo, d, h = null, mi = null;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; } }
    else {
      m = s.match(/^(\d{4})(\d{2})(\d{2})(?:\s*(\d{1,2}):?(\d{2}))?$/);
      if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; } }
      else {
        m = s.match(/^(\d{2})[.\-\/](\d{1,2})[.\-\/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
        if (!m) return null;
        y = 2000 + +m[1]; mo = +m[2]; d = +m[3]; if (m[4] !== undefined) { h = +m[4]; mi = +m[5]; }
      }
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { date: ymd(y, mo, d), time: (h != null && h < 24 && mi < 60) ? `${pad(h)}:${pad(mi)}` : null };
  }
  function parseCsvRows(rows) {
    let headerIdx = -1, H = null;
    for (let i = 0; i < Math.min(rows.length, 12); i++) {
      const m = mapCsvHeader(rows[i]);
      if (m.date >= 0 && (m.out >= 0 || m.in >= 0 || m.amount >= 0)) { headerIdx = i; H = m; break; }
    }
    if (headerIdx < 0) return null;
    const header = rows[headerIdx].map(normCell);
    const hasWooriWords = header.some((h) => h.includes('적요') || h.includes('기재내용') || h.includes('출금액') || h.includes('입금액'));
    const hasCardWords = header.some((h) => h.includes('가맹점') || h.includes('이용') || h.includes('승인'));
    const kind = hasCardWords && !hasWooriWords ? 'hyundai' : 'woori';

    const out = [];
    for (const r of rows.slice(headerIdx + 1)) {
      const get = (k) => (H[k] >= 0 ? String(r[H[k]] == null ? '' : r[H[k]]).trim() : '');
      const dt = parseCsvDate(get('date'));
      if (!dt) continue;
      const outAmt = parseMoney(get('out'));
      const inAmt = parseMoney(get('in'));
      const amtSig = parseMoney(get('amount'));
      let type = 'expense', amount = 0, isCancel = false;
      if (H.out >= 0 || H.in >= 0) {
        if (outAmt > 0) { amount = outAmt; type = 'expense'; }
        else if (inAmt > 0) { amount = inAmt; type = 'income'; }
        else continue;
      } else if (H.amount >= 0) {
        if (!amtSig) continue;
        if (amtSig < 0) { amount = -amtSig; type = 'expense'; }
        else { amount = amtSig; type = /입금|수입|매출|급여/.test(get('dir')) ? 'income' : 'expense'; }
      } else continue;
      const dirStr = get('dir');
      if (/취소/.test(dirStr)) isCancel = true;
      const merchantRaw = get('merchant') || get('memo') || (type === 'income' ? '입금' : '지출');
      const memoRaw = get('memo') && get('memo') !== merchantRaw ? get('memo') : '';
      const joined = merchantRaw + ' ' + memoRaw;
      let isCardBill = false;
      if (type === 'expense' && CARD_BILL_RE.test(joined)) { type = 'transfer'; isCardBill = true; }
      let install = 0;
      const im = get('inst').match(/(\d{1,2})\s*개월/);
      if (im) install = Number(im[1]);
      let method = '체크/계좌';
      if (kind === 'hyundai') {
        method = '현대카드';
        const mv = get('method');
        if (/현금/.test(mv)) method = '현금';
        else if (/체크|계좌|은행/.test(mv)) method = '체크/계좌';
      } else {
        const mv = get('method');
        if (/현금/.test(mv)) method = '현금';
        else if (/현대카드|신한카드|삼성카드|롯데카드|국민카드|하나카드|BC카드|카드/.test(mv)) method = '현대카드';
      }
      out.push({
        type, amount, isCancel, isCardBill, currency: 'KRW',
        merchant: merchantRaw.slice(0, 120),
        category: get('category') || (isCardBill ? '카드대금' : (isCancel ? '취소·환불' : null)),
        memo: memoRaw.slice(0, 300),
        date: dt.date, time: dt.time, method, tags: [], installmentMonths: install, source: 'import',
      });
    }
    return out;
  }

  async function handleCsvFile(file) {
    try {
      const buf = await file.arrayBuffer();
      const text = decodeBytes(buf);
      const rows = parseCsvText(text);
      const parsed = parseCsvRows(rows);
      if (!parsed) { showToast('CSV 컬럼을 찾지 못했어요'); return; }
      const sigs = new Set(S.tx.map(sigOf));
      const fresh = [];
      let skipped = 0;
      for (const it of parsed) {
        if (!it.amount || !it.date) continue;
        if (sigs.has(sigOf(it))) { skipped++; continue; }
        sigs.add(sigOf(it));
        fresh.push(it);
      }
      if (!fresh.length) { showToast('새로 불러올 내역이 없어요'); return; }
      const baseT = Date.now();
      fresh.forEach((it, i) => {
        it.id = `imp_${baseT.toString(36)}_${i}`;
        it.dedupeKey = hashStr('import|' + sigOf(it));
        it.createdAt = new Date().toISOString();
        it.updatedAt = it.createdAt;
      });

      const preview = fresh.slice(0, 6).map((t) => `
        <div class="drow" style="cursor:default">
          <div class="rbody"><div class="rname">${esc(t.merchant)}</div><div class="rsub">${esc(t.date)}${t.time ? ' ' + t.time : ''} · ${esc(t.method)}${t.installmentMonths > 1 ? ' · 할부 ' + t.installmentMonths + '개월' : ''}</div></div>
          ${entryAmt(t)}
        </div>`).join('');
      const body = `
        <div class="dlist">${preview}</div>
        ${fresh.length > 6 ? `<div class="empty" style="padding:12px 0 0">외 ${fresh.length - 6}건</div>` : ''}
        <button class="btn-primary" id="csv-confirm" type="button">${fresh.length}건 불러오기</button>
        <button class="btn-soft" data-act="close-sheet" type="button">취소</button>
      `;
      openSheet({
        title: 'CSV 가져오기',
        sub: `${fresh.length}건 새로 불러와요${skipped ? ` · 중복 ${skipped}건 건너뜀` : ''}`,
        body,
        onOpen: () => {
          document.getElementById('csv-confirm').onclick = async () => {
            try {
              const r = await bulkAddRecords(fresh);
              closeSheet();
              render();
              const ids = (r && r.ids) ? r.ids : fresh.map((x) => ({ id: x.id, date: x.date }));
              const added = r && typeof r.added === 'number' ? r.added : fresh.length;
              showToast(`${added}건 불러왔어요`, '되돌리기', async () => {
                try { await bulkDeleteRecords(ids); render(); showToast('불러오기를 되돌렸어요'); } catch (e) { showToast('되돌리지 못했어요'); }
              }, 10000);
            } catch (e) { showToast('불러오지 못했어요'); }
          };
        },
      });
    } catch (e) {
      showToast('CSV를 읽지 못했어요');
    }
  }

  function exportJson() {
    const t = today();
    const payload = { app: 'FIN LOG', version: 1, exportedAt: new Date().toISOString(), transactions: S.tx, fixed: S.fixed, methods: S.methods };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fin-log-backup-${ymd(t.y, t.m, t.d)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast('JSON 내보내기 완료');
  }

  async function handleJsonFile(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const txIn = Array.isArray(data) ? data : (Array.isArray(data.transactions) ? data.transactions : []);
      const fixedIn = Array.isArray(data) ? [] : (Array.isArray(data.fixed) ? data.fixed : []);
      const sigs = new Set(S.tx.map(sigOf));
      const idSet = new Set(S.tx.map((t) => t.id));
      const fresh = [];
      for (const raw of txIn) {
        if (!raw || !raw.date || !Number(raw.amount)) continue;
        const it = { type: 'expense', currency: 'KRW', method: '현금', tags: [], installmentMonths: 0, ...raw };
        if (idSet.has(it.id) || sigs.has(sigOf(it))) continue;
        sigs.add(sigOf(it));
        if (!it.id) it.id = genId('tx');
        idSet.add(it.id);
        if (!it.dedupeKey) it.dedupeKey = hashStr('import|' + sigOf(it));
        fresh.push(it);
      }
      const newFixed = fixedIn.filter((f) => f && f.id && !S.fixed.some((x) => x.id === f.id));
      const methodsIn = (!Array.isArray(data) && Array.isArray(data.methods)) ? data.methods : [];
      const freshMethods = methodsIn.map(cleanMethod).filter((m) => m && !S.methods.includes(m));
      if (!fresh.length && !newFixed.length && !freshMethods.length) { showToast('새로 가져올 내역이 없어요'); return; }
      const prevFixed = [...S.fixed];
      const prevMethods = S.methods.slice();
      const body = `
        <div class="kv"><span class="k">내역</span><span class="v">${fresh.length}건</span></div>
        <div class="kv"><span class="k">고정비</span><span class="v">${newFixed.length}개</span></div>
        ${freshMethods.length ? `<div class="kv"><span class="k">결제수단</span><span class="v">${freshMethods.length}개</span></div>` : ''}
        <button class="btn-primary" id="json-confirm" type="button">가져오기</button>
        <button class="btn-soft" data-act="close-sheet" type="button">취소</button>
      `;
      openSheet({
        title: 'JSON 가져오기',
        body,
        onOpen: () => {
          document.getElementById('json-confirm').onclick = async () => {
            try {
              let r = { added: 0, ids: [] };
              if (fresh.length) r = await bulkAddRecords(fresh);
              if (newFixed.length) await saveFixedList([...S.fixed, ...newFixed]);
              for (const m of freshMethods) addMethod(m);
              closeSheet();
              render();
              const ids = (r && r.ids) ? r.ids : fresh.map((x) => ({ id: x.id, date: x.date }));
              const added = r && typeof r.added === 'number' ? r.added : fresh.length;
              showToast(`가져왔어요 · 내역 ${added}건`, '되돌리기', async () => {
                try {
                  if (ids.length) await bulkDeleteRecords(ids);
                  if (newFixed.length) await saveFixedList(prevFixed);
                  if (freshMethods.length) { S.methods = prevMethods; saveMethods(); }
                  render(); showToast('가져오기를 되돌렸어요');
                } catch (e) { showToast('되돌리지 못했어요'); }
              }, 10000);
            } catch (e) { showToast('가져오지 못했어요'); }
          };
        },
      });
    } catch (e) {
      showToast('JSON을 읽지 못했어요');
    }
  }

  async function wipeAll() {
    const btn = document.querySelector('[data-act="wipe-data"]');
    if (!btn) return;
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = '한 번 더 누르면 삭제';
      setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = '0'; btn.textContent = '전체 삭제'; } }, 4000);
      return;
    }
    try {
      const items = S.tx.map((t) => ({ id: t.id, date: t.date }));
      if (items.length) await bulkDeleteRecords(items);
      if (S.fixed.length) await saveFixedList([]);
      if (!S.remote) { S.tx = []; S.fixed = []; persistLocal(); }
      closeSheet(); render();
      showToast('모두 지웠어요');
    } catch (e) { showToast('지우지 못했어요'); }
  }

  /* ------------------------------------------------------------------ *
   * actions
   * ------------------------------------------------------------------ */
  function findTx(id) { return S.tx.find((t) => t.id === id); }

  const ACTIONS = {
    'close-sheet': () => closeSheet(),
    'cal-prev': () => { const p = relMonth(S.cal.y, S.cal.m, -1); S.cal = p; renderCalendar(); },
    'cal-next': () => { const p = relMonth(S.cal.y, S.cal.m, 1); S.cal = p; renderCalendar(); },
    'open-add': () => { if (S.tab === 'fixed') openFixedSheet(null); else openTxSheet(null); },
    'cell': (el) => openDateSheet(el.dataset.date),
    'day-add': (el) => openTxSheet(null, { date: el.dataset.date, fromDate: el.dataset.date }),
    'edit-entry': (el) => {
      const id = el.dataset.id;
      if (id && id.startsWith('fx:')) {
        const fixedId = id.split(':')[1];
        if (fixedId && S.fixed.some((f) => f.id === fixedId)) openFixedSheet(fixedId);
        return;
      }
      const tx = findTx(id);
      if (tx) openTxSheet(tx, { fromDate: el.dataset.date });
    },
    'open-settings': () => openSettingsSheet(),
    'hist-clear': () => { S.hist.q = ''; renderHistory(); },
    'f-type': (el) => { S.hist.type = S.hist.type === el.dataset.v ? 'all' : el.dataset.v; renderHistory(); },
    'f-method': (el) => { S.hist.method = S.hist.method === el.dataset.v ? 'all' : el.dataset.v; renderHistory(); },
    'f-cat': (el) => { S.hist.cat = S.hist.cat === el.dataset.v ? 'all' : el.dataset.v; renderHistory(); },
    'f-tag': (el) => { S.hist.tag = S.hist.tag === el.dataset.v ? 'all' : el.dataset.v; renderHistory(); },
    'stat-mode': (el) => { S.stats.mode = el.dataset.mode; renderStats(); },
    'stat-prev': () => {
      if (S.stats.mode === 'month') { const p = relMonth(S.stats.y, S.stats.m, -1); S.stats.y = p.y; S.stats.m = p.m; }
      else S.stats.y -= 1;
      renderStats();
    },
    'stat-next': () => {
      if (S.stats.mode === 'month') { const p = relMonth(S.stats.y, S.stats.m, 1); S.stats.y = p.y; S.stats.m = p.m; }
      else S.stats.y += 1;
      renderStats();
    },
    'stat-goto-month': (el) => { S.stats.mode = 'month'; S.stats.m = Number(el.dataset.m); renderStats(); },
    'edit-fixed': (el) => openFixedSheet(el.dataset.id),
    'toggle-fixed': async (el) => {
      const id = el.dataset.id;
      const items = S.fixed.map((f) => f.id === id ? { ...f, autoApply: f.autoApply === false } : f);
      try { await saveFixedList(items); render(); } catch (e) { showToast('바꾸지 못했어요'); }
    },
    'settings-connect': () => connectSettings(),
    'settings-disconnect': () => {
      S.token = '';
      S.remote = false;
      saveSettings();
      persistLocal();
      closeSheet(); render();
      showToast('연결을 해제했어요');
    },
    'onboard-skip': () => {
      if (!DEMO) ls.set('init', true);
      onboardOpen = false;
      closeSheet();
    },
    'import-csv': () => { const f = document.getElementById('file-csv'); f.value = ''; f.click(); },
    'export-json': () => exportJson(),
    'import-json': () => { const f = document.getElementById('file-json'); f.value = ''; f.click(); },
    'wipe-data': () => wipeAll(),
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) {
      const sg = document.getElementById('tx-sugg');
      if (sg && sg.classList.contains('on')) sg.classList.remove('on');
      return;
    }
    const fn = ACTIONS[el.dataset.act];
    if (!fn) return;
    e.preventDefault();
    fn(el, e);
  });

  document.getElementById('tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) setTab(b.dataset.tab);
  });
  backdrop.addEventListener('click', () => closeSheet());

  view.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'hist-q') {
      S.hist.q = e.target.value;
      const listEl = document.getElementById('hist-list');
      if (listEl) listEl.innerHTML = historyListHtml();
      const clr = document.querySelector('.search .clr');
      if (clr) clr.style.visibility = S.hist.q ? 'visible' : 'hidden';
    }
  });

  document.getElementById('file-csv').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleCsvFile(f);
  });
  document.getElementById('file-json').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleJsonFile(f);
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetOpen) closeSheet(); });

  /* ------------------------------------------------------------------ *
   * demo seed (UI verification only — never mixed with real data)
   * ------------------------------------------------------------------ */
  const dtx = (id, date, time, type, method, merchant, amount, category, extra) => ({
    id: 'demo_' + id, type, amount, currency: 'KRW', merchant, category: category || null, memo: '',
    date, time: time || null, method, tags: [], installmentMonths: 0, isCancel: false, isCardBill: false,
    source: 'demo', createdAt: '2026-12-01T00:00:00.000Z', ...(extra || {}),
  });
  const DEMO_FIXED = [
    { id: 'fx_d1', kind: 'fixed', name: '월세', amount: 500000, day: 5, category: '주거·고정비', method: '체크/계좌', memo: '', autoApply: true, startMonth: '2026-11' },
    { id: 'fx_d2', kind: 'fixed', name: '청약', amount: 100000, day: 25, category: '주거·고정비', method: '체크/계좌', memo: '', autoApply: true, startMonth: '2026-11' },
    { id: 'fx_d3', kind: 'subscription', name: '넷플릭스', amount: 17000, day: 12, category: '구독', method: '현대카드', memo: '', autoApply: true, startMonth: '2026-11' },
    { id: 'fx_d4', kind: 'subscription', name: '유튜브 프리미엄', amount: 14900, day: 18, category: '구독', method: '현대카드', memo: '', autoApply: true, startMonth: '2026-11' },
  ];
  const DEMO_TX = [
    dtx('01', '2026-12-01', '08:42', 'expense', '현대카드', '스타벅스', 6500, '카페·간식'),
    dtx('02', '2026-12-02', '19:20', 'expense', '현대카드', '이마트', 38400, '생활'),
    dtx('03', '2026-12-03', '22:15', 'expense', '현대카드', '쿠팡', 52900, '쇼핑'),
    dtx('04', '2026-12-04', '12:10', 'expense', '체크/계좌', 'GS25', 4200, '생활'),
    dtx('05', '2026-12-06', '18:30', 'expense', '현대카드', 'CGV', 12000, '문화·여가'),
    dtx('06', '2026-12-07', '21:05', 'expense', '현대카드', '무신사', 89000, '쇼핑'),
    dtx('07', '2026-12-08', '13:24', 'expense', '현대카드', '교보문고', 16800, '문화·여가'),
    dtx('08', '2026-12-09', '20:40', 'expense', '현대카드', '배달의민족', 36200, '식비'),
    dtx('09', '2026-12-10', '16:00', 'expense', '현금', '홍대 굿즈샵', 45000, '덕질', { tags: ['덕질'] }),
    dtx('10', '2026-12-11', '10:30', 'income', '현금', '중고판매', 50000, '부수입', { tags: ['중고'] }),
    dtx('11', '2026-12-11', '15:12', 'expense', '현대카드', '올리브영', 27500, '생활'),
    dtx('12', '2026-12-12', '09:02', 'expense', '현대카드', '메가커피', 11500, '카페·간식'),
    dtx('13', '2026-12-13', '22:31', 'expense', '현대카드', 'CU', 6100, '생활'),
    dtx('14', '2026-12-14', '18:44', 'expense', '현대카드', '유니클로', 28000, '쇼핑'),
    dtx('15', '2026-12-15', '12:00', 'expense', '현대카드', '메가커피', 14800, '카페·간식'),
    dtx('16', '2026-12-16', '08:55', 'expense', '현대카드', '스타벅스', 24500, '카페·간식'),
    dtx('17', '2026-12-17', '19:30', 'expense', '현대카드', '이자카야', 70000, '식비'),
    dtx('18', '2026-12-17', '23:10', 'expense', '현금', '택시', 21600, '교통'),
    dtx('19', '2026-12-18', '11:20', 'expense', '현대카드', '쿠팡', 64000, '쇼핑'),
    dtx('20', '2026-12-19', '14:05', 'expense', '현대카드', '닌텐도코리아', 360000, '덕질', { installmentMonths: 3, tags: ['덕질'] }),
    dtx('21', '2026-12-19', '09:12', 'expense', '현대카드', '스타벅스', 6500, '카페·간식'),
    dtx('22', '2026-12-19', '17:40', 'expense', '체크/계좌', '세탁', 13000, '생활'),
    dtx('24', '2026-12-22', '10:00', 'expense', '현대카드', '산동항공', 230000, '여행', { tags: ['칭다오'] }),
    dtx('25', '2026-12-23', '12:30', 'expense', '현금', '축의금', 100000, '경조사', { tags: ['경조사'] }),
    dtx('26', '2026-12-24', '19:02', 'expense', '현대카드', '배달의민족', 21500, '식비'),
    dtx('27', '2026-12-25', '10:00', 'income', '체크/계좌', '(주)레진엔터', 2500000, '급여'),
    dtx('28', '2026-12-26', '09:00', 'transfer', '체크/계좌', '현대카드 결제', 850000, '카드대금', { isCardBill: true }),
    dtx('29', '2026-12-27', '08:40', 'expense', '현대카드', '스타벅스', 6500, '카페·간식'),
    dtx('30', '2026-12-28', '14:20', 'expense', '현대카드', '스타벅스', 12500, '취소·환불', { isCancel: true }),
    dtx('31', '2026-12-29', '16:10', 'expense', '현대카드', '다이소', 18000, '생활'),
    dtx('32', '2026-12-30', '09:12', 'expense', '현대카드', '스타벅스', 5600, '카페·간식', { cardName: '대한항공060' }),
    dtx('33', '2026-12-30', '12:34', 'expense', '체크/계좌', '김밥천국', 8500, '식비'),
    dtx('34', '2026-11-27', '13:00', 'expense', '현대카드', '이마트', 42000, '생활'),
    dtx('35', '2026-11-25', '10:00', 'income', '체크/계좌', '(주)레진엔터', 2500000, '급여'),
  ];

  /* ------------------------------------------------------------------ *
   * service worker + init
   * ------------------------------------------------------------------ */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  async function init() {
    const t = today();
    S.cal = { y: t.y, m: t.m };
    S.stats = { mode: 'month', y: t.y, m: t.m };
    S.methods = loadMethods();

    if (DEMO) {
      S.tx = DEMO_TX;
      S.fixed = DEMO_FIXED;
      S.remote = false;
      S.cal = { y: 2026, m: 12 };
      S.stats = { mode: 'month', y: 2026, m: 12 };
      // last method from demo
      S.lastMethod = '현대카드';
    } else {
      const saved = ls.get('settings', null) || {};
      S.api = saved.api || DEFAULT_API;
      S.token = saved.token || '';
      const qApi = qs.get('api');
      const qTok = qs.get('token');
      if (qApi) S.api = qApi;
      if (qTok) S.token = qTok;
      if (qApi || qTok) {
        saveSettings();
        try { history.replaceState(null, '', location.pathname); } catch (e) {}
      }
      S.remote = !!S.token;
      if (S.remote) {
        const cache = ls.get('cache', null);
        if (cache) { S.tx = Array.isArray(cache.tx) ? cache.tx : []; S.fixed = Array.isArray(cache.fixed) ? cache.fixed : []; }
        render();
        syncRemote().then(() => render()).catch(() => {});
      } else {
        S.tx = ls.get('tx', []) || [];
        S.fixed = ls.get('fixed', []) || [];
      }
    }
    render();
    if (!DEMO && !ls.get('init', false)) {
      openSettingsSheet({ onboard: true });
    }
    registerSW();
  }

  init();
})();

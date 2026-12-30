// MONEY LOG — Cloudflare Worker
// SMS webhook (현대카드 · 우리은행) + KV ledger API
// Bindings: KV (KV namespace money-log-kv)  |  Secret: WEBHOOK_TOKEN
// KV keys:  m:YYYY-MM  -> JSON array of transactions
//           fixed:v1   -> JSON array of fixed / subscription items

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Authorization, Content-Type, X-Webhook-Key',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'access-control-max-age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

// ---------------------------------------------------------------------------
// hash / date helpers
// ---------------------------------------------------------------------------

// Deterministic 64-bit-ish hash (two FNV-1a 32-bit passes) → 16 hex chars.
export function hashKey(str) {
  const s = String(str);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 = (h2 << 13) | (h2 >>> 19);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

const pad2 = (n) => String(n).padStart(2, '0');

// KST (UTC+9) calendar parts of a Date / timestamp
function kstParts(input) {
  const t = input instanceof Date ? input.getTime() : (typeof input === 'number' ? input : Date.parse(input));
  const tt = Number.isFinite(t) ? t : Date.now();
  const d = new Date(tt + 9 * 3600 * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}

function resolveYear(ref, month) {
  // SMS uses MM/DD without a year. Pick the year whose month is nearest to the reference time.
  const diff = month - ref.m;
  if (diff > 6) return ref.y - 1;
  if (diff < -6) return ref.y + 1;
  return ref.y;
}

function dateStr(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function isRealDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function num(s) {
  return Number(String(s).replace(/,/g, ''));
}

// ---------------------------------------------------------------------------
// SMS parser
// ---------------------------------------------------------------------------

const IGNORE_RE = /인증\s*번호|인증번호|비밀번호|보안\s*카드|보안카드|변경\s*되었습니다|변경되었습니다|신청\s*하셨|신청이\s*완료|신청\s*완료|해지\s*되었|해지\s*신청|해지\s*완료|이용\s*안내|이벤트|당첨|수신\s*거부|광고|로그인|OTP|원격|결제일\s*안내|명세서|청구\s*안내|한도\s*(상향|하향|변경)|주소\s*변경|연락처\s*변경/;

const CARD_BILL_RE = /현대카드|신한카드|삼성카드|롯데카드|국민카드|KB카드|하나카드|비씨카드|BC카드|우리카드|카드\s*대금|카드\s*결제\s*대금|카드\s*청구|카드\s*값|카드값/;

function stripWebPrefix(raw) {
  let t = String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  // [Web발신] may sit on its own line or inline before the sender tag
  t = t.replace(/^\[?\s*(?:web|WEB|Web)\s*발신\s*\]?\s*/, '').trim();
  return t;
}

function parseHyundai(body, text, ref, cardName = null) {
  // body: text starting at the approval/cancel kind token (승인/취소/...) after the Hyundai Card header
  if (IGNORE_RE.test(body)) {
    return { source: 'hyundai', ignored: true, reason: 'notice' };
  }

  const typeMatch = body.match(/^(해외승인|해외취소|승인취소|부분취소|승인|취소)\s+/);
  if (!typeMatch) {
    // Not a structured approval/cancel message
    return { source: 'hyundai', ignored: true, reason: 'unrecognized' };
  }
  const kind = typeMatch[1];
  const rest = body.slice(typeMatch[0].length);

  // date / time: 12/30 22:01
  const dtMatch = rest.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (!dtMatch) return { source: 'hyundai', ignored: true, reason: 'no_datetime' };
  const mm = Number(dtMatch[1]);
  const dd = Number(dtMatch[2]);
  const hh = Number(dtMatch[3]);
  const mi = Number(dtMatch[4]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59) {
    return { source: 'hyundai', ignored: true, reason: 'bad_datetime' };
  }
  const yyyy = resolveYear(ref, mm);
  if (!isRealDate(yyyy, mm, dd)) return { source: 'hyundai', ignored: true, reason: 'bad_date' };
  const date = dateStr(yyyy, mm, dd);
  const time = `${pad2(hh)}:${pad2(mi)}`;

  // amount + currency (first money token in the message)
  const amtMatch = rest.match(/([\d][\d,]*(?:\.\d+)?)\s*(원|USD|JPY|EUR|CNY|GBP|AUD|HKD|TWD|THB|VND|SGD|CAD|CHF)/);
  if (!amtMatch) return { source: 'hyundai', ignored: true, reason: 'no_amount' };
  const rawAmount = num(amtMatch[1]);
  if (!(rawAmount > 0)) return { source: 'hyundai', ignored: true, reason: 'bad_amount' };
  const unit = amtMatch[2];
  let currency = unit === '원' ? 'KRW' : unit;
  let amount = rawAmount;
  let originalAmount = null;
  let originalCurrency = null;
  if (currency !== 'KRW') {
    originalAmount = rawAmount;
    originalCurrency = currency;
    const krwMatch = rest.match(/원화\s*([\d,]+)\s*원/) || body.match(/원화\s*([\d,]+)\s*원/);
    if (krwMatch) {
      amount = num(krwMatch[1]);
      currency = 'KRW';
    } else {
      amount = rawAmount; // kept in original currency; excluded from KRW totals
    }
  }

  // installment: 일시불 | N개월
  let installmentMonths = 0;
  const instMatch = rest.match(/(\d{1,2})\s*개월/);
  if (instMatch) installmentMonths = Number(instMatch[1]);

  // merchant: text after the datetime, before 누적 / 잔액
  let after = rest.slice(dtMatch.index + dtMatch[0].length).trim();
  const cutMatch = after.match(/\s*(누적\s*[\d,]+\s*원|잔액\s*[\d,]+\s*원|원화\s*[\d,]+\s*원|가맹점\s*번호|승인\s*번호)/);
  if (cutMatch && cutMatch.index > 0) after = after.slice(0, cutMatch.index).trim();
  else if (cutMatch && cutMatch.index === 0) after = '';
  const merchant = after.replace(/[。\s]+$/, '').trim() || '카드사용';

  const cancelKind = kind === '취소' || kind === '해외취소' || kind === '승인취소' || kind === '부분취소';
  const txType = 'expense';
  const cardPart = cardName ? `${cardName}|` : '';
  const dedupeBase = `hyundai|${cardPart}${kind}|${date} ${time}|${amount}${currency === 'KRW' ? '' : currency}|${merchant}`;
  return {
    source: 'hyundai',
    ignored: false,
    tx: {
      type: txType,
      isCancel: cancelKind,
      isCardBill: false,
      amount,
      currency,
      originalAmount,
      originalCurrency,
      merchant,
      category: cancelKind ? '취소·환불' : null,
      memo: '',
      date,
      time,
      method: '현대카드',
      cardName: cardName || null,
      installmentMonths,
      dedupeKey: hashKey(dedupeBase),
      dedupeBase,
      raw: text.slice(0, 600),
    },
  };
}

function parseWoori(body, text, ref) {
  // body: text after the [우리] / 우리은행 tag
  if (IGNORE_RE.test(body)) {
    return { source: 'woori', ignored: true, reason: 'notice' };
  }

  // in / out amount line: 출금 550,000원  |  입금 2,500,000원  |  출금550,000원
  const ioMatch = body.match(/(입금|출금)\s*([\d,]+)\s*원/);
  if (!ioMatch) return { source: 'woori', ignored: true, reason: 'unrecognized' };
  const direction = ioMatch[1];
  const amount = num(ioMatch[2]);
  if (!(amount > 0)) return { source: 'woori', ignored: true, reason: 'bad_amount' };

  // datetime: 12/30 22:01 (may be on the header line or absent on some alerts)
  let date = null;
  let time = null;
  const dt1 = body.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  const dt2 = body.match(/(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (dt2) {
    const y = Number(dt2[1]), mm = Number(dt2[2]), dd = Number(dt2[3]), hh = Number(dt2[4]), mi = Number(dt2[5]);
    if (isRealDate(y, mm, dd) && hh < 24 && mi < 60) {
      date = dateStr(y, mm, dd);
      time = `${pad2(hh)}:${pad2(mi)}`;
    }
  } else if (dt1) {
    const mm = Number(dt1[1]), dd = Number(dt1[2]), hh = Number(dt1[3]), mi = Number(dt1[4]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && hh < 24 && mi < 60) {
      const y = resolveYear(ref, mm);
      if (isRealDate(y, mm, dd)) {
        date = dateStr(y, mm, dd);
        time = `${pad2(hh)}:${pad2(mi)}`;
      }
    }
  }
  if (!date) {
    date = dateStr(ref.y, ref.m, ref.d);
    time = null;
  }

  // account (masked) e.g. 1002-***-123456
  const accMatch = body.match(/(\d{2,6}-\*{2,}-\d{2,6})/);
  const account = accMatch ? accMatch[1] : null;

  // balance: 잔액 1,234,567원  (not the transaction amount)
  const balMatch = body.match(/잔액\s*([\d,]+)\s*원/);

  // memo line: the first remaining line that is not header/account/amount/balance
  const lines = body.split('\n').map((s) => s.trim()).filter(Boolean);
  let memoLine = '';
  for (const line of lines) {
    if (/^(입금|출금)\s*[\d,]+\s*원$/.test(line)) continue;
    if (/^잔액\s*[\d,]+\s*원$/.test(line)) continue;
    if (/^\d{2,6}-\*{2,}-\d{2,6}$/.test(line)) continue;
    if (/^(\d{1,2}\/\d{1,2}|\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2})\s+\d{1,2}:\d{2}$/.test(line)) continue;
    if (/^\[?\s*우리(은행)?\s*\]?$/.test(line)) continue;
    if (/^(입금|출금)\s*[\d,]+\s*원\s+/.test(line)) { memoLine = line.replace(/^(입금|출금)\s*[\d,]+\s*원\s+/, '').trim(); break; }
    memoLine = line;
    break;
  }
  // Single-line form: "... 출금 550,000원 홍길동(월세) ..."
  if (!memoLine) {
    const tail = body.slice((ioMatch.index || 0) + ioMatch[0].length).replace(/잔액\s*[\d,]+\s*원/, '').trim();
    if (tail) memoLine = tail.split('\n')[0].trim();
  }

  const merchant = (memoLine || (direction === '입금' ? '입금' : '출금')).replace(/[。]+$/, '').trim();
  const isCardBill = CARD_BILL_RE.test(merchant) || CARD_BILL_RE.test(body);

  let txType;
  let category = null;
  let isCancel = false;
  if (direction === '입금') {
    txType = 'income';
  } else if (isCardBill) {
    txType = 'transfer';
    category = '카드대금';
  } else {
    txType = 'expense';
  }

  const dkeyPart = direction === '출금' && isCardBill ? '카드대금출금' : direction;
  const dedupeBase = `woori|${dkeyPart}|${date} ${time || ''}|${amount}|${merchant}`;
  return {
    source: 'woori',
    ignored: false,
    tx: {
      type: txType,
      isCancel,
      isCardBill,
      amount,
      currency: 'KRW',
      originalAmount: null,
      originalCurrency: null,
      merchant,
      category,
      memo: '',
      date,
      time,
      method: '체크/계좌',
      installmentMonths: 0,
      account,
      balance: balMatch ? num(balMatch[1]) : null,
      dedupeKey: hashKey(dedupeBase),
      dedupeBase,
      raw: text.slice(0, 600),
    },
  };
}

const HYUNDAI_KIND_ALT = '해외승인|해외취소|승인취소|부분취소|승인|취소';

// Hyundai Card approval/cancel SMS headers come in several shapes:
//   [현대카드] 승인 이*주 ...         (legacy tag + kind, no card name)
//   현대카드 승인 이*주 ...            (legacy, no brackets)
//   현대 대한항공060 승인\n이*주\n... (brand + card name + kind, multi-line)
//   현대카드 제로 취소 ... / 현대 M 승인 ...
//   현대카드M 해외승인 ...             (card name attached to the brand)
// Returns { cardName, body } where body starts at the kind token, or null if not Hyundai.
function matchHyundaiHeader(text) {
  // 1) brand (+ optional 카드) + spaced card name + kind
  const namedRe = new RegExp(`^\\[?\\s*현대(?:카드)?\\s*\\]?\\s+([^\\n\\s][^\\n]{0,29}?)\\s+(${HYUNDAI_KIND_ALT})(?=\\s|$)`);
  const named = text.match(namedRe);
  if (named) {
    const kindStart = named.index + named[0].length - named[2].length;
    return { cardName: named[1].trim() || null, body: text.slice(kindStart).trim() };
  }
  // 2) 현대카드<cardName> (attached, e.g. 현대카드M) + kind
  const attachedRe = new RegExp(`^\\[?\\s*현대카드([^\\n\\s\\]]+)\\s*\\]?\\s+(${HYUNDAI_KIND_ALT})(?=\\s|$)`);
  const attached = text.match(attachedRe);
  if (attached) {
    const kindStart = attached.index + attached[0].length - attached[2].length;
    return { cardName: attached[1].trim() || null, body: text.slice(kindStart).trim() };
  }
  // 3) legacy tag / brand + kind directly (no card name)
  const plainRe = new RegExp(`^\\[?\\s*현대(?:카드)?\\s*\\]?\\s+(${HYUNDAI_KIND_ALT})(?=\\s|$)`);
  const plain = text.match(plainRe);
  if (plain) {
    const kindStart = plain.index + plain[0].length - plain[1].length;
    return { cardName: null, body: text.slice(kindStart).trim() };
  }
  // 4) any other Hyundai Card sender text (notices / auth codes / unrecognized) → keep source 'hyundai'
  if (/^\[?\s*현대카드/.test(text)) {
    const m = text.match(/^\[?\s*현대카드[^\n\s\]]*[\]\s]*/);
    return { cardName: null, body: text.slice(m[0].length).trim() };
  }
  if (/^\[?\s*현대\s/.test(text)) {
    const m = text.match(/^\[?\s*현대\s+/);
    return { cardName: null, body: text.slice(m[0].length).trim() };
  }
  return null;
}

// Main SMS entry point. Never throws on unknown text: returns { ignored: true }.
export function parseSms(rawText, opts = {}) {
  const text = stripWebPrefix(rawText);
  const ref = kstParts(opts.receivedAt || Date.now());
  if (!text) return { source: null, ignored: true, reason: 'empty' };

  // Sender tag — must be at the very start (after [Web발신])
  const hyundaiHeader = matchHyundaiHeader(text);
  if (hyundaiHeader) {
    return parseHyundai(hyundaiHeader.body, text, ref, hyundaiHeader.cardName);
  }
  const wooriMatch = text.match(/^\[?\s*우리(?:은행)?\s*\]?\s*/);
  if (wooriMatch) {
    const body = text.slice(wooriMatch[0].length).trim();
    return parseWoori(body, text, ref);
  }
  return { source: null, ignored: true, reason: 'unknown_sender' };
}

// Back-compat alias named in the brief
export const parseHyundaiSms = (rawText, opts = {}) => parseSms(rawText, opts);

// ---------------------------------------------------------------------------
// KV ledger
// ---------------------------------------------------------------------------

const monthOf = (dateStrVal) => String(dateStrVal || '').slice(0, 7);

async function readMonth(env, ym) {
  const raw = await env.KV.get('m:' + ym);
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

async function writeMonth(env, ym, items) {
  if (!items.length) {
    await env.KV.delete('m:' + ym);
    return;
  }
  await env.KV.put('m:' + ym, JSON.stringify(items));
}

async function readFixed(env) {
  const raw = await env.KV.get('fixed:v1');
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

async function readAll(env) {
  const months = [];
  let cursor;
  do {
    const res = await env.KV.list({ prefix: 'm:', cursor });
    for (const k of res.keys || []) months.push(k.name.slice(2));
    cursor = res.list_complete ? null : res.cursor;
  } while (cursor);
  months.sort();
  const lists = await Promise.all(months.map((ym) => readMonth(env, ym)));
  const transactions = [];
  for (const l of lists) transactions.push(...l);
  const fixed = await readFixed(env);
  return { transactions, fixed };
}

function newId(prefix = 'tx') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

function cleanTx(input, existing = {}) {
  const t = { ...existing, ...input };
  const out = {
    ...t,
    id: t.id || newId('tx'),
    type: ['expense', 'income', 'transfer'].includes(t.type) ? t.type : 'expense',
    amount: Math.round(Number(t.amount) || 0),
    currency: t.currency || 'KRW',
    isCancel: !!t.isCancel,
    isCardBill: !!t.isCardBill,
    merchant: String(t.merchant || '').slice(0, 120),
    category: t.category ? String(t.category).slice(0, 40) : null,
    memo: t.memo ? String(t.memo).slice(0, 300) : '',
    date: String(t.date || '').slice(0, 10),
    time: t.time ? String(t.time).slice(0, 5) : null,
    method: String(t.method || '현금').slice(0, 20),
    tags: Array.isArray(t.tags) ? t.tags.map((x) => String(x).replace(/^#/, '').slice(0, 24)).filter(Boolean) : [],
    installmentMonths: Math.max(0, Math.round(Number(t.installmentMonths) || 0)),
  };
  out.updatedAt = new Date().toISOString();
  if (!out.createdAt) out.createdAt = out.updatedAt;
  return out;
}

function badRequest(msg) {
  return json({ ok: false, error: msg }, 400);
}

async function insertTx(env, tx) {
  const ym = monthOf(tx.date);
  if (!ym) return { error: 'no_date' };
  const items = await readMonth(env, ym);
  if (tx.dedupeKey) {
    const dup = items.find((it) => it.dedupeKey === tx.dedupeKey);
    if (dup) return { duplicate: true, tx: dup };
  }
  if (items.some((it) => it.id === tx.id)) {
    return { duplicate: true, tx: items.find((it) => it.id === tx.id) };
  }
  items.push(tx);
  await writeMonth(env, ym, items);
  return { duplicate: false, tx };
}

async function handleSms(env, body) {
  const parsed = parseSms(body.text ?? body.message ?? body.content ?? body.sms ?? '', {
    receivedAt: body.receivedAt || body.date || undefined,
  });
  if (parsed.ignored || !parsed.tx) {
    return json({ ok: true, ignored: true, reason: parsed.reason || 'ignored', source: parsed.source }, 200);
  }
  const tx = cleanTx({ ...parsed.tx, source: 'sms' });
  const r = await insertTx(env, tx);
  if (r.duplicate) {
    return json({ ok: true, duplicate: true, saved: false, source: parsed.source, tx: r.tx }, 200);
  }
  return json(
    {
      ok: true,
      saved: true,
      duplicate: false,
      source: parsed.source,
      tx: r.tx,
      summary: {
        type: r.tx.type,
        amount: r.tx.amount,
        merchant: r.tx.merchant,
        date: r.tx.date,
        time: r.tx.time,
        method: r.tx.method,
      },
    },
    201,
  );
}

async function handleBulkAdd(env, items) {
  if (!Array.isArray(items)) return badRequest('items must be an array');
  const byMonth = new Map();
  for (const raw of items) {
    const tx = cleanTx(raw);
    if (!tx.date || !tx.amount) continue;
    const ym = monthOf(tx.date);
    if (!byMonth.has(ym)) byMonth.set(ym, []);
    byMonth.get(ym).push(tx);
  }
  let added = 0;
  let skipped = 0;
  const ids = [];
  for (const [ym, list] of byMonth) {
    const existing = await readMonth(env, ym);
    const idSet = new Set(existing.map((t) => t.id));
    const keySet = new Set(existing.map((t) => t.dedupeKey).filter(Boolean));
    for (const tx of list) {
      if (idSet.has(tx.id) || (tx.dedupeKey && keySet.has(tx.dedupeKey))) {
        skipped++;
        continue;
      }
      existing.push(tx);
      idSet.add(tx.id);
      if (tx.dedupeKey) keySet.add(tx.dedupeKey);
      ids.push({ id: tx.id, date: tx.date });
      added++;
    }
    await writeMonth(env, ym, existing);
  }
  return json({ ok: true, added, skipped, ids });
}

async function handleBulkDelete(env, items) {
  if (!Array.isArray(items)) return badRequest('items must be an array');
  const byMonth = new Map();
  for (const it of items) {
    const ym = monthOf(it.date);
    if (!ym) continue;
    if (!byMonth.has(ym)) byMonth.set(ym, new Set());
    byMonth.get(ym).add(it.id);
  }
  let deleted = 0;
  for (const [ym, idSet] of byMonth) {
    const existing = await readMonth(env, ym);
    const kept = existing.filter((t) => !idSet.has(t.id));
    deleted += existing.length - kept.length;
    await writeMonth(env, ym, kept);
  }
  return json({ ok: true, deleted });
}

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------

function getToken(req) {
  const a = req.headers.get('authorization') || '';
  const m = a.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  const x = req.headers.get('x-webhook-key');
  if (x) return x.trim();
  return '';
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------------------------------------------------------------------------
// fetch router
// ---------------------------------------------------------------------------

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (path === '/' || path === '/api/health') {
      return json({ ok: true, service: 'money-log', time: new Date().toISOString() });
    }

    const token = getToken(req);
    if (!safeEqual(token, env.WEBHOOK_TOKEN)) {
      return json({ ok: false, error: 'unauthorized' }, 401);
    }

    try {
      if (req.method === 'POST' && path === '/api/sms') {
        let body;
        const ct = req.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          body = await req.json();
        } else {
          body = { text: await req.text() };
        }
        return await handleSms(env, body || {});
      }

      if (req.method === 'GET' && path === '/api/data') {
        const data = await readAll(env);
        return json({ ok: true, ...data, serverTime: new Date().toISOString() });
      }

      if (req.method === 'POST' && path === '/api/transactions') {
        const body = await req.json().catch(() => ({}));
        const raw = body.tx || body;
        if (!raw || !Number(raw.amount) || !raw.date) return badRequest('amount and date required');
        const tx = cleanTx({ ...raw, source: raw.source || 'manual' });
        const r = await insertTx(env, tx);
        if (r.error) return badRequest(r.error);
        return json({ ok: true, duplicate: !!r.duplicate, tx: r.tx }, r.duplicate ? 200 : 201);
      }

      if (req.method === 'POST' && path === '/api/transactions/bulk') {
        const body = await req.json().catch(() => ({}));
        return await handleBulkAdd(env, body.items);
      }

      if (req.method === 'POST' && path === '/api/transactions/bulk-delete') {
        const body = await req.json().catch(() => ({}));
        return await handleBulkDelete(env, body.items);
      }

      if (path.startsWith('/api/transactions/')) {
        const id = decodeURIComponent(path.slice('/api/transactions/'.length));
        if (req.method === 'PATCH' || req.method === 'PUT') {
          const body = await req.json().catch(() => ({}));
          const oldDate = body.oldDate || body.date;
          const newTx = cleanTx(body.tx || body);
          newTx.id = id;
          if (!oldDate) return badRequest('oldDate required');
          const oldYm = monthOf(oldDate);
          const newYm = monthOf(newTx.date);
          const oldItems = await readMonth(env, oldYm);
          const idx = oldItems.findIndex((t) => t.id === id);
          if (idx === -1) return json({ ok: false, error: 'not_found' }, 404);
          const prev = oldItems[idx];
          newTx.createdAt = prev.createdAt || newTx.createdAt;
          if (oldYm === newYm) {
            oldItems[idx] = newTx;
            await writeMonth(env, oldYm, oldItems);
          } else {
            oldItems.splice(idx, 1);
            await writeMonth(env, oldYm, oldItems);
            const newItems = await readMonth(env, newYm);
            newItems.push(newTx);
            await writeMonth(env, newYm, newItems);
          }
          return json({ ok: true, tx: newTx });
        }
        if (req.method === 'DELETE') {
          const date = url.searchParams.get('date');
          if (!date) return badRequest('date query required');
          const ym = monthOf(date);
          const items = await readMonth(env, ym);
          const kept = items.filter((t) => t.id !== id);
          if (kept.length === items.length) return json({ ok: false, error: 'not_found' }, 404);
          await writeMonth(env, ym, kept);
          return json({ ok: true, deleted: 1 });
        }
      }

      if (path === '/api/fixed') {
        if (req.method === 'GET') {
          return json({ ok: true, items: await readFixed(env) });
        }
        if (req.method === 'PUT' || req.method === 'POST') {
          const body = await req.json().catch(() => ({}));
          const items = Array.isArray(body.items) ? body.items : null;
          if (!items) return badRequest('items array required');
          const cleaned = items.map((f) => ({
            id: f.id || newId('fx'),
            kind: f.kind === 'subscription' ? 'subscription' : 'fixed',
            name: String(f.name || '').slice(0, 60),
            amount: Math.round(Number(f.amount) || 0),
            day: Math.min(31, Math.max(1, Math.round(Number(f.day) || 1))),
            category: f.category ? String(f.category).slice(0, 40) : null,
            method: String(f.method || '체크/계좌').slice(0, 20),
            memo: f.memo ? String(f.memo).slice(0, 200) : '',
            autoApply: f.autoApply !== false,
            startMonth: /^\d{4}-\d{2}$/.test(String(f.startMonth || '')) ? f.startMonth : null,
            createdAt: f.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }));
          await env.KV.put('fixed:v1', JSON.stringify(cleaned));
          return json({ ok: true, items: cleaned });
        }
      }

      return json({ ok: false, error: 'not_found' }, 404);
    } catch (err) {
      return json({ ok: false, error: 'server_error', message: String(err && err.message ? err.message : err) }, 500);
    }
  },
};

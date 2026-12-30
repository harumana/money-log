// Run: node work-money-log/worker/test/parser.test.mjs
import assert from 'node:assert/strict';
import { parseSms, parseHyundaiSms, hashKey } from '../worker.js';

const REF = '2026-12-30T22:05:00+09:00';
let pass = 0;
let fail = 0;
const cases = [];

function test(name, fn) {
  cases.push({ name, fn });
}

// ---------- Hyundai Card ----------

test('hyundai: 국내 승인 일시불', () => {
  const r = parseSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스 누적123,456원', { receivedAt: REF });
  assert.equal(r.source, 'hyundai');
  assert.equal(r.ignored, false);
  const t = r.tx;
  assert.equal(t.type, 'expense');
  assert.equal(t.isCancel, false);
  assert.equal(t.amount, 12500);
  assert.equal(t.currency, 'KRW');
  assert.equal(t.merchant, '스타벅스');
  assert.equal(t.date, '2026-12-30');
  assert.equal(t.time, '22:01');
  assert.equal(t.method, '현대카드');
  assert.equal(t.installmentMonths, 0);
});

test('hyundai: 취소 문자 → isCancel', () => {
  const r = parseSms('[현대카드] 취소 이*주 12,500원 일시불 12/30 22:05 스타벅스', { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.isCancel, true);
  assert.equal(r.tx.amount, 12500);
  assert.equal(r.tx.merchant, '스타벅스');
  assert.equal(r.tx.date, '2026-12-30');
  assert.equal(r.tx.time, '22:05');
});

test('hyundai: 할부 3개월', () => {
  const r = parseSms('[현대카드] 승인 이*주 360,000원 3개월 12/29 10:11 닌텐도코리아 누적1,234,560원', { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.amount, 360000);
  assert.equal(r.tx.installmentMonths, 3);
  assert.equal(r.tx.merchant, '닌텐도코리아');
  assert.equal(r.tx.date, '2026-12-29');
});

test('hyundai: 해외승인 USD', () => {
  const r = parseSms('[현대카드] 해외승인 이*주 10.00USD 일시불 12/30 22:01 AMAZON 누적12,345원', { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.currency, 'USD');
  assert.equal(r.tx.originalCurrency, 'USD');
  assert.equal(r.tx.originalAmount, 10);
  assert.equal(r.tx.amount, 10);
  assert.equal(r.tx.merchant, 'AMAZON');
  assert.equal(r.tx.time, '22:01');
});

test('hyundai: 해외승인 원화 병기 → KRW 금액 사용', () => {
  const r = parseSms('[현대카드] 해외승인 이*주 10.00USD 일시불 12/30 22:01 AMAZON 원화 13,500원', { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.currency, 'KRW');
  assert.equal(r.tx.amount, 13500);
  assert.equal(r.tx.originalCurrency, 'USD');
  assert.equal(r.tx.merchant, 'AMAZON');
});

test('hyundai: [Web발신] + 줄바꿈 접두사', () => {
  const r = parseSms('[Web발신]\n[현대카드] 승인 이*주 5,000원 일시불 12/30 08:15 CU 편의점 누적16,845원', { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.amount, 5000);
  assert.equal(r.tx.merchant, 'CU 편의점');
  assert.equal(r.tx.time, '08:15');
});

test('hyundai: 연말연시 날짜 연도 보정 (1/1 수신, 12/31 문자)', () => {
  const r = parseSms('[현대카드] 승인 이*주 8,000원 일시불 12/31 23:50 편의점', { receivedAt: '2027-01-01T00:03:00+09:00' });
  assert.equal(r.tx.date, '2026-12-31');
});

test('hyundai: 안내 문자 무시 — 변경 되었습니다', () => {
  const r = parseSms('[현대카드] 카드 이용금액이 변경 되었습니다. 확인 바랍니다.', { receivedAt: REF });
  assert.equal(r.ignored, true);
});

test('hyundai: 안내 문자 무시 — 비밀번호/인증', () => {
  const r1 = parseSms('[현대카드] 비밀번호 인증번호는 123456입니다.', { receivedAt: REF });
  const r2 = parseSms('[현대카드] 본인 인증을 위해 인증번호 654321을 입력해 주세요.', { receivedAt: REF });
  assert.equal(r1.ignored, true);
  assert.equal(r2.ignored, true);
});

test('hyundai: 안내 문자 무시 — 신청/해지', () => {
  const r1 = parseSms('[현대카드] 카드 신청이 완료되었습니다.', { receivedAt: REF });
  const r2 = parseSms('[현대카드] 자동이체 해지 신청이 접수되었습니다.', { receivedAt: REF });
  assert.equal(r1.ignored, true);
  assert.equal(r2.ignored, true);
});

test('hyundai: 중복 방지 dedupeKey 동일', () => {
  const a = parseHyundaiSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스 누적123,456원', { receivedAt: REF });
  const b = parseHyundaiSms('[Web발신]\n[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스 누적999,999원', { receivedAt: REF });
  assert.equal(a.tx.dedupeKey, b.tx.dedupeKey);
  assert.match(a.tx.dedupeKey, /^[0-9a-f]{16}$/);
});

test('hyundai: 시간/금액/가맹점이 다르면 dedupeKey 다름', () => {
  const a = parseSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스', { receivedAt: REF });
  const b = parseSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:02 스타벅스', { receivedAt: REF });
  const c = parseSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 투썸플레이스', { receivedAt: REF });
  assert.notEqual(a.tx.dedupeKey, b.tx.dedupeKey);
  assert.notEqual(a.tx.dedupeKey, c.tx.dedupeKey);
});

test('hyundai: 실제 문자 형식 — 현대 대한항공060 승인 (누적 공백 없음)', () => {
  const sms = '[Web발신]\n현대 대한항공060 승인\n이*주\n4,990원 일시불\n12/30 22:51\nNHNKCP\n누적224,735원';
  const r = parseSms(sms, { receivedAt: '2026-12-30T22:55:00+09:00' });
  assert.equal(r.source, 'hyundai');
  assert.equal(r.ignored, false);
  const t = r.tx;
  assert.equal(t.type, 'expense');
  assert.equal(t.isCancel, false);
  assert.equal(t.amount, 4990);
  assert.equal(t.currency, 'KRW');
  assert.equal(t.merchant, 'NHNKCP');
  assert.equal(t.date, '2026-12-30');
  assert.equal(t.time, '22:51');
  assert.equal(t.method, '현대카드');
  assert.equal(t.cardName, '대한항공060');
  assert.equal(t.installmentMonths, 0);
  assert.equal(t.memo, '');
});

test('hyundai: 카드명 — 현대 M 승인', () => {
  const sms = '[Web발신]\n현대 M 승인\n이*주\n12,500원 일시불\n12/30 22:01\n스타벅스\n누적125,000원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.cardName, 'M');
  assert.equal(r.tx.amount, 12500);
  assert.equal(r.tx.merchant, '스타벅스');
  assert.equal(r.tx.date, '2026-12-30');
  assert.equal(r.tx.time, '22:01');
  assert.equal(r.tx.method, '현대카드');
});

test('hyundai: 카드명 — 현대카드 제로 취소', () => {
  const sms = '[Web발신]\n현대카드 제로 취소\n이*주\n12,500원 일시불\n12/30 22:05\n스타벅스\n누적125,000원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.cardName, '제로');
  assert.equal(r.tx.isCancel, true);
  assert.equal(r.tx.category, '취소·환불');
  assert.equal(r.tx.amount, 12500);
  assert.equal(r.tx.merchant, '스타벅스');
});

test('hyundai: 카드명 — 현대카드M 해외승인 (붙여쓴 카드명)', () => {
  const sms = '[Web발신]\n현대카드M 해외승인\n이*주\n10.00USD 일시불\n12/30 22:01\nAMAZON\n누적12,345원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.cardName, 'M');
  assert.equal(r.tx.currency, 'USD');
  assert.equal(r.tx.originalCurrency, 'USD');
  assert.equal(r.tx.originalAmount, 10);
  assert.equal(r.tx.amount, 10);
  assert.equal(r.tx.merchant, 'AMAZON');
});

test('hyundai: 카드명 — 현대 네이버 승인 3개월 할부', () => {
  const sms = '[Web발신]\n현대 네이버 승인\n이*주\n300,000원 3개월\n12/30 22:10\n네이버쇼핑\n누적425,000원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.cardName, '네이버');
  assert.equal(r.tx.amount, 300000);
  assert.equal(r.tx.installmentMonths, 3);
  assert.equal(r.tx.merchant, '네이버쇼핑');
  assert.equal(r.tx.time, '22:10');
});

test('hyundai: 기존 현대카드 무태그 형식 유지', () => {
  const r = parseSms('현대카드 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스', { receivedAt: REF });
  assert.equal(r.source, 'hyundai');
  assert.equal(r.ignored, false);
  assert.equal(r.tx.amount, 12500);
  assert.equal(r.tx.merchant, '스타벅스');
  assert.equal(r.tx.cardName, null);
  assert.equal(r.tx.method, '현대카드');
});

test('hyundai: 새 형식 안내/인증 문자 무시', () => {
  const r1 = parseSms('[현대카드] 이*주님, 문자메시지(으)로 카드이용알림서비스가 변경 되었습니다', { receivedAt: REF });
  const r2 = parseSms('[Web발신]\n현대 대한항공060 인증번호\n123456', { receivedAt: REF });
  const r3 = parseSms('[Web발신]\n현대 M 인증번호 [123456]', { receivedAt: REF });
  assert.equal(r1.ignored, true);
  assert.equal(r2.ignored, true);
  assert.equal(r3.ignored, true);
  assert.equal(r1.source, 'hyundai');
  assert.equal(r2.source, 'hyundai');
  assert.equal(r3.source, 'hyundai');
});

test('hyundai: 카드명이 다르면 dedupeKey 다름, 같은 카드명이면 동일', () => {
  const mk = (name) => `[Web발신]\n현대 ${name} 승인\n이*주\n4,990원 일시불\n12/30 22:51\nNHNKCP\n누적224,735원`;
  const a = parseSms(mk('대한항공060'), { receivedAt: REF });
  const b = parseSms(mk('대한항공060'), { receivedAt: '2026-12-30T22:59:00+09:00' });
  const c = parseSms(mk('M'), { receivedAt: REF });
  assert.equal(a.tx.dedupeKey, b.tx.dedupeKey);
  assert.notEqual(a.tx.dedupeKey, c.tx.dedupeKey);
});

// ---------- Woori Bank ----------

test('woori: 출금 (월세) → expense · 체크/계좌', () => {
  const sms = '[Web발신]\n[우리] 12/30 22:01\n1002-***-123456\n출금 550,000원\n홍길동(월세)\n잔액 1,234,567원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.source, 'woori');
  assert.equal(r.ignored, false);
  const t = r.tx;
  assert.equal(t.type, 'expense');
  assert.equal(t.amount, 550000);
  assert.equal(t.merchant, '홍길동(월세)');
  assert.equal(t.method, '체크/계좌');
  assert.equal(t.date, '2026-12-30');
  assert.equal(t.time, '22:01');
  assert.equal(t.account, '1002-***-123456');
  assert.equal(t.balance, 1234567);
  assert.equal(t.isCardBill, false);
});

test('woori: 입금 (급여) → income', () => {
  const sms = '[Web발신]\n우리 12/25 10:00\n입금 2,500,000원\n(주)레진엔터\n잔액 3,000,000원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.source, 'woori');
  assert.equal(r.ignored, false);
  assert.equal(r.tx.type, 'income');
  assert.equal(r.tx.amount, 2500000);
  assert.equal(r.tx.merchant, '(주)레진엔터');
  assert.equal(r.tx.method, '체크/계좌');
  assert.equal(r.tx.date, '2026-12-25');
  assert.equal(r.tx.time, '10:00');
});

test('woori: 카드대금 출금 → transfer · 지출 합계 제외', () => {
  const sms = '[우리] 12/30 09:00\n1002-***-123456\n출금 850,000원\n현대카드 결제\n잔액 1,234,567원';
  const r = parseSms(sms, { receivedAt: REF });
  assert.equal(r.ignored, false);
  assert.equal(r.tx.type, 'transfer');
  assert.equal(r.tx.isCardBill, true);
  assert.equal(r.tx.amount, 850000);
  assert.equal(r.tx.method, '체크/계좌');
  assert.equal(r.tx.category, '카드대금');
});

test('woori: 카드대금 출금은 일반 출금과 dedupeKey가 다름', () => {
  const a = parseSms('[우리] 12/30 09:00\n출금 850,000원\n현대카드\n잔액 1,000원', { receivedAt: REF });
  const b = parseSms('[우리] 12/30 09:00\n출금 850,000원\n홍길동\n잔액 1,000원', { receivedAt: REF });
  assert.notEqual(a.tx.dedupeKey, b.tx.dedupeKey);
});

test('woori: 안내/인증 문자 무시', () => {
  const r1 = parseSms('[우리] 인증번호 [123456]을 3분 안에 입력하세요.', { receivedAt: REF });
  const r2 = parseSms('[우리은행] 비밀번호가 변경 되었습니다.', { receivedAt: REF });
  const r3 = parseSms('[우리] 보안카드 신청이 완료되었습니다.', { receivedAt: REF });
  const r4 = parseSms('[우리] 해지 신청이 정상 처리되었습니다.', { receivedAt: REF });
  assert.equal(r1.ignored, true);
  assert.equal(r2.ignored, true);
  assert.equal(r3.ignored, true);
  assert.equal(r4.ignored, true);
});

test('woori: 출처 구분 — 같은 금액·시각이라도 현대카드와 우리은행 dedupeKey 다름', () => {
  const h = parseSms('[현대카드] 승인 이*주 12,500원 일시불 12/30 22:01 스타벅스', { receivedAt: REF });
  const w = parseSms('[우리] 12/30 22:01\n출금 12,500원\n스타벅스\n잔액 1,000원', { receivedAt: REF });
  assert.notEqual(h.tx.dedupeKey, w.tx.dedupeKey);
});

test('woori: 중복 방지 dedupeKey 동일', () => {
  const sms = '[Web발신]\n[우리] 12/30 22:01\n1002-***-123456\n출금 550,000원\n홍길동(월세)\n잔액 1,234,567원';
  const a = parseSms(sms, { receivedAt: REF });
  const b = parseSms(sms, { receivedAt: '2026-12-30T22:02:00+09:00' });
  assert.equal(a.tx.dedupeKey, b.tx.dedupeKey);
});

test('unknown sender → ignored', () => {
  const r = parseSms('[카카오뱅크] 12/30 22:01 출금 10,000원', { receivedAt: REF });
  assert.equal(r.ignored, true);
  assert.equal(r.source, null);
});

test('hashKey deterministic', () => {
  assert.equal(hashKey('abc'), hashKey('abc'));
  assert.notEqual(hashKey('abc'), hashKey('abd'));
});

// ---------- run ----------
for (const c of cases) {
  try {
    await c.fn();
    pass++;
    console.log(`PASS  ${c.name}`);
  } catch (e) {
    fail++;
    console.error(`FAIL  ${c.name}\n      ${e.message}`);
  }
}
console.log(`\n${pass} passed, ${fail} failed, ${cases.length} total`);
if (fail) process.exit(1);

# FIN LOG

달력형 가계부 PWA — **https://harumana.github.io/money-log/**

아이폰 사파리에서 열고 `공유 → 홈 화면에 추가` 하면 앱처럼 실행됩니다.

## 화면

- **달력** — 이번 달 여윳돈 · 벌 돈 · 쓴 돈 · 고정비, 날짜별 `-지출` / `+수입`, 공휴일(2026~2027) 빨간 날, 오늘 표시. 날짜를 누르면 그날 내역 바텀시트와 `이 날짜에 적기`.
- **내역** — 검색, 결제수단(`현대카드` · `하나카드` · `우리은행` · `네이버페이` · `카카오페이` · `토스페이` · `체크/계좌` · `현금` + 직접 추가한 수단) · 유형 · 카테고리 · `#태그` 필터, 수정 · 삭제(되돌리기).
- **통계** — `월간 | 연간` 전환, 지난달·작년 대비 배지, 카테고리 막대, 연간 월별 지출.
- **고정비** — 고정비 · 구독(다음 결제일) · 진행 중인 할부, 매달 자동 반영 토글.

입력할 때 가맹점 첫 글자만 쳐도 과거에 적은 항목 · 카테고리 · 결제수단 · 태그를 추천하고, 한 번 누르면 채워집니다. 결제수단 칩 끝의 `+ 추가`로 새 결제수단을 바로 등록 · 선택하고, 내역에는 SMS에서 읽은 세부 카드명까지 `현대카드 · 대한항공060`처럼 표시됩니다.

## 데이터

- 앱 오른쪽 위(내역 탭) 설정 아이콘 → **API 주소 + 토큰**으로 연결하면 Cloudflare Worker(KV)에 저장되고, 아이폰 단축어로 받은 카드 · 은행 SMS가 바로 달력에 들어옵니다.
- 연결하지 않으면 이 브라우저(localStorage)에만 저장됩니다.
- 설정에서 **CSV 불러오기**(현대카드 이용내역 / 우리은행 거래내역, UTF-8 · EUC-KR 자동 인식, 불러오기 직후 되돌리기), **JSON 내보내기 / 가져오기**, 전체 삭제.
- 설정의 **결제수단 관리**에서 결제수단 추가 · 삭제 · 기본값 복원. 목록은 이 브라우저의 `localStorage`(`money-log:methods`)에 저장됩니다.

## SMS 웹훅 (Cloudflare Worker)

- Base URL: `https://money-log.hrmnt8687.workers.dev`
- 인증: 모든 `/api/*` 요청에 `Authorization: Bearer <토큰>` (또는 `X-Webhook-Key: <토큰>`). 토큰은 저장소에 없고 Worker 시크릿 `WEBHOOK_TOKEN`으로만 보관합니다.
- `POST /api/sms` — 본문 `{"text":"<SMS 본문>","receivedAt":"<선택 ISO 시각>"}`
  - `[현대카드]` 승인 · 취소 · 해외승인 · 할부(`N개월`) → 결제수단 `현대카드`
  - `[우리]` / `우리은행` 입금 · 출금 → 결제수단 `체크/계좌`
  - 우리은행 출금 적요가 `현대카드` 등 카드대금이면 `type: "transfer"`(월 지출 합계 제외)
  - 안내 · 인증 · 신청 · 해지 문자는 `ignored: true`
  - 같은 문자를 두 번 보내도 `dedupeKey`로 1건만 저장
- `GET /api/data` — `{transactions, fixed}`
- `POST /api/transactions` · `PATCH /api/transactions/:id` · `DELETE /api/transactions/:id?date=` · `POST /api/transactions/bulk` · `POST /api/transactions/bulk-delete`
- `GET|PUT /api/fixed`

### 아이폰 단축어 (메시지 자동화)

1. 단축어 앱 → 자동화 → **메시지 도착** → 내용에 `현대카드` 또는 `우리` 포함 → `즉시 실행`.
2. 동작: **URL의 내용 가져오기**
   - URL `https://money-log.hrmnt8687.workers.dev/api/sms`
   - 방법 `POST`, 헤더 `Authorization: Bearer <토큰>`, `Content-Type: application/json`
   - 본문 JSON: `text` = 단축어 입력(메시지 본문)
3. 두 가지 조건을 따로 만들면 현대카드 · 우리은행 문자가 같은 웹훅으로 들어와 자동 분류됩니다.

## 개발

- 정적 사이트: `index.html` · `app.js` · `sw.js` · `manifest.json` · `icons/` · `fonts/`
- SMS 파서·Webhook Worker 소스: `worker/worker.js`, 단위 테스트: `node worker/test/parser.test.mjs`

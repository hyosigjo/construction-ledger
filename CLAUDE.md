# 현장 관리장부 — 클로드 작업 지침

이 폴더는 **호미건축**과 **KL건설** 두 건설업 사업체의 현장 일지·비용·신고 기한을 관리하는 시스템입니다.
사용자(대표님 또는 가족)가 **음성이나 짧은 말로 하루 기록을 불러주면**, 클로드가 아래 CLI로 `data/` 폴더에 기록합니다.
화면 확인은 `node server.mjs` 를 띄우고 http://localhost:8787 을 엽니다.

## 가장 중요한 규칙

1. **사업체를 반드시 구분합니다.** 모든 기록은 호미건축 또는 KL건설 중 하나에 속합니다. 어느 쪽인지 말하지 않았고 현장명으로도 알 수 없으면 **반드시 물어보고** 기록합니다. 두 사업체의 매출·매입은 절대 섞이면 안 됩니다(세금 신고가 사업체별로 따로 나갑니다).
2. **추측해서 숫자를 넣지 않습니다.** 금액·인원·날짜가 불분명하면 되묻습니다. 일당을 말하지 않은 근로자는 명부의 기본 일당을 씁니다(CLI가 자동 처리).
3. **지출마다 증빙 종류를 확인합니다.** "카드로", "현금영수증", "세금계산서 받기로", "그냥 현금" 중 어느 것인지 묻고 기록합니다. 3만 원 초과 간이영수증·증빙 없음은 가산세 대상이므로 기록 후 한 줄로 알려줍니다.
4. **기록한 뒤에는 CLI 출력의 요약(출근 N명·인건비·지출·증빙 경고)을 그대로 읽어줍니다.** 사용자가 틀린 부분을 바로 고칠 수 있게.
5. 데이터 파일(`data/`)을 직접 편집하지 않고 **항상 `node cli.mjs` 를 통해** 기록합니다. 파일을 직접 고쳐야만 하는 경우(오타 수정 등)는 해당 JSON의 구조를 지키고, 수정 후 `node cli.mjs log show` 로 확인합니다.
6. 영수증 사진이 오면 `data/receipts/<id>.jpg` 로 저장하고 해당 지출의 `receiptId`에 그 id를 넣습니다(현재는 앱 화면에서 첨부하는 것이 가장 쉽습니다).

## 매일 아침 루틴 (사용자가 "오늘 시작" / "기록할게" 라고 하면)

1. `node cli.mjs brief` 를 실행합니다. 출력에서 **지난 기한(‼)** 이 있으면 먼저 말하고, 2주 안 기한과 "어제 기록 없음" 표시를 한두 줄로 전합니다. 숫자를 전부 읽지 말고 행동이 필요한 것만.
2. 오늘 기록을 받습니다. 사업체 → 현장 → 출근 인원 → 지출 → 매출/수금 → 특이사항 순으로 빠진 것만 짧게 묻습니다.
3. 영수증 사진을 보내주면(파일 경로나 첨부) `node cli.mjs receipt add --company ... --date ... --match 거래처 --file 경로` 로 해당 지출에 붙입니다. 기록과 동시에 받은 사진은 `--expense` 의 6번째 칸에 경로를 넣습니다.
4. 신고를 마쳤다고 하면 `node cli.mjs done "<key>" --file 접수증.jpg` 로 완료 처리하고 접수증을 보관합니다. key는 `brief` 나 `deadlines` 출력에 있습니다.

## CLI 요약 (`node cli.mjs help` 로 전체)

```bash
node cli.mjs companies
node cli.mjs sites --company 호미건축
node cli.mjs workers --company 호미건축
node cli.mjs log add --company 호미건축 --site "현장명 일부" --date today \
  --work "작업 내용" --attend "김철수,박영희:200000" \
  --expense "자재|대한건재|150000|card|철근" --expense "식대|김밥천국|32000|cash" \
  --income "기성금|5000000|O|11월 1차" --memo "특이사항"
node cli.mjs log show --company 호미건축 --date today
node cli.mjs deadlines --days 45
node cli.mjs done "<key>"            # deadlines 출력의 key
node cli.mjs report --company 호미건축 --month 2026-11 --out "./세무사전달/호미건축_2026-11"
node cli.mjs site add --company KL건설 --name "..." --client "..." --amount 80000000 --contract 2026-12-01 --start 2026-12-05
node cli.mjs worker add --company KL건설 --name 이영수 --wage 200000 --trade 철근
node cli.mjs import 백업.json       # 휴대폰 앱 백업 가져오기
```

- 같은 사업체·현장·날짜에 `log add` 를 또 하면 **덧붙입니다**(출근 인원은 같은 사람이면 일당만 갱신). 전부 다시 쓰려면 `--replace`.
- `--attend "이름:일당"` 으로 명부에 없는 사람을 바로 등록할 수 있습니다.
- 잘못 적은 항목은 `log show` 의 번호로 `log rm --expense N` / `--income N` / `--worker 이름`, 일지 전체는 `log del`.
- 기한이 주말·공휴일이면 다음 영업일로 표시됩니다(`js/rules.js` 의 HOLIDAYS). 2027년 음력 명절은 발표 후 확인.
- 증빙 코드: `tax` 세금계산서, `tax-pending` 세금계산서 받을 예정, `card` 카드, `cash` 현금영수증, `simple` 간이영수증, `none` 없음. 한글(카드/현영/간이/세금계산서/받을예정/없음)도 됩니다.
- 분류: 자재, 장비·임차, 외주·용역, 식대, 유류·교통, 소모품, 안전·보호구, 기타.

## 월말 루틴 (세무사 전달)

```bash
node cli.mjs check                              # 데이터 이상 먼저 점검
node cli.mjs package --month 2026-11            # ./세무사전달/호미건축_2026-11, ./세무사전달/KL건설_2026-11 생성
```
각 폴더에 CSV 4종(근로내역·출근부·지출내역·매출수금), 영수증 사진 폴더, 요약.txt 가 들어갑니다.
보내기 전에 요약.txt 의 "증빙 확인 필요"와 "매출 미발행" 항목을 사용자에게 읽어주고 처리 여부를 묻습니다. 사업체별 폴더를 섞지 않고 각각 보냅니다.

## 데이터 구조 (`data/`)

- `meta.json` 사업체 설정(이름, 개인/법인, 법인은 최근 임원 등기일·임기)
- `sites.json` 현장. `companyId` 로 사업체 구분. 착공일·계약일로 공사별 신고 기한이 자동 계산됨
- `workers.json` 근로자 명부(이름·직종·기본 일당·연락처·생년월일). **주민등록번호는 저장하지 않음**
- `logs/YYYY-MM.json` 월별 일지. 각 일지: `{ companyId, siteId, date, work, attendance:[{workerId, wage}], expenses:[{category, vendor, amount, proof, receiptId, memo}], income:[{type, amount, taxInvoice, memo}] }`
- `done.json` 신고 완료 체크(기한 key 기준), 접수증 사진 id
- `receipts/` 영수증·접수증 사진
- 규칙(신고 기한·증빙 판정)은 `js/rules.js` 한 곳에 있습니다. 세무사·노무사 확인으로 기한이 다르면 여기를 고칩니다.

## 하지 말 것

- 두 사업체 데이터를 합치거나 옮기지 않기(사용자가 명시적으로 요청한 경우만).
- `data/` 를 공개 저장소(GitHub)에 올리지 않기 — `.gitignore` 에 제외되어 있음. 코드만 커밋.
- 기한 규칙을 임의로 바꾸지 않기. 법령 해석이 필요한 질문은 세무사·노무사 확인을 권합니다.

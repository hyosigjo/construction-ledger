#!/usr/bin/env python3
"""농협 인터넷뱅킹 '입출금거래내역조회' PDF → CSV/JSON.
사용: python3 -I tools/bank_extract.py <출력폴더> <pdf1> [pdf2 ...]
같은 계좌의 여러 PDF를 합쳐 시간순으로 정렬하고, 잔액 연속성으로 추출을 검증합니다."""
import csv, json, re, sys, os, site
sys.path.append(site.getusersitepackages())  # -I 모드에서도 사용자 패키지(pdfplumber) 사용
from collections import defaultdict
import pdfplumber

def num(s):
    s = (s or '').replace(',', '').replace('원', '').strip()
    return int(s) if re.fullmatch(r'-?\d+', s) else 0

def parse_pdf(path):
    rows, acct = [], {}
    with pdfplumber.open(path) as pdf:
        for pno, page in enumerate(pdf.pages):
            for tb in page.extract_tables():
                if not tb: continue
                if tb[0] and tb[0][0] == '계좌번호' or (len(tb) > 1 and tb[1] and tb[1][0] == '계좌번호'):
                    for r in tb:
                        if r and r[0] == '계좌번호': acct['account'] = r[1]
                        if r and r[0] == '예금주명': acct['holder'] = r[1]
                        if r and r[0] == '조회기간': acct['period'] = r[1]
                    continue
                if tb[0] and tb[0][0] == '거래일시':
                    for r in tb[1:]:
                        if not r or not r[0]: continue
                        r = [(c or '').replace('\n', '') for c in r] + [''] * (9 - len(r))
                        m = re.match(r'(\d{4}/\d{2}/\d{2})(\d{2}:\d{2}:\d{2})?', r[0].replace(' ', ''))
                        if not m: continue
                        rows.append({
                            'date': m.group(1).replace('/', '-'), 'time': m.group(2) or '',
                            'out': num(r[1]), 'in': num(r[2]), 'balance': num(r[3]),
                            'type': r[4].strip(), 'desc': r[5].strip(), 'branch': r[6].strip(),
                            'memo1': r[7].strip(), 'memo2': r[8].strip(), 'src': os.path.basename(path), 'page': pno + 1,
                        })
    return acct, rows

def main():
    out_dir, pdfs = sys.argv[1], sys.argv[2:]
    os.makedirs(out_dir, exist_ok=True)
    by_acct = defaultdict(lambda: {'info': {}, 'rows': []})
    for p in pdfs:
        acct, rows = parse_pdf(p)
        key = acct.get('account', p)
        by_acct[key]['info'].update(acct)
        base_idx = len(by_acct[key]['rows'])
        for i, r in enumerate(rows): r['_idx'] = base_idx + i  # 파일 내 순서(최신→과거)
        by_acct[key]['rows'].extend(rows)
        print(f'{os.path.basename(p)}: {len(rows)}건 ({acct.get("holder")}, {acct.get("period")})')
    for key, d in by_acct.items():
        rows = d['rows']
        # PDF는 최신→과거 순. 파일 내 순서를 유지한 채 (date,time) 오름차순으로 안정 정렬
        # 같은 초에 여러 건이면 PDF 표기 순서(최신이 위)의 역순이 시간순
        rows.sort(key=lambda r: (r['date'], r['time'], -r['_idx']))
        for r in rows: r.pop('_idx', None)
        # 중복(같은 거래가 두 파일에 겹침) 제거
        seen, uniq = set(), []
        for r in rows:
            k = (r['date'], r['time'], r['out'], r['in'], r['balance'], r['desc'])
            if k in seen: continue
            seen.add(k); uniq.append(r)
        rows = uniq
        # 잔액 연속성 검증: balance[i] == balance[i-1] - out + in
        bad = 0
        for i in range(1, len(rows)):
            exp = rows[i-1]['balance'] - rows[i]['out'] + rows[i]['in']
            if exp != rows[i]['balance']:
                bad += 1
                if bad <= 5: print('  잔액 불일치:', rows[i-1]['date'], rows[i-1]['balance'], '→', rows[i]['date'], rows[i]['time'], rows[i]['out'], rows[i]['in'], rows[i]['balance'], '(기대', exp, ')')
        holder = re.sub(r'[()주유한회사\s]', '', d['info'].get('holder', key))
        base = os.path.join(out_dir, f'{holder}_{rows[0]["date"][:4]}')
        with open(base + '.csv', 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f); w.writerow(['날짜', '시각', '출금', '입금', '잔액', '거래내용', '거래기록사항', '거래점', '이체메모', '거래메모'])
            for r in rows: w.writerow([r['date'], r['time'], r['out'], r['in'], r['balance'], r['type'], r['desc'], r['branch'], r['memo1'], r['memo2']])
        with open(base + '.json', 'w', encoding='utf-8') as f:
            json.dump({'info': d['info'], 'rows': rows}, f, ensure_ascii=False, indent=1)
        tot_in = sum(r['in'] for r in rows); tot_out = sum(r['out'] for r in rows)
        print(f'→ {d["info"].get("holder")} {key}: {len(rows)}건, {rows[0]["date"]} ~ {rows[-1]["date"]}, 입금 {tot_in:,} / 출금 {tot_out:,}, 잔액검증 불일치 {bad}건 → {base}.csv')

if __name__ == '__main__':
    main()

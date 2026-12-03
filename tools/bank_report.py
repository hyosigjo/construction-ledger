#!/usr/bin/env python3
"""추출된 통장 JSON → 분류·월별·거래처 요약 (Markdown). 사용: python3 -I tools/bank_report.py data/bank/케이엘건설_2026.json [...]"""
import json, re, sys, os
from collections import defaultdict, Counter

RULES = [
  ('유류·교통', r'주유|오일|에너지|가스충전|하이패스|도로공사|톨게이트|주차|택시|KTX|코레일|고속버스|렌트|카센터|타이어|정비|세차'),
  ('식대',     r'식당|김밥|분식|치킨|피자|카페|커피|베이커리|빵|국밥|해장|감자탕|삼겹|고기|횟집|회관|막국수|국수|중화|반점|마라|족발|보쌈|식품|푸드|뷔페|식육|닭|오리|한식|중식|일식|분당|돈까스|쌈밥|백반|해물|찌개|탕|도시락|배달의민족|요기요|쿠팡이츠|맥도날드|롯데리아|버거|스타벅스|이디야|투썸|메가커피|빽다방|컴포즈'),
  ('편의점·마트', r'GS25|지에스25|CU|씨유|세븐일레븐|이마트24|편의점|마트|슈퍼|하나로|농협판매|홈플러스|롯데마트|코스트코|다이소'),
  ('자재',     r'철물|건재|철강|판넬|목재|유리|타일|페인트|도료|시멘트|레미콘|볼트|공구|설비|자재|산업|상사|유통|전기|조명|배관|금속|스틸|강업|창호|석재|방수|단열|인테리어|합판|몰딩|실리콘|용접|기계|장비|중기|크레인|렌탈|임대|폐기물|환경'),
  ('온라인구매', r'네이버파이낸셜|네이버페이|쿠팡|11번가|지마켓|옥션|카카오페이|토스|배민|스마트스토어'),
  ('통신·공과금', r'KT|SK텔레콤|SKT|LG유플러스|LGU|통신|전기요금|한전|수도|도시가스|상수도|우체국|우정사업'),
  ('보험·금융', r'보험|캐피탈|카드대금|카드캐피탈|융자|원리금|이자|대출|할부|리스|신용보증|서울보증|공제조합|건설공제|전문건설공제|보증'),
  ('세금·4대보험', r'소득세|지방세|부가세|국세|세무서|세금|국민연금|건강보험|고용보험|산재|근로복지|연금공단|건보'),
  ('급여·노무비', r'노무비|인건비|일당|급여|월급|임금|용역비|품삯'),
  ('사무·회계', r'회계법인|세무법인|세무사|법무사|노무사|사무용품|문구|복사|인쇄'),
]
PERSON = re.compile(r'^[가-힣]{2,4}$')
COMPANYISH = re.compile(r'주식회사|\(주\)|유한회사|㈜|건설|건축|개발|산업|공사|종합|엔지니어링|조합|법인|상사|유통|공업|테크|시스템|E&C|이엔씨')

CORP = re.compile(r'주식회사|\(주\)|유한회사|㈜|법인|건설|건축|산업|엔지니어링|공조|시스템|조합|상사|유통|공업|기업|하우징|스틸|용역|E&C|이엔씨|개발|종합')
CARD_TYPES = ('NH체크',)
def classify(r, self_names, other_names, related):
    d = r['desc']; memo = (r['memo1'] + ' ' + r['memo2']).strip(); t = r['type']
    text = f'{d} {memo}'; dn = d.replace(' ', '')
    if any(n in d for n in other_names): return '내부이체(상대회사)'
    if any(n in d for n in self_names): return '자기계좌이체'
    if re.search(r'^0284(19|84)|^0286(84)', d): return '4대보험'
    if t in ('지로국세', 'E-국세', '인터넷지로') or re.search(r'국세|지방세|부가세|소득세|법인세|세무서', text): return '세금'
    if t == '보험료' or re.search(r'국민연금|건강보험|고용보험|산재|근로복지|연금공단|건보', text): return '4대보험'
    if re.search(r'급여|상여|노무비|인건비|일당|월급|임금|품삯', text): return '급여'
    if re.search(r'가불|대여금|대출|가수금|차용', text): return '가지급·가수금(확인 필요)'
    if t == 'NH카드대금' or re.search(r'카드대금|카드캐피탈|캐피탈', text): return '카드대금·캐피탈'
    if re.search(r'보험|융자|원리금|이자|할부|리스|보증|공제조합|공제회', text): return '보험·금융'
    if re.search(r'회계법인|세무법인|세무사|법무사|노무사', text): return '회계·법무 수수료'
    if t in ('통지수수료', '인증수수료', '통신료', '전기료') or re.search(r'KT통신|KT계좌|SK텔레콤|LG유플|한전|전기요금|수도|도시가스|우정사업|수수료', text): return '통신·공과금·수수료'
    if t not in CARD_TYPES:
        if dn in related: return '관계인 이체(확인 필요)'
        if CORP.search(d): return '업체입금(매출 추정)' if r['in'] else '업체지급(외주·자재 추정)'
        if PERSON.match(dn): return '개인입금(확인 필요)' if r['in'] else '개인이체(노무비 추정)'
        if re.search(r'판넬|철물|건재|자재|목재|설비|전기|조명|레미콘|타일|유리|창호|폐기물|렌탈|임대|중기|크레인', text): return '업체지급(외주·자재 추정)'
        return '이체 기타(확인 필요)'
    for cat, pat in RULES:
        if re.search(pat, text, re.I): return '카드·' + cat
    return '카드·기타'
def won(n): return f'{n:,}원'

def main():
    docs = [json.load(open(p, encoding='utf-8')) for p in sys.argv[1:]]
    holders = [re.sub(r'\(주\)|유한회사|주식회사|\s', '', d['info'].get('holder', '')) for d in docs]
    for d, holder in zip(docs, holders):
        rows = d['rows']
        self_names = [holder, '케이엘' if '케이엘' in holder else holder]
        other_names = [h for h in holders if h != holder] + (['호미건축'] if holder != '호미건축' else ['케이엘건설', '케이엘'])
        cnt_in = Counter(r['desc'].replace(' ','') for r in rows if r['in'] and PERSON.match(r['desc'].replace(' ','')))
        cnt_out = Counter(r['desc'].replace(' ','') for r in rows if r['out'] and PERSON.match(r['desc'].replace(' ','')))
        related = {n for n in set(cnt_in) | set(cnt_out) if cnt_in[n] + cnt_out[n] >= 5 and cnt_in[n] >= 2 and cnt_out[n] >= 2}
        for r in rows: r['cat'] = classify(r, self_names, other_names, related)
        month_in = defaultdict(int); month_out = defaultdict(int)
        cat_out = defaultdict(int); cat_in = defaultdict(int); cat_cnt = Counter()
        vend = defaultdict(lambda: defaultdict(int))
        labor_m = defaultdict(int); labor_people = defaultdict(set)
        for r in rows:
            m = r['date'][:7]
            month_in[m] += r['in']; month_out[m] += r['out']
            if r['out']: cat_out[r['cat']] += r['out']; vend[r['cat']][r['desc']] += r['out']
            if r['in']: cat_in[r['cat']] += r['in']
            cat_cnt[r['cat']] += 1
            if r['cat'] in ('개인이체(노무비 추정)', '급여') and r['out']:
                labor_m[m] += r['out']; labor_people[m].add(r['desc'])
        L = []
        info = d['info']
        L.append(f"# {info.get('holder')} 통장 분석 ({rows[0]['date']} ~ {rows[-1]['date']})\n")
        L.append(f"계좌 {info.get('account')} · 거래 {len(rows)}건 · 기초잔액(첫 거래 후) {won(rows[0]['balance'])} · 기말잔액 {won(rows[-1]['balance'])}")
        L.append(f"총입금 {won(sum(r['in'] for r in rows))} · 총출금 {won(sum(r['out'] for r in rows))}\n")
        L.append('## 월별 입출금\n\n| 월 | 입금 | 출금 | 순증감 | 급여+개인이체 | 인원 |\n|---|---:|---:|---:|---:|---:|')
        for m in sorted(set(month_in) | set(month_out)):
            L.append(f'| {m} | {month_in[m]:,} | {month_out[m]:,} | {month_in[m]-month_out[m]:,} | {labor_m[m]:,} | {len(labor_people[m])} |')
        L.append('\n## 출금 분류별 합계\n\n| 분류 | 금액 | 건수 | 주요 거래처 (상위 5) |\n|---|---:|---:|---|')
        for cat, amt in sorted(cat_out.items(), key=lambda x: -x[1]):
            top = ', '.join(f'{k} {v:,}' for k, v in sorted(vend[cat].items(), key=lambda x: -x[1])[:5])
            L.append(f'| {cat} | {amt:,} | {sum(1 for r in rows if r["cat"]==cat and r["out"])} | {top} |')
        L.append('\n## 입금 분류별 합계\n\n| 분류 | 금액 | 건수 |\n|---|---:|---:|')
        for cat, amt in sorted(cat_in.items(), key=lambda x: -x[1]):
            L.append(f'| {cat} | {amt:,} | {sum(1 for r in rows if r["cat"]==cat and r["in"])} |')
        L.append('\n## 입금 상위 30건 (매출·내부이체 확인용)\n\n| 날짜 | 금액 | 보낸 곳 | 메모 | 분류 |\n|---|---:|---|---|---|')
        for r in sorted([r for r in rows if r['in']], key=lambda r: -r['in'])[:30]:
            L.append(f"| {r['date']} | {r['in']:,} | {r['desc']} | {r['memo1'] or r['memo2']} | {r['cat']} |")
        L.append('\n## 상대 회사와의 이체 (호미건축 ↔ 케이엘건설)\n\n| 날짜 | 출금 | 입금 | 상대 | 메모 |\n|---|---:|---:|---|---|')
        for r in rows:
            if r['cat'] == '내부이체(상대회사)': L.append(f"| {r['date']} | {r['out']:,} | {r['in']:,} | {r['desc']} | {r['memo1'] or r['memo2']} |")
        L.append('\n## 세금·4대보험·공과금 납부 내역\n\n| 날짜 | 금액 | 내용 | 메모 |\n|---|---:|---|---|')
        for r in rows:
            if r['cat'] in ('세금', '4대보험') and r['out']: L.append(f"| {r['date']} | {r['out']:,} | {r['desc']} | {r['memo1'] or r['memo2']} |")
        L.append(f"\n## 관계인(양방향 반복 이체) 추정: {', '.join(sorted(related)) or '없음'}\n\n| 날짜 | 출금 | 입금 | 이름 | 메모 |\n|---|---:|---:|---|---|")
        for r in rows:
            if r['cat'] in ('관계인 이체(확인 필요)', '가지급·가수금(확인 필요)'): L.append(f"| {r['date']} | {r['out']:,} | {r['in']:,} | {r['desc']} | {r['memo1'] or r['memo2']} |")
        site_m = defaultdict(int); site_c = Counter()
        for r in rows:
            mm = (r['memo1'] or r['memo2']).replace(' ', '')
            if r['out'] and re.search(r'현장|부지|A동|펜션|팬션|곡성|여수|장흥|고흥|오산|석곡|인천|장풍|서화초', mm):
                key = re.sub(r'(현장|자재대|용역|운반비|식대|경비|\d+월)', '', mm) or mm
                site_m[key] += r['out']; site_c[key] += 1
        L.append('\n## 메모로 알 수 있는 현장별 지출 (메모 기준, 참고용)\n\n| 현장(메모) | 출금 | 건수 |\n|---|---:|---:|')
        for k, v in sorted(site_m.items(), key=lambda x: -x[1]): L.append(f'| {k} | {v:,} | {site_c[k]} |')
        L.append('\n## 개인 이체(노무비 추정)·급여 월별 수령인\n')
        for m in sorted(labor_people):
            names = sorted(labor_people[m])
            L.append(f"- **{m}** {labor_m[m]:,}원 · {len(names)}명: {', '.join(names)}")
        L.append('\n## 확인 필요 거래 상위 40건\n\n| 날짜 | 출금 | 입금 | 거래내용 | 거래기록사항 | 메모 |\n|---|---:|---:|---|---|---|')
        for r in sorted([r for r in rows if '확인 필요' in r['cat'] or r['cat'] == '카드·기타'], key=lambda r: -(r['out'] + r['in']))[:40]:
            L.append(f"| {r['date']} | {r['out']:,} | {r['in']:,} | {r['type']} | {r['desc']} | {r['memo1'] or r['memo2']} |")
        out = os.path.join(os.path.dirname(sys.argv[1]), f'분석_{holder}_{rows[0]["date"][:4]}.md')
        open(out, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
        # 분류 포함 CSV 재출력
        import csv
        with open(os.path.join(os.path.dirname(sys.argv[1]), f'{holder}_{rows[0]["date"][:4]}_분류.csv'), 'w', newline='', encoding='utf-8-sig') as f:
            w = csv.writer(f); w.writerow(['날짜', '시각', '출금', '입금', '잔액', '거래내용', '거래기록사항', '이체메모', '거래메모', '분류'])
            for r in rows: w.writerow([r['date'], r['time'], r['out'], r['in'], r['balance'], r['type'], r['desc'], r['memo1'], r['memo2'], r['cat']])
        print('\n'.join(L[:60])); print(f'... → {out}')

main()

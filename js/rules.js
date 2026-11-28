// 신고 기한 · 증빙 규칙
// 주의: 아래 기한은 일반적인 기준입니다. 실제 적용 전 세무사·노무사 또는 각 기관 안내로 확인하세요.
// 설정 화면에서 사업자 형태(개인/법인)에 따라 일부 항목이 달라집니다.

const RULES = {
  // 매월 반복 — "전월 분"에 대한 신고가 이번 달에 마감됩니다.
  monthly: [
    {
      id: 'withholding',
      title: '원천세 신고·납부',
      agency: '홈택스 (국세청)',
      day: 10,
      desc: '전월에 지급한 일용근로소득 등 원천세. 반기납부 승인 사업자는 1월·7월 10일만 신고.',
      needsWorkers: true,
    },
    {
      id: 'emp-report',
      title: '근로내용확인신고',
      agency: '고용·산재보험 토탈서비스 (근로복지공단)',
      day: 15,
      desc: '전월 일용근로자별 근무일수·임금 신고. 미신고·지연 시 근로자 1인당 과태료.',
      needsWorkers: true,
    },
    {
      id: 'retire-fund',
      title: '퇴직공제부금 신고·납부',
      agency: '건설근로자공제회',
      day: 15,
      desc: '퇴직공제 가입 공사의 전월 근로일수 신고 및 공제부금 납부.',
      needsRetireSite: true,
    },
    {
      id: 'daily-pay',
      title: '일용근로소득 지급명세서 제출',
      agency: '홈택스 (국세청)',
      day: 'last',
      desc: '전월 지급분 지급명세서. 미제출·지연 시 지급액의 0.25%(지연 0.125%) 가산세.',
      needsWorkers: true,
    },
  ],

  // 연간 고정 기한 — 사업자 형태별
  yearly(companyType) {
    const common = [];
    if (companyType === 'corporate') {
      return common.concat([
        { id: 'vat-q1', title: '부가가치세 신고·납부 (2기 확정)', agency: '홈택스', month: 1, day: 25 },
        { id: 'agm', title: '정기주주총회 개최·의사록 작성', agency: '회사 내부 (결산 후 3개월 내)', month: 3, day: 31, desc: '12월 결산 법인 기준. 임원 선임·중임이 있으면 주총 후 2주 내 등기.' },
        { id: 'corp-tax', title: '법인세 신고·납부 (12월 결산)', agency: '홈택스', month: 3, day: 31 },
        { id: 'vat-q2', title: '부가가치세 신고·납부 (1기 예정)', agency: '홈택스', month: 4, day: 25 },
        { id: 'vat-q3', title: '부가가치세 신고·납부 (1기 확정)', agency: '홈택스', month: 7, day: 25 },
        { id: 'vat-q4', title: '부가가치세 신고·납부 (2기 예정)', agency: '홈택스', month: 10, day: 25 },
      ]);
    }
    return common.concat([
      { id: 'vat-h2', title: '부가가치세 신고·납부 (2기 확정)', agency: '홈택스', month: 1, day: 25 },
      { id: 'vat-h1-pre', title: '부가가치세 예정고지 납부', agency: '홈택스', month: 4, day: 25 },
      { id: 'income-tax', title: '종합소득세 신고·납부', agency: '홈택스', month: 5, day: 31 },
      { id: 'vat-h1', title: '부가가치세 신고·납부 (1기 확정)', agency: '홈택스', month: 7, day: 25 },
      { id: 'vat-h2-pre', title: '부가가치세 예정고지 납부', agency: '홈택스', month: 10, day: 25 },
    ]);
  },

  // 법인 전용 — 임원 임기 만료 시 변경(중임)등기. 설정의 '최근 임원 등기일'과 '임기'로 계산.
  corporateTasks(company, toYMD_) {
    const out = [];
    if (company.type !== 'corporate' || !company.officerRegDate) return out;
    const term = Number(company.officerTerm) || 3;
    for (let n = 1; n <= 20; n++) {
      const expiry = addYears(company.officerRegDate, term * n);
      if (expiry > toYMD_) break;
      out.push({
        id: `officer-reg:${expiry}`,
        title: '임원 변경(중임)등기',
        agency: '관할 등기소 · 인터넷등기소(iros.go.kr)',
        due: addDays(expiry, 14),
        desc: `이사·감사 임기 만료일(${expiry}) 후 2주 이내 중임 또는 변경등기. 해태 시 대표이사 개인에게 과태료(상법 제635조, 최대 500만 원). 마지막 등기 후 5년간 등기가 없으면 해산간주 대상이 됩니다. 등기 완료 후 설정에서 '최근 임원 등기일'을 갱신하세요.`,
        sticky: true, // 오래 지났어도 완료 전까지 계속 표시
      });
    }
    return out;
  },

  // 공사(현장) 등록 시 자동으로 생기는 공사별 할 일
  siteTasks(site) {
    const tasks = [];
    const start = site.startDate || site.contractDate;
    const contract = site.contractDate || site.startDate;
    if (start) {
      tasks.push({
        id: 'insure-start',
        title: '산재·고용보험 보험관계 성립신고',
        agency: '근로복지공단',
        due: addDays(start, 14),
        desc: '공사 착공일로부터 14일 이내. 공사별로 따로 신고.',
      });
    }
    if (contract) {
      const amt = Number(site.contractAmount || 0);
      tasks.push({
        id: 'kiscon',
        title: '건설공사대장 통보 (KISCON)',
        agency: '건설산업지식정보시스템',
        due: addDays(contract, 30),
        desc: '도급계약 체결 후 30일 이내. 도급 1억 원 이상(하도급 4천만 원 이상) 공사가 대상.',
        optional: amt > 0 && amt < 100000000,
      });
    }
    if (site.retirementFund && start) {
      tasks.push({
        id: 'retire-join',
        title: '퇴직공제 가입 신고',
        agency: '건설근로자공제회',
        due: addDays(start, 14),
        desc: '퇴직공제 대상 공사는 착공 후 14일 이내 가입 신고.',
      });
    }
    if (site.endDate) {
      tasks.push({
        id: 'insure-end',
        title: '보험관계 소멸·확정 정산',
        agency: '근로복지공단',
        due: addDays(site.endDate, 14),
        desc: '공사 종료 후 14일 이내 소멸신고, 확정보험료 정산.',
      });
    }
    return tasks;
  },

  // 공휴일 (관공서의 공휴일에 관한 규정 + 대체공휴일). 음력 명절은 해마다 확인해 추가하세요.
  // 기한이 토·일·공휴일이면 다음 영업일까지 신고·납부할 수 있습니다(국세기본법 제5조 등).
  HOLIDAYS: {
    2026: ['01-01', '02-16', '02-17', '02-18', '03-01', '03-02', '05-05', '05-24', '05-25', '06-03', '06-06', '08-15', '08-17', '09-24', '09-25', '09-26', '10-03', '10-05', '10-09', '12-25'],
    // 2027 음력 명절(설·부처님오신날·추석)은 공식 발표 후 확인 필요
    2027: ['01-01', '02-05', '02-06', '02-07', '02-08', '03-01', '05-05', '05-13', '06-06', '08-15', '08-16', '09-14', '09-15', '09-16', '10-03', '10-04', '10-09', '12-25'],
  },
  isHoliday(ymd) {
    const y = Number(ymd.slice(0, 4));
    return (RULES.HOLIDAYS[y] || []).includes(ymd.slice(5));
  },
  // 토·일·공휴일이면 다음 영업일. 반환: { due, shifted, reason }
  toBusinessDay(ymd) {
    let d = ymd, reason = '';
    for (let i = 0; i < 10; i++) {
      const wd = new Date(d + 'T00:00:00').getDay();
      if (wd === 0 || wd === 6) { reason = reason || '주말'; d = addDays(d, 1); continue; }
      if (RULES.isHoliday(d)) { reason = reason || '공휴일'; d = addDays(d, 1); continue; }
      break;
    }
    return { due: d, shifted: d !== ymd, reason };
  },

  // 지출 증빙 판정
  PROOF_LABEL: {
    tax: '세금계산서',
    'tax-pending': '세금계산서 (받을 예정)',
    card: '카드',
    cash: '현금영수증',
    simple: '간이영수증',
    none: '증빙 없음',
  },
  QUALIFIED: ['tax', 'card', 'cash'],
  PROOF_THRESHOLD: 30000,
  checkExpense(exp) {
    const amt = Number(exp.amount || 0);
    const issues = [];
    if (!exp.proof || exp.proof === 'none') {
      issues.push({ level: 'bad', text: '증빙 없음 — 비용 인정 불가 위험' });
    } else if (exp.proof === 'tax-pending') {
      issues.push({ level: 'warn', text: '세금계산서 받으면 종류를 "세금계산서"로 바꾸세요' });
    } else if (!RULES.QUALIFIED.includes(exp.proof) && amt > RULES.PROOF_THRESHOLD) {
      issues.push({ level: 'bad', text: '3만 원 초과 간이영수증 — 적격증빙 미수취 가산세 2%' });
    }
    if (!exp.receiptId) {
      issues.push({ level: 'warn', text: '영수증 사진 없음' });
    }
    return issues;
  },

  EXPENSE_CATEGORIES: ['자재', '장비·임차', '외주·용역', '식대', '유류·교통', '소모품', '안전·보호구', '기타'],
  INCOME_TYPES: ['기성금', '선급금', '잔금', '기타'],
};

function addYears(ymd, n) {
  const d = new Date(ymd + 'T00:00:00');
  const m = d.getMonth(), day = d.getDate();
  d.setFullYear(d.getFullYear() + n);
  if (d.getMonth() !== m) d.setDate(0); // 2/29 → 2/28
  return toYMD(d);
}
function addDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toYMD(d);
}
function toYMD(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

window.RULES = RULES;
window.addDays = addDays;
window.addYears = addYears;
window.toYMD = toYMD;

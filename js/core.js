// 공통 계산 모듈 — 브라우저(앱)와 Node(CLI·서버)에서 같이 씁니다. 화면 코드 없음.
// ctx = { company, sites, workers, logs, done }  (모두 한 사업체 기준으로 걸러진 상태)
(function () {
  const g = typeof window !== 'undefined' ? window : globalThis;
  const R = () => g.RULES;

  const ym = (ymd) => (ymd || '').slice(0, 7);
  const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f ? f(x) : x) || 0), 0);
  const lastDayOf = (k) => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const shiftYM = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const daysBetween = (from, to) => Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000);
  const todayYMD = () => g.toYMD(new Date());
  const logLabor = (l) => sum(l.attendance || [], (a) => a.wage);
  const logExpense = (l) => sum(l.expenses || [], (e) => e.amount);
  const logIncome = (l) => sum(l.income || [], (i) => i.amount);
  const siteName = (ctx, id) => (ctx.sites.find((s) => s.id === id) || {}).name || '(현장 미지정)';
  const workerName = (ctx, id) => (ctx.workers.find((w) => w.id === id) || {}).name || '(삭제된 근로자)';
  const isDone = (ctx, key) => ctx.done.find((d) => d.id === key) || null;

  function computeDeadlines(ctx, fromYMD, toYMD_, today = todayYMD()) {
    const RULES = R();
    const c = ctx.company;
    const out = [];
    const hadWorkersIn = (k) => ctx.logs.some((l) => ym(l.date) === k && (l.attendance || []).length);
    const hadRetireSiteIn = (k) => ctx.logs.some((l) => ym(l.date) === k && (ctx.sites.find((s) => s.id === l.siteId) || {}).retirementFund);
    let k = ym(fromYMD);
    const endK = ym(toYMD_);
    while (k <= endK) {
      const prev = shiftYM(k, -1);
      for (const r of RULES.monthly) {
        const day = r.day === 'last' ? lastDayOf(k) : r.day;
        const due = `${k}-${String(day).padStart(2, '0')}`;
        let applies = true;
        if (r.needsWorkers) applies = hadWorkersIn(prev);
        if (r.needsRetireSite) applies = hadRetireSiteIn(prev);
        out.push({ key: `${c.id}:${r.id}:${k}`, title: r.title, agency: r.agency, due, desc: r.desc, sub: `${Number(prev.slice(5))}월분`, applies, kind: 'monthly' });
      }
      k = shiftYM(k, 1);
    }
    const y0 = Number(fromYMD.slice(0, 4)), y1 = Number(toYMD_.slice(0, 4));
    for (let y = y0; y <= y1; y++) {
      for (const r of RULES.yearly(c.type)) {
        const due = `${y}-${String(r.month).padStart(2, '0')}-${String(r.day).padStart(2, '0')}`;
        out.push({ key: `${c.id}:${r.id}:${y}`, title: r.title, agency: r.agency, due, desc: r.desc || '', applies: true, kind: 'yearly' });
      }
    }
    const corp = RULES.corporateTasks(c, toYMD_).map((t) => ({ key: `${c.id}:${t.id}`, title: t.title, agency: t.agency, due: t.due, desc: t.desc, applies: true, kind: 'corp', sticky: true }));
    const pastOpen = corp.filter((t) => t.due < fromYMD && !isDone(ctx, t.key));
    for (const t of corp) if (t.due >= fromYMD || t === pastOpen[pastOpen.length - 1]) out.push(t);
    for (const s of ctx.sites) {
      for (const t of RULES.siteTasks(s)) {
        out.push({ key: `${s.id}:${t.id}`, title: t.title, agency: t.agency, due: t.due, desc: t.desc, sub: s.name, applies: !t.optional, kind: 'site', siteId: s.id });
      }
    }
    for (const d of out) {
      const wd = new Date(d.due + 'T00:00:00').getDay();
      if (wd === 6 || wd === 0) { d.origDue = d.due; d.due = g.addDays(d.due, wd === 6 ? 2 : 1); d.shifted = true; }
    }
    return out.filter((d) => (d.sticky && d.due < fromYMD) || (d.due >= fromYMD && d.due <= toYMD_))
      .map((d) => Object.assign(d, { done: isDone(ctx, d.key), dday: daysBetween(today, d.due) }))
      .sort((a, b) => a.due.localeCompare(b.due));
  }

  function proofIssues(ctx, k) {
    const list = [];
    for (const l of ctx.logs) {
      if (ym(l.date) !== k) continue;
      for (const e of l.expenses || []) {
        const issues = R().checkExpense(e);
        if (issues.length) list.push({ log: l, exp: e, issues });
      }
    }
    return list;
  }

  function monthReport(ctx, k) {
    const logs = ctx.logs.filter((l) => ym(l.date) === k);
    const bySite = ctx.sites.map((s) => {
      const ls = logs.filter((l) => l.siteId === s.id);
      return { s, income: sum(ls, logIncome), labor: sum(ls, logLabor), exp: sum(ls, logExpense), days: ls.length };
    }).filter((r) => r.days > 0);
    const orphan = logs.filter((l) => !ctx.sites.some((s) => s.id === l.siteId));
    if (orphan.length) bySite.push({ s: { id: '', name: '(현장 미지정)' }, income: sum(orphan, logIncome), labor: sum(orphan, logLabor), exp: sum(orphan, logExpense), days: orphan.length });
    const tot = { income: sum(bySite, (r) => r.income), labor: sum(bySite, (r) => r.labor), exp: sum(bySite, (r) => r.exp) };
    const byWorker = {};
    for (const l of logs) for (const a of l.attendance || []) {
      const w = (byWorker[a.workerId] = byWorker[a.workerId] || { id: a.workerId, name: workerName(ctx, a.workerId), days: 0, wage: 0, dates: [], sites: [] });
      w.days++; w.wage += Number(a.wage) || 0; w.dates.push(l.date);
      const sn = siteName(ctx, l.siteId); if (!w.sites.includes(sn)) w.sites.push(sn);
    }
    const workers = Object.values(byWorker).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const expenses = logs.flatMap((l) => (l.expenses || []).map((e) => ({ l, e })));
    const taxPending = expenses.filter(({ e }) => e.proof === 'tax-pending');
    const invoiceMissing = logs.flatMap((l) => (l.income || []).filter((i) => !i.taxInvoice && Number(i.amount) > 0).map((i) => ({ l, i })));
    return { k, logs, bySite, tot, workers, expenses, taxPending, invoiceMissing, issues: proofIssues(ctx, k) };
  }

  // ── CSV 행 생성 ──
  function csvWorkers(ctx, k) {
    const rows = [['사업체', '귀속월', '이름', '생년월일', '연락처', '현장', '근무일수', '근무일', '임금합계']];
    const by = {};
    for (const l of ctx.logs.filter((x) => ym(x.date) === k)) for (const a of l.attendance || []) {
      const key = a.workerId + '|' + l.siteId;
      const w = (by[key] = by[key] || { wid: a.workerId, sid: l.siteId, days: 0, wage: 0, dates: [] });
      w.days++; w.wage += Number(a.wage) || 0; w.dates.push(l.date.slice(8));
    }
    for (const w of Object.values(by)) {
      const wk = ctx.workers.find((x) => x.id === w.wid) || {};
      rows.push([ctx.company.name, k, wk.name || '(삭제됨)', wk.birth || '', wk.phone || '', siteName(ctx, w.sid), w.days, w.dates.sort().join(' '), w.wage]);
    }
    return rows;
  }
  function csvAttendance(ctx, k) {
    const n = lastDayOf(k);
    const head = ['사업체', '귀속월', '이름', '생년월일'];
    for (let d = 1; d <= n; d++) head.push(String(d));
    head.push('근무일수', '임금합계');
    const rows = [head];
    const by = {};
    for (const l of ctx.logs.filter((x) => ym(x.date) === k)) for (const a of l.attendance || []) {
      const w = (by[a.workerId] = by[a.workerId] || { days: {}, wage: 0 });
      w.days[Number(l.date.slice(8))] = true; w.wage += Number(a.wage) || 0;
    }
    for (const [wid, w] of Object.entries(by)) {
      const wk = ctx.workers.find((x) => x.id === wid) || {};
      const r = [ctx.company.name, k, wk.name || '(삭제됨)', wk.birth || ''];
      for (let d = 1; d <= n; d++) r.push(w.days[d] ? 'O' : '');
      r.push(Object.keys(w.days).length, w.wage);
      rows.push(r);
    }
    return rows;
  }
  function csvExpenses(ctx, k) {
    const RULES = R();
    const rows = [['사업체', '날짜', '현장', '분류', '거래처', '금액', '증빙종류', '적격증빙', '영수증사진', '메모']];
    for (const l of ctx.logs.filter((x) => ym(x.date) === k)) for (const e of l.expenses || []) {
      rows.push([ctx.company.name, l.date, siteName(ctx, l.siteId), e.category, e.vendor, e.amount, RULES.PROOF_LABEL[e.proof] || '', RULES.QUALIFIED.includes(e.proof) ? 'O' : 'X', e.receiptId ? 'O' : 'X', e.memo]);
    }
    return rows;
  }
  function csvIncome(ctx, k) {
    const rows = [['사업체', '날짜', '현장', '구분', '금액', '세금계산서', '메모']];
    for (const l of ctx.logs.filter((x) => ym(x.date) === k)) for (const i of l.income || []) {
      rows.push([ctx.company.name, l.date, siteName(ctx, l.siteId), i.type, i.amount, i.taxInvoice ? 'O' : 'X', i.memo]);
    }
    return rows;
  }
  function toCSV(rows) {
    return '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  }

  g.CORE = { ym, sum, lastDayOf, shiftYM, daysBetween, logLabor, logExpense, logIncome, siteName, workerName, isDone,
    computeDeadlines, proofIssues, monthReport, csvWorkers, csvAttendance, csvExpenses, csvIncome, toCSV };
})();

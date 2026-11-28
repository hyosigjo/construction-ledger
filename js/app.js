/* 현장 관리장부 — 메인 앱 */
(function () {
  'use strict';

  // ───────────────────────── 상태 ─────────────────────────
  const S = { settings: null, sites: [], workers: [], logs: [], done: [], urls: {} };
  let D = null; // 편집 중인 임시 데이터(draft)

  const DEFAULT_SETTINGS = {
    id: 'settings',
    companies: [
      { id: 'c1', name: '사업체 1', type: 'individual', bizNo: '', note: '' },
      { id: 'c2', name: '사업체 2', type: 'individual', bizNo: '', note: '' },
    ],
    activeCompanyId: 'c1',
  };

  // ───────────────────────── 유틸 ─────────────────────────
  const $ = (sel, root = document) => root.querySelector(sel);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  const today = () => toYMD(new Date());
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (n) => (Number(n) || 0).toLocaleString('ko-KR') + '원';
  const num = (n) => (Number(n) || 0).toLocaleString('ko-KR');
  const ym = (ymd) => (ymd || '').slice(0, 7);
  const ymLabel = (k) => `${k.slice(0, 4)}년 ${Number(k.slice(5, 7))}월`;
  const dateLabel = (ymd) => {
    if (!ymd) return '';
    const d = new Date(ymd + 'T00:00:00');
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${w})`;
  };
  const daysUntil = (ymd) => Math.round((new Date(ymd + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 86400000);
  const lastDayOf = (k) => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const shiftYM = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f ? f(x) : x) || 0), 0);
  const cid = () => S.settings.activeCompanyId;
  const company = () => S.settings.companies.find((c) => c.id === cid()) || S.settings.companies[0];
  const mySites = () => S.sites.filter((s) => s.companyId === cid()).sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.name.localeCompare(b.name, 'ko'));
  const myWorkers = () => S.workers.filter((w) => w.companyId === cid()).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const myLogs = () => S.logs.filter((l) => l.companyId === cid()).sort((a, b) => b.date.localeCompare(a.date));
  const siteName = (id) => (S.sites.find((s) => s.id === id) || {}).name || '(현장 미지정)';
  const workerName = (id) => (S.workers.find((w) => w.id === id) || {}).name || '(삭제된 근로자)';
  const logLabor = (l) => sum(l.attendance || [], (a) => a.wage);
  const logExpense = (l) => sum(l.expenses || [], (e) => e.amount);
  const logIncome = (l) => sum(l.income || [], (i) => i.amount);

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
    o[keys[keys.length - 1]] = value;
  }

  // ───────────────────────── 데이터 로드/저장 ─────────────────────────
  async function load() {
    S.settings = (await db.get('meta', 'settings')) || null;
    if (!S.settings) { S.settings = DEFAULT_SETTINGS; await db.put('meta', S.settings); }
    S.sites = await db.all('sites');
    S.workers = await db.all('workers');
    S.logs = await db.all('logs');
    S.done = await db.all('done');
  }
  async function saveSettings() { await db.put('meta', S.settings); }
  async function receiptURL(id) {
    if (!id) return '';
    if (S.urls[id]) return S.urls[id];
    const r = await db.get('receipts', id);
    if (!r) return '';
    S.urls[id] = URL.createObjectURL(r.blob);
    return S.urls[id];
  }

  // ───────────────────────── 기한 계산 ─────────────────────────
  function hadWorkersIn(k) { return myLogs().some((l) => ym(l.date) === k && (l.attendance || []).length); }
  function hadRetireSiteIn(k) {
    return myLogs().some((l) => ym(l.date) === k && (S.sites.find((s) => s.id === l.siteId) || {}).retirementFund);
  }
  function isDone(key) { return S.done.find((d) => d.id === key); }

  function computeDeadlines(fromYMD, toYMD_) {
    const out = [];
    const c = company();
    // 월별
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
        out.push({ key: `${c.id}:${r.id}:${k}`, title: r.title, agency: r.agency, due, desc: r.desc,
          sub: `${Number(prev.slice(5))}월분`, applies, kind: 'monthly' });
      }
      k = shiftYM(k, 1);
    }
    // 연간
    const y0 = Number(fromYMD.slice(0, 4)), y1 = Number(toYMD_.slice(0, 4));
    for (let y = y0; y <= y1; y++) {
      for (const r of RULES.yearly(c.type)) {
        const due = `${y}-${String(r.month).padStart(2, '0')}-${String(r.day).padStart(2, '0')}`;
        out.push({ key: `${c.id}:${r.id}:${y}`, title: r.title, agency: r.agency, due, desc: r.desc || '', applies: true, kind: 'yearly' });
      }
    }
    // 법인 등기 (임기 만료 → 2주 내 등기). 지난 것도 완료 전까지는 가장 최근 1건을 계속 표시
    const corp = RULES.corporateTasks(c, toYMD_).map((t) => ({ key: `${c.id}:${t.id}`, title: t.title, agency: t.agency, due: t.due, desc: t.desc, applies: true, kind: 'corp', sticky: true }));
    const pastOpen = corp.filter((t) => t.due < fromYMD && !isDone(t.key));
    for (const t of corp) if (t.due >= fromYMD || t === pastOpen[pastOpen.length - 1]) out.push(t);
    // 공사별
    for (const s of mySites()) {
      for (const t of RULES.siteTasks(s)) {
        out.push({ key: `${s.id}:${t.id}`, title: t.title, agency: t.agency, due: t.due, desc: t.desc,
          sub: s.name, applies: !t.optional, kind: 'site', siteId: s.id });
      }
    }
    // 기한이 토·일이면 다음 월요일로 (국세기본법·민법의 기간 말일 공휴일 규정). 공휴일은 수동 확인 필요.
    for (const d of out) {
      const wd = new Date(d.due + 'T00:00:00').getDay();
      if (wd === 6 || wd === 0) { d.origDue = d.due; d.due = addDays(d.due, wd === 6 ? 2 : 1); d.shifted = true; }
    }
    return out.filter((d) => (d.sticky && d.due < fromYMD) || (d.due >= fromYMD && d.due <= toYMD_))
      .map((d) => Object.assign(d, { done: isDone(d.key) || null, dday: daysUntil(d.due) }))
      .sort((a, b) => a.due.localeCompare(b.due));
  }

  function proofIssuesForMonth(k) {
    const list = [];
    for (const l of myLogs()) {
      if (ym(l.date) !== k) continue;
      for (const e of l.expenses || []) {
        const issues = RULES.checkExpense(e);
        if (issues.length) list.push({ log: l, exp: e, issues });
      }
    }
    return list;
  }

  // ───────────────────────── 라우팅 ─────────────────────────
  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'home';
    const [view, id, extra] = h.split('/');
    return { view, id, extra };
  }
  function nav(path) { location.hash = '#/' + path; }

  function highlightNav(view) {
    const map = { home: 'home', logs: 'logs', log: 'logs', deadlines: 'deadlines', report: 'report', more: 'more', sites: 'more', site: 'more', workers: 'more', worker: 'more', settings: 'more' };
    document.querySelectorAll('#bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === map[view]));
  }

  function renderCompanySelect() {
    const sel = $('#companySelect');
    sel.innerHTML = S.settings.companies.map((c) => `<option value="${c.id}" ${c.id === cid() ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  }

  async function render() {
    const { view, id, extra } = route();
    highlightNav(view);
    renderCompanySelect();
    const app = $('#app');
    let html = '';
    switch (view) {
      case 'home': html = viewHome(); break;
      case 'logs': html = viewLogs(id); break;
      case 'log': html = viewLogEdit(id, extra); break;
      case 'sites': html = viewSites(); break;
      case 'site': html = viewSiteEdit(id); break;
      case 'workers': html = viewWorkers(); break;
      case 'worker': html = viewWorkerEdit(id); break;
      case 'report': html = viewReport(id); break;
      case 'deadlines': html = viewDeadlines(); break;
      case 'more': html = viewMore(); break;
      case 'settings': html = viewSettings(); break;
      default: html = viewHome();
    }
    app.innerHTML = html;
    window.scrollTo(0, 0);
    // 영수증 썸네일 비동기 로드
    for (const img of app.querySelectorAll('img[data-receipt]')) {
      receiptURL(img.dataset.receipt).then((u) => { if (u) img.src = u; });
    }
  }

  // ───────────────────────── 화면: 홈 ─────────────────────────
  function viewHome() {
    const t = today();
    const sites = mySites().filter((s) => s.status !== 'done');
    const logsToday = myLogs().filter((l) => l.date === t);
    const k = ym(t);
    const monthLogs = myLogs().filter((l) => ym(l.date) === k);
    const income = sum(monthLogs, logIncome), labor = sum(monthLogs, logLabor), exp = sum(monthLogs, logExpense);
    const dl = computeDeadlines(addDays(t, -30), addDays(t, 45)).filter((d) => !d.done && d.applies);
    const issues = proofIssuesForMonth(k);
    const bad = issues.filter((i) => i.issues.some((x) => x.level === 'bad')).length;

    return `
      <h1>${esc(company().name)} <span class="muted small">${dateLabel(t)}</span></h1>

      ${backupNotice()}
      <h2>오늘 일지 <span class="sub">${logsToday.length}/${sites.length} 현장 작성</span></h2>
      <div class="card">
        ${sites.length === 0 ? `<div class="empty">진행 중인 현장이 없습니다.<br><a href="#/site/new">현장 등록하기</a></div>` : ''}
        <div class="list">
        ${sites.map((s) => {
          const l = logsToday.find((x) => x.siteId === s.id);
          return `<div class="item">
            <div class="body"><div class="title">${esc(s.name)}</div>
              <div class="meta">${l ? `인원 ${(l.attendance || []).length}명 · 지출 ${won(logExpense(l))}` : '아직 작성 전'}</div></div>
            ${l ? `<a class="btn sm" href="#/log/${l.id}">수정</a>` : `<a class="btn sm primary" href="#/log/new/${s.id}">일지 쓰기</a>`}
          </div>`;
        }).join('')}
        </div>
      </div>

      <h2>다가오는 기한 <span class="sub"><a href="#/deadlines">전체 보기</a></span></h2>
      <div class="card">
        ${dl.length === 0 ? '<div class="empty">45일 안에 남은 기한이 없습니다.</div>' : ''}
        <div class="list">
        ${dl.slice(0, 6).map((d) => `<div class="item">
          <div class="body"><div class="title">${esc(d.title)}${d.sub ? ` <span class="muted small">· ${esc(d.sub)}</span>` : ''}</div>
            <div class="meta">${esc(d.agency)} · ${dateLabel(d.due)}</div></div>
          ${ddayBadge(d.dday)}
        </div>`).join('')}
        </div>
      </div>

      <h2>이달 요약 <span class="sub"><a href="#/report/${k}">집계 보기</a></span></h2>
      <div class="grid2">
        <div class="stat"><div class="label">매출(수금)</div><div class="value num">${won(income)}</div></div>
        <div class="stat"><div class="label">인건비</div><div class="value num">${won(labor)}</div></div>
        <div class="stat"><div class="label">지출</div><div class="value num">${won(exp)}</div></div>
        <div class="stat"><div class="label">증빙 문제</div><div class="value">${bad ? `<span class="badge bad">${bad}건 미비</span>` : `<span class="badge ok">이상 없음</span>`}
          ${issues.length - bad > 0 ? `<div class="muted small">확인 필요 ${issues.length - bad}건</div>` : ''}</div></div>
      </div>
    `;
  }

  // 신고 완료 후 접수증(신고필증) 사진 첨부 — 과태료 이의 제기 시 근거
  function doneProofRow(key, rec) {
    return `<div class="row" style="margin-top:8px;gap:8px;justify-content:flex-start">
      ${rec.receiptId ? `<img class="thumb" data-receipt="${rec.receiptId}" alt="접수증">` : ''}
      <label class="photo-btn">📎 ${rec.receiptId ? '접수증 변경' : '접수증 사진 보관'}<input type="file" accept="image/*" capture="environment" data-action="done-receipt" data-key="${key}"></label>
      <span class="muted small">${rec.doneAt ? '완료 ' + rec.doneAt.slice(0, 10) : ''}</span>
    </div>`;
  }

  function siteSummary(site) {
    const logs = myLogs().filter((l) => l.siteId === site.id);
    const income = sum(logs, logIncome), labor = sum(logs, logLabor), exp = sum(logs, logExpense);
    const cost = labor + exp, contract = Number(site.contractAmount) || 0;
    const margin = contract ? Math.round((contract - cost) / contract * 100) : null;
    const days = logs.length, workerDays = sum(logs, (l) => (l.attendance || []).length);
    const last = logs[0] ? logs[0].date : null;
    return { income, labor, exp, cost, contract, margin, days, workerDays, last };
  }

  function backupNotice() {
    const total = S.logs.length;
    if (total < 5) return '';
    const last = S.settings.lastBackupAt;
    const age = last ? daysUntil(last) * -1 : null;
    if (last && age < 30) return '';
    return `<div class="card" style="border-color:var(--warn);background:var(--warn-bg)"><div class="row">
      <div><div class="title">백업을 내려받아 두세요</div><div class="small">${last ? `마지막 백업 ${age}일 전` : '아직 한 번도 백업하지 않았습니다'} · 일지 ${total}건은 이 기기에만 있습니다.</div></div>
      <a class="btn sm" href="#/settings">백업</a></div></div>`;
  }

  function ddayBadge(n) {
    if (n < 0) return `<span class="badge bad">${-n}일 지남</span>`;
    if (n === 0) return `<span class="badge bad">오늘 마감</span>`;
    if (n <= 7) return `<span class="badge warn">D-${n}</span>`;
    return `<span class="badge muted">D-${n}</span>`;
  }

  // ───────────────────────── 화면: 일지 목록 ─────────────────────────
  function monthNav(k, base) {
    return `<div class="month-nav">
      <a class="btn" href="#/${base}/${shiftYM(k, -1)}">‹</a>
      <div class="cur">${ymLabel(k)}</div>
      <a class="btn" href="#/${base}/${shiftYM(k, 1)}">›</a>
    </div>`;
  }

  function viewLogs(k) {
    k = k || ym(today());
    const logs = myLogs().filter((l) => ym(l.date) === k);
    const groups = {};
    for (const l of logs) (groups[l.date] = groups[l.date] || []).push(l);
    const dates = Object.keys(groups).sort().reverse();
    return `
      <h1>현장 일지</h1>
      ${monthNav(k, 'logs')}
      ${logs.length === 0 ? '<div class="empty">이 달에는 작성된 일지가 없습니다.<br>오른쪽 아래 + 버튼으로 작성하세요.</div>' : ''}
      ${dates.map((d) => `
        <h2>${dateLabel(d)}</h2>
        ${groups[d].map((l) => {
          const issues = (l.expenses || []).flatMap((e) => RULES.checkExpense(e));
          const bad = issues.filter((i) => i.level === 'bad').length;
          return `<a class="card clickable" href="#/log/${l.id}" style="display:block">
            <div class="row"><div class="title">${esc(siteName(l.siteId))}</div>
              ${bad ? `<span class="badge bad">증빙 ${bad}건</span>` : ''}</div>
            <div class="muted small">${esc((l.work || '').slice(0, 60)) || '작업 내용 없음'}</div>
            <div class="row small" style="margin-top:6px">
              <span>인원 ${(l.attendance || []).length}명 · 인건비 ${won(logLabor(l))}</span>
              <span class="num">지출 ${won(logExpense(l))}${logIncome(l) ? ` · 수금 ${won(logIncome(l))}` : ''}</span>
            </div>
          </a>`;
        }).join('')}
      `).join('')}
      <button class="fab" data-action="new-log" aria-label="일지 작성">+</button>
    `;
  }

  // ───────────────────────── 화면: 일지 작성/수정 ─────────────────────────
  function newLog(siteId) {
    return { id: uid(), companyId: cid(), siteId: siteId || (mySites().filter((s) => s.status !== 'done')[0] || {}).id || '',
      date: today(), work: '', weather: '', attendance: [], expenses: [], income: [], memo: '' };
  }

  function viewLogEdit(id, siteId) {
    if (!D || D._kind !== 'log' || D.id !== id && !(id === 'new' && D._new)) {
      if (id === 'new') D = Object.assign(newLog(siteId), { _kind: 'log', _new: true });
      else {
        const l = S.logs.find((x) => x.id === id);
        if (!l) return '<div class="empty">일지를 찾을 수 없습니다.</div>';
        D = Object.assign(JSON.parse(JSON.stringify(l)), { _kind: 'log' });
      }
    }
    return renderLogForm();
  }

  function renderLogForm() {
    const sites = mySites();
    const workers = myWorkers();
    return `
      <h1>${D._new ? '일지 작성' : '일지 수정'}</h1>
      <div class="card">
        <div class="inline">
          <label class="field"><span>날짜</span><input type="date" data-bind="date" value="${D.date}"></label>
          <label class="field"><span>날씨</span>
            <select data-bind="weather">
              ${['', '맑음', '흐림', '비', '눈', '강풍'].map((w) => `<option value="${w}" ${D.weather === w ? 'selected' : ''}>${w || '선택'}</option>`).join('')}
            </select></label>
        </div>
        <label class="field"><span>현장</span>
          <select data-bind="siteId">
            <option value="">현장 선택</option>
            ${sites.map((s) => `<option value="${s.id}" ${D.siteId === s.id ? 'selected' : ''}>${esc(s.name)}${s.status === 'done' ? ' (완료)' : ''}</option>`).join('')}
          </select>
          ${sites.length === 0 ? '<div class="muted small" style="margin-top:6px">등록된 현장이 없습니다. <a href="#/site/new">현장 등록</a></div>' : ''}
        </label>
        <label class="field"><span>작업 내용</span><textarea data-bind="work" placeholder="예) 2층 벽체 철근 배근, 자재 반입">${esc(D.work)}</textarea></label>
      </div>

      <h2>출근 인원 <span class="sub" id="sumLabor">${D.attendance.length}명 · ${won(logLabor(D))}</span></h2>
      <div class="card">
        ${workers.length === 0 ? '<div class="muted small" style="margin-bottom:8px">등록된 근로자가 없습니다. 아래 버튼으로 바로 추가하세요.</div>' : ''}
        ${workers.map((w) => {
          const idx = D.attendance.findIndex((a) => a.workerId === w.id);
          const on = idx >= 0;
          return `<div class="worker-row">
            <input type="checkbox" data-action="toggle-worker" data-id="${w.id}" ${on ? 'checked' : ''}>
            <div><div>${esc(w.name)}</div><div class="muted small">${esc(w.trade || '')}</div></div>
            ${on ? `<input type="number" inputmode="numeric" data-bind="attendance.${idx}.wage" data-type="number" value="${D.attendance[idx].wage}" placeholder="일당">` : `<span class="muted small right">${won(w.dailyWage)}</span>`}
          </div>`;
        }).join('')}
        <div class="btn-row" style="margin-top:10px">
          <button class="btn ghost" data-action="copy-attendance">↩ 최근 일지 인원 불러오기</button>
          <button class="btn ghost" data-action="quick-worker">+ 근로자 바로 추가</button>
        </div>
      </div>

      <h2>지출 <span class="sub" id="sumExp">${won(logExpense(D))}</span></h2>
      <div class="card">
        ${D.expenses.map((e, i) => {
          const issues = RULES.checkExpense(e);
          return `<div class="exp-row">
            <div class="inline">
              <label class="field"><span>분류</span><select data-bind="expenses.${i}.category">
                ${RULES.EXPENSE_CATEGORIES.map((c) => `<option ${e.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
              <label class="field"><span>금액</span><input type="number" inputmode="numeric" data-bind="expenses.${i}.amount" data-type="number" value="${e.amount || ''}" placeholder="0"></label>
            </div>
            <div class="inline">
              <label class="field"><span>거래처</span><input type="text" data-bind="expenses.${i}.vendor" value="${esc(e.vendor)}" placeholder="상호"></label>
              <label class="field"><span>증빙 종류</span><select data-bind="expenses.${i}.proof">
                ${Object.entries(RULES.PROOF_LABEL).map(([v, l]) => `<option value="${v}" ${e.proof === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            </div>
            <label class="field"><span>메모</span><input type="text" data-bind="expenses.${i}.memo" value="${esc(e.memo)}" placeholder="품목, 용도 등"></label>
            <div class="row wrap">
              <div class="row" style="gap:8px">
                ${e.receiptId ? `<img class="thumb" data-receipt="${e.receiptId}" alt="영수증">` : ''}
                <label class="photo-btn">📷 ${e.receiptId ? '사진 변경' : '영수증 사진'}<input type="file" accept="image/*" capture="environment" data-action="receipt" data-idx="${i}"></label>
              </div>
              <button class="btn sm danger" data-action="del-expense" data-idx="${i}">삭제</button>
            </div>
            <div data-issues="${i}">${issueBadges(issues)}</div>
          </div>`;
        }).join('')}
        <button class="btn block ghost" data-action="add-expense">+ 지출 추가</button>
      </div>

      <h2>매출 · 수금 <span class="sub" id="sumInc">${won(logIncome(D))}</span></h2>
      <div class="card">
        ${D.income.map((inc, i) => `<div class="exp-row">
          <div class="inline">
            <label class="field"><span>구분</span><select data-bind="income.${i}.type">
              ${RULES.INCOME_TYPES.map((c) => `<option ${inc.type === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field"><span>금액</span><input type="number" inputmode="numeric" data-bind="income.${i}.amount" data-type="number" value="${inc.amount || ''}" placeholder="0"></label>
          </div>
          <label class="field"><span>메모</span><input type="text" data-bind="income.${i}.memo" value="${esc(inc.memo)}" placeholder="발주처, 회차 등"></label>
          <div class="row">
            <label class="check"><input type="checkbox" data-bind="income.${i}.taxInvoice" data-type="bool" ${inc.taxInvoice ? 'checked' : ''}> 세금계산서 발행함</label>
            <button class="btn sm danger" data-action="del-income" data-idx="${i}">삭제</button>
          </div>
        </div>`).join('')}
        <button class="btn block ghost" data-action="add-income">+ 매출·수금 추가</button>
      </div>

      <div class="card"><label class="field"><span>메모</span><textarea data-bind="memo" placeholder="특이사항, 민원, 안전 관련 등">${esc(D.memo)}</textarea></label></div>

      <div class="btn-row">
        ${D._new ? '' : '<button class="btn danger" data-action="del-log">삭제</button>'}
        <button class="btn" data-action="cancel">취소</button>
        <button class="btn primary" data-action="save-log">저장</button>
      </div>
    `;
  }

  function issueBadges(issues) {
    return issues.map((x) => `<div style="margin-top:8px"><span class="badge ${x.level}">${x.text}</span></div>`).join('');
  }
  // 입력 중 합계·증빙 배지만 제자리에서 갱신 (전체 다시 그리지 않음)
  function afterBind(path) {
    if (!D || D._kind !== 'log') return;
    const set = (id, t) => { const n = document.getElementById(id); if (n) n.textContent = t; };
    set('sumLabor', `${D.attendance.length}명 · ${won(logLabor(D))}`);
    set('sumExp', won(logExpense(D)));
    set('sumInc', won(logIncome(D)));
    const m = path.match(/^expenses\.(\d+)\./);
    if (m) { const n = document.querySelector(`[data-issues="${m[1]}"]`); if (n) n.innerHTML = issueBadges(RULES.checkExpense(D.expenses[Number(m[1])])); }
  }

  // ───────────────────────── 화면: 현장 ─────────────────────────
  function viewSites() {
    const sites = mySites();
    const k = ym(today());
    return `
      <h1>현장 (공사)</h1>
      ${sites.length === 0 ? '<div class="empty">등록된 현장이 없습니다.</div>' : ''}
      ${sites.map((s) => {
        const logs = myLogs().filter((l) => l.siteId === s.id);
        const mlogs = logs.filter((l) => ym(l.date) === k);
        const tasks = RULES.siteTasks(s).filter((t) => !t.optional && !isDone(`${s.id}:${t.id}`));
        return `<a class="card clickable" href="#/site/${s.id}" style="display:block">
          <div class="row"><div class="title">${esc(s.name)}</div>
            <span class="badge ${s.status === 'done' ? 'muted' : 'ok'}">${s.status === 'done' ? '완료' : '진행 중'}</span></div>
          <div class="muted small">${esc(s.client || '발주처 미입력')} · 계약 ${won(s.contractAmount)}</div>
          <div class="row small" style="margin-top:6px">
            <span>이달 비용 ${won(sum(mlogs, (l) => logLabor(l) + logExpense(l)))}</span>
            <span>누적 수금 ${won(sum(logs, logIncome))}</span>
          </div>
          ${(() => { const sm = siteSummary(s); return sm.contract ? `<div class="row small muted" style="margin-top:2px"><span>누적 비용 ${won(sm.cost)}</span><span>계약 대비 ${Math.round(sm.cost / sm.contract * 100)}% 사용</span></div>` : ''; })()}
          ${tasks.length ? `<div style="margin-top:6px"><span class="badge warn">신고 할 일 ${tasks.length}건</span></div>` : ''}
        </a>`;
      }).join('')}
      <button class="fab" data-action="new-site" aria-label="현장 등록">+</button>
    `;
  }

  function viewSiteEdit(id) {
    if (!D || D._kind !== 'site' || (D.id !== id && !(id === 'new' && D._new))) {
      if (id === 'new') D = { _kind: 'site', _new: true, id: uid(), companyId: cid(), name: '', client: '', contractAmount: '', contractDate: '', startDate: today(), endDate: '', retirementFund: false, status: 'active', note: '' };
      else {
        const s = S.sites.find((x) => x.id === id);
        if (!s) return '<div class="empty">현장을 찾을 수 없습니다.</div>';
        D = Object.assign(JSON.parse(JSON.stringify(s)), { _kind: 'site' });
      }
    }
    const tasks = D._new ? [] : RULES.siteTasks(D);
    const sm = D._new ? null : siteSummary(D);
    return `
      <h1>${D._new ? '현장 등록' : '현장 정보'}</h1>
      ${sm && sm.days ? `
      <h2>누적 손익 <span class="sub">일지 ${sm.days}일 · 연인원 ${sm.workerDays}명${sm.last ? ' · 최근 ' + dateLabel(sm.last) : ''}</span></h2>
      <div class="grid2">
        <div class="stat"><div class="label">계약금액</div><div class="value num">${won(sm.contract)}</div></div>
        <div class="stat"><div class="label">누적 수금</div><div class="value num">${won(sm.income)}</div><div class="muted small">미수금 ${won(Math.max(0, sm.contract - sm.income))}</div></div>
        <div class="stat"><div class="label">누적 비용</div><div class="value num">${won(sm.cost)}</div><div class="muted small">인건비 ${won(sm.labor)} · 지출 ${won(sm.exp)}</div></div>
        <div class="stat"><div class="label">계약 대비 남는 돈</div><div class="value num" style="color:${sm.contract - sm.cost < 0 ? 'var(--bad)' : 'var(--ok)'}">${won(sm.contract - sm.cost)}</div>
          <div class="muted small">${sm.margin === null ? '계약금액을 입력하세요' : `이익률 ${sm.margin}%`}</div></div>
      </div>
      ${sm.contract && sm.cost > sm.contract * 0.9 ? '<div class="notice" style="margin-top:8px"><span class="badge bad">주의</span> 비용이 계약금액의 90%를 넘었습니다.</div>' : ''}
      ` : ''}
      <div class="card">
        <label class="field"><span>현장명 *</span><input type="text" data-bind="name" value="${esc(D.name)}" placeholder="예) ○○아파트 외벽 보수"></label>
        <label class="field"><span>발주처 (원도급사)</span><input type="text" data-bind="client" value="${esc(D.client)}"></label>
        <label class="field"><span>계약금액 (원)</span><input type="number" inputmode="numeric" data-bind="contractAmount" data-type="number" value="${D.contractAmount || ''}"></label>
        <div class="inline">
          <label class="field"><span>계약일</span><input type="date" data-bind="contractDate" value="${D.contractDate}"></label>
          <label class="field"><span>착공일</span><input type="date" data-bind="startDate" value="${D.startDate}"></label>
        </div>
        <div class="inline">
          <label class="field"><span>준공(예정)일</span><input type="date" data-bind="endDate" value="${D.endDate}"></label>
          <label class="field"><span>상태</span><select data-bind="status">
            <option value="active" ${D.status === 'active' ? 'selected' : ''}>진행 중</option>
            <option value="done" ${D.status === 'done' ? 'selected' : ''}>완료</option></select></label>
        </div>
        <label class="check"><input type="checkbox" data-bind="retirementFund" data-type="bool" ${D.retirementFund ? 'checked' : ''}> 건설근로자 퇴직공제 대상 공사</label>
        <label class="field" style="margin-top:10px"><span>메모</span><textarea data-bind="note">${esc(D.note)}</textarea></label>
      </div>

      ${tasks.length ? `<h2>이 공사의 신고 할 일</h2>
      <div class="card"><div class="list">
        ${tasks.map((t) => { const key = `${D.id}:${t.id}`; const rec = isDone(key); const done = !!rec; return `<div class="item ${done ? 'done' : ''}">
          <input type="checkbox" data-action="toggle-done" data-key="${key}" ${done ? 'checked' : ''}>
          <div class="body"><div class="title">${esc(t.title)}${t.optional ? ' <span class="badge muted">대상 확인</span>' : ''}</div>
            <div class="meta">${esc(t.agency)} · 기한 ${dateLabel(t.due)} ${!done ? ddayBadge(daysUntil(t.due)) : ''}</div>
            <div class="desc">${esc(t.desc)}</div>
            ${done ? doneProofRow(key, rec) : ''}</div>
        </div>`; }).join('')}
      </div></div>` : (D._new ? '<div class="notice">저장하면 착공일·계약일 기준으로 산재·고용보험 성립신고, 건설공사대장 통보 등 공사별 신고 기한이 자동으로 생성됩니다.</div>' : '')}

      <div class="btn-row">
        ${D._new ? '' : '<button class="btn danger" data-action="del-site">삭제</button>'}
        <button class="btn" data-action="cancel">취소</button>
        <button class="btn primary" data-action="save-site">저장</button>
      </div>
    `;
  }

  // ───────────────────────── 화면: 근로자 ─────────────────────────
  function viewWorkers() {
    const ws = myWorkers();
    const k = ym(today());
    return `
      <h1>근로자 명부</h1>
      <div class="notice" style="margin-bottom:12px">주민등록번호는 이 앱에 저장하지 않습니다. 신고 시 필요한 번호는 세무사·노무사 또는 별도 보관 자료와 대조해 사용하세요.</div>
      ${ws.length === 0 ? '<div class="empty">등록된 근로자가 없습니다.</div>' : ''}
      ${ws.map((w) => {
        const days = myLogs().filter((l) => ym(l.date) === k && (l.attendance || []).some((a) => a.workerId === w.id)).length;
        return `<a class="card clickable" href="#/worker/${w.id}" style="display:block">
          <div class="row"><div class="title">${esc(w.name)} <span class="muted small">${esc(w.trade || '')}</span></div><span class="num">${won(w.dailyWage)}</span></div>
          <div class="muted small">${esc(w.phone || '')} · 이달 ${days}일 출근</div>
        </a>`;
      }).join('')}
      <button class="fab" data-action="new-worker" aria-label="근로자 등록">+</button>
    `;
  }

  function viewWorkerEdit(id) {
    if (!D || D._kind !== 'worker' || (D.id !== id && !(id === 'new' && D._new))) {
      if (id === 'new') D = { _kind: 'worker', _new: true, id: uid(), companyId: cid(), name: '', phone: '', trade: '', dailyWage: '', birth: '', note: '' };
      else {
        const w = S.workers.find((x) => x.id === id);
        if (!w) return '<div class="empty">근로자를 찾을 수 없습니다.</div>';
        D = Object.assign(JSON.parse(JSON.stringify(w)), { _kind: 'worker' });
      }
    }
    return `
      <h1>${D._new ? '근로자 등록' : '근로자 정보'}</h1>
      <div class="card">
        <label class="field"><span>이름 *</span><input type="text" data-bind="name" value="${esc(D.name)}"></label>
        <div class="inline">
          <label class="field"><span>직종</span><input type="text" data-bind="trade" value="${esc(D.trade)}" placeholder="예) 형틀, 철근, 보통인부"></label>
          <label class="field"><span>기본 일당 (원)</span><input type="number" inputmode="numeric" data-bind="dailyWage" data-type="number" value="${D.dailyWage || ''}"></label>
        </div>
        <div class="inline">
          <label class="field"><span>연락처</span><input type="tel" data-bind="phone" value="${esc(D.phone)}"></label>
          <label class="field"><span>생년월일 (선택)</span><input type="date" data-bind="birth" value="${D.birth || ''}"></label>
        </div>
        <label class="field"><span>메모</span><textarea data-bind="note" placeholder="외국인 여부, 안전교육 이수 등">${esc(D.note)}</textarea></label>
      </div>
      <div class="btn-row">
        ${D._new ? '' : '<button class="btn danger" data-action="del-worker">삭제</button>'}
        <button class="btn" data-action="cancel">취소</button>
        <button class="btn primary" data-action="save-worker">저장</button>
      </div>
    `;
  }

  // ───────────────────────── 화면: 집계 ─────────────────────────
  function viewReport(k) {
    k = k || ym(today());
    const logs = myLogs().filter((l) => ym(l.date) === k);
    const sites = mySites();
    // 현장별
    const bySite = sites.map((s) => {
      const ls = logs.filter((l) => l.siteId === s.id);
      return { s, income: sum(ls, logIncome), labor: sum(ls, logLabor), exp: sum(ls, logExpense), days: ls.length };
    }).filter((r) => r.days > 0);
    const tot = { income: sum(bySite, (r) => r.income), labor: sum(bySite, (r) => r.labor), exp: sum(bySite, (r) => r.exp) };
    // 근로자별
    const byWorker = {};
    for (const l of logs) for (const a of l.attendance || []) {
      const w = (byWorker[a.workerId] = byWorker[a.workerId] || { id: a.workerId, days: 0, wage: 0, dates: [], sites: new Set() });
      w.days++; w.wage += Number(a.wage) || 0; w.dates.push(l.date); w.sites.add(siteName(l.siteId));
    }
    const workers = Object.values(byWorker).sort((a, b) => workerName(a.id).localeCompare(workerName(b.id), 'ko'));
    // 증빙
    const issues = proofIssuesForMonth(k);
    const expenses = logs.flatMap((l) => (l.expenses || []).map((e) => ({ l, e })));
    const taxPending = expenses.filter(({ e }) => e.proof === 'tax-pending');
    const invoiceMissing = logs.flatMap((l) => (l.income || []).filter((i) => !i.taxInvoice && Number(i.amount) > 0).map((i) => ({ l, i })));

    return `
      <h1>월별 집계</h1>
      <div class="print-only"><strong>${esc(company().name)}</strong> · ${ymLabel(k)} 집계 · 출력일 ${today()}</div>
      ${monthNav(k, 'report')}
      <div class="btn-row no-print" style="margin:0 0 14px">
        <button class="btn" data-action="print">🖨 인쇄 · PDF 저장</button>
        <button class="btn" data-action="zip-receipts" data-k="${k}">🧾 영수증 사진 묶음</button>
      </div>

      <h2>현장별 매출·비용</h2>
      <div class="card table-wrap">
        ${bySite.length === 0 ? '<div class="empty">이 달 기록이 없습니다.</div>' : `
        <div class="muted small" style="margin-bottom:6px">단위: 원</div>
        <table><thead><tr><th>현장</th><th class="num">수금</th><th class="num">인건비</th><th class="num">지출</th><th class="num">차액</th></tr></thead>
        <tbody>${bySite.map((r) => `<tr><td>${esc(r.s.name)}<div class="muted small">${r.days}일</div></td><td class="num">${num(r.income)}</td><td class="num">${num(r.labor)}</td><td class="num">${num(r.exp)}</td><td class="num">${num(r.income - r.labor - r.exp)}</td></tr>`).join('')}
        <tr><th>합계</th><th class="num">${num(tot.income)}</th><th class="num">${num(tot.labor)}</th><th class="num">${num(tot.exp)}</th><th class="num">${num(tot.income - tot.labor - tot.exp)}</th></tr></tbody></table>`}
      </div>

      <h2>근로자별 근무 <span class="sub">근로내용확인신고·지급명세서용</span></h2>
      <div class="card table-wrap">
        ${workers.length === 0 ? '<div class="empty">출근 기록이 없습니다.</div>' : `
        <table><thead><tr><th>이름</th><th class="num">일수</th><th class="num">임금(원)</th><th>현장</th></tr></thead>
        <tbody>${workers.map((w) => `<tr><td>${esc(workerName(w.id))}</td><td class="num">${w.days}</td><td class="num">${num(w.wage)}</td><td class="small" style="white-space:normal">${esc([...w.sites].join(', '))}</td></tr>`).join('')}</tbody></table>
        <button class="btn block" style="margin-top:12px" data-action="csv-workers" data-k="${k}">근로자 근무내역 엑셀(CSV) 내려받기</button>
        <button class="btn block" style="margin-top:8px" data-action="csv-attendance" data-k="${k}">월 출근부 (근로자 × 날짜) 내려받기</button>`}
      </div>

      <h2>증빙 점검 <span class="sub">${issues.length ? `${issues.length}건 확인 필요` : '이상 없음'}</span></h2>
      <div class="card">
        ${issues.length === 0 ? '<div class="empty">모든 지출에 증빙이 있습니다.</div>' : `<div class="list">
        ${issues.map(({ log, exp, issues: is }) => `<a class="item" href="#/log/${log.id}" style="color:inherit">
          <div class="body"><div class="title">${dateLabel(log.date)} · ${esc(exp.vendor || exp.category)} <span class="num">${won(exp.amount)}</span></div>
            <div class="meta">${esc(siteName(log.siteId))} · ${RULES.PROOF_LABEL[exp.proof] || '증빙 없음'}</div>
            <div style="margin-top:4px">${is.map((x) => `<span class="badge ${x.level}">${x.text}</span> `).join('')}</div></div>
        </a>`).join('')}</div>`}
      </div>

      <h2>세금계산서 확인 <span class="sub">${taxPending.length + invoiceMissing.length ? `${taxPending.length + invoiceMissing.length}건` : '이상 없음'}</span></h2>
      <div class="card">
        ${taxPending.length === 0 && invoiceMissing.length === 0 ? '<div class="empty">받을 세금계산서와 발행할 세금계산서가 모두 처리되었습니다.</div>' : ''}
        ${taxPending.length ? `<div class="muted small" style="margin-bottom:6px">받아야 할 세금계산서 (매입)</div><div class="list">
          ${taxPending.map(({ l, e }) => `<a class="item" href="#/log/${l.id}" style="color:inherit"><div class="body"><div class="title">${esc(e.vendor || e.category)} <span class="num">${won(e.amount)}</span></div><div class="meta">${dateLabel(l.date)} · ${esc(siteName(l.siteId))}</div></div><span class="badge warn">수취 대기</span></a>`).join('')}
        </div>` : ''}
        ${invoiceMissing.length ? `<div class="muted small" style="margin:12px 0 6px">발행하지 않은 세금계산서 (매출)</div><div class="list">
          ${invoiceMissing.map(({ l, i }) => `<a class="item" href="#/log/${l.id}" style="color:inherit"><div class="body"><div class="title">${esc(i.type)} <span class="num">${won(i.amount)}</span></div><div class="meta">${dateLabel(l.date)} · ${esc(siteName(l.siteId))}${i.memo ? ' · ' + esc(i.memo) : ''}</div></div><span class="badge warn">미발행</span></a>`).join('')}
        </div>` : ''}
      </div>

      <h2>지출 내역 <span class="sub">${expenses.length}건</span></h2>
      <div class="card">
        ${expenses.length === 0 ? '<div class="empty">지출 기록이 없습니다.</div>' : `
        <button class="btn block" data-action="csv-expenses" data-k="${k}">지출 내역 엑셀(CSV) 내려받기</button>
        <button class="btn block" style="margin-top:8px" data-action="csv-income" data-k="${k}">매출·수금 내역 엑셀(CSV) 내려받기</button>`}
      </div>
      <div class="notice">세무사에게는 위 CSV 파일 3개와 영수증 사진을 함께 전달하면 됩니다. 영수증 사진은 설정 &gt; 전체 백업에 포함됩니다.</div>
    `;
  }

  // ───────────────────────── 화면: 기한 ─────────────────────────
  function viewDeadlines() {
    const t = today();
    const dl = computeDeadlines(addDays(t, -40), addDays(t, 120));
    const groups = {};
    for (const d of dl) (groups[ym(d.due)] = groups[ym(d.due)] || []).push(d);
    return `
      <h1>신고 기한</h1>
      <div class="card stack">
        <div class="small">휴대폰 캘린더에 넣어두면 앱을 열지 않아도 7일 전·하루 전에 알림이 옵니다. 파일을 열면 캘린더 앱이 추가 여부를 묻습니다.</div>
        <button class="btn block primary" data-action="ics-deadlines">📅 신고 기한 12개월치 캘린더에 넣기</button>
        <button class="btn block" data-action="ics-daily">⏰ 매일 저녁 6시 "일지 작성" 알림 넣기</button>
      </div>
      <div class="notice" style="margin-bottom:12px">${esc(company().name)} (${company().type === 'corporate' ? '법인' : '개인'}사업자) 기준입니다. 기한은 일반 기준이며, 실제 적용은 세무사·노무사와 확인하세요. 설정에서 사업자 형태를 바꿀 수 있습니다.</div>
      ${Object.keys(groups).sort().map((k) => `
        <h2>${ymLabel(k)}</h2>
        <div class="card"><div class="list">
          ${groups[k].map((d) => `<div class="item ${d.done ? 'done' : ''}">
            <input type="checkbox" data-action="toggle-done" data-key="${d.key}" ${d.done ? 'checked' : ''}>
            <div class="body">
              <div class="title">${esc(d.title)}${d.sub ? ` <span class="muted small">· ${esc(d.sub)}</span>` : ''}
                ${!d.applies ? ' <span class="badge muted">해당 없음</span>' : ''}</div>
              <div class="meta">${esc(d.agency)} · ${d.due.slice(0, 4)}년 ${dateLabel(d.due)}${d.shifted ? ' <span class="badge muted">주말→영업일</span>' : ''} ${!d.done && d.applies ? ddayBadge(d.dday) : ''}</div>
              ${d.desc ? `<div class="desc">${esc(d.desc)}</div>` : ''}
              ${d.done ? doneProofRow(d.key, d.done) : ''}
            </div>
          </div>`).join('')}
        </div></div>
      `).join('')}
    `;
  }

  // ───────────────────────── 화면: 더보기 / 설정 ─────────────────────────
  function viewMore() {
    return `
      <h1>더보기</h1>
      <div class="menu"><div class="card">
        <a href="#/sites">🏗️ 현장 (공사) 관리 <span class="muted">${mySites().length}</span></a>
        <a href="#/workers">👷 근로자 명부 <span class="muted">${myWorkers().length}</span></a>
        <a href="#/settings">⚙️ 사업체 설정 · 백업</a>
      </div></div>
    `;
  }

  function viewSettings() {
    return `
      <h1>설정</h1>
      <h2>사업체</h2>
      ${S.settings.companies.map((c, i) => `<div class="card">
        <label class="field"><span>사업체명</span><input type="text" data-setting="companies.${i}.name" value="${esc(c.name)}"></label>
        <div class="inline">
          <label class="field"><span>형태</span><select data-setting="companies.${i}.type">
            <option value="individual" ${c.type === 'individual' ? 'selected' : ''}>개인사업자</option>
            <option value="corporate" ${c.type === 'corporate' ? 'selected' : ''}>법인</option></select></label>
          <label class="field"><span>사업자등록번호</span><input type="text" inputmode="numeric" data-setting="companies.${i}.bizNo" value="${esc(c.bizNo)}"></label>
        </div>
        ${c.type === 'corporate' ? `<div class="inline">
          <label class="field"><span>최근 임원 등기일 (설립일 또는 마지막 중임등기일)</span><input type="date" data-setting="companies.${i}.officerRegDate" value="${esc(c.officerRegDate || '')}"></label>
          <label class="field"><span>임원 임기 (년, 보통 3)</span><input type="number" inputmode="numeric" min="1" max="10" data-setting="companies.${i}.officerTerm" value="${esc(c.officerTerm || 3)}"></label>
        </div>
        <div class="notice" style="margin-bottom:12px">이사·감사 임기가 끝나면 2주 안에 중임(변경)등기를 해야 하며, 빠지면 대표이사 개인에게 과태료가 나옵니다. 등기부등본의 임원 '취임일/중임일' 중 가장 최근 날짜를 넣으세요. 등기를 마치면 이 날짜를 갱신하세요.</div>` : ''}
        <label class="field"><span>메모 (업종, 세무사 연락처 등)</span><input type="text" data-setting="companies.${i}.note" value="${esc(c.note)}"></label>
      </div>`).join('')}
      <button class="btn block ghost" data-action="add-company">+ 사업체 추가</button>

      <h2>데이터 백업</h2>
      <div class="card stack">
        <div class="muted small">모든 데이터는 이 기기의 브라우저 안에만 저장됩니다. 기기를 바꾸거나 브라우저 데이터를 지우면 사라지므로 정기적으로 백업 파일을 내려받아 보관하세요.</div>
        <button class="btn block" data-action="backup">전체 백업 내려받기 (영수증 사진 포함)</button>
        <label class="btn block">백업 파일 불러오기<input type="file" accept="application/json" data-action="restore" style="display:none"></label>
        <button class="btn block danger" data-action="wipe">모든 데이터 삭제</button>
      </div>
      <div class="notice">현재 기기 저장 사용량: <span id="usage">계산 중…</span></div>
    `;
  }

  // ───────────────────────── 동작 처리 ─────────────────────────
  async function persistDone(key, on) {
    const prev = isDone(key);
    if (on) { const rec = { id: key, doneAt: new Date().toISOString() }; await db.put('done', rec); S.done = S.done.filter((d) => d.id !== key).concat(rec); }
    else {
      if (prev && prev.receiptId && !confirm('완료를 해제하면 보관한 접수증 사진도 삭제됩니다. 계속할까요?')) return;
      if (prev && prev.receiptId) await db.del('receipts', prev.receiptId);
      await db.del('done', key); S.done = S.done.filter((d) => d.id !== key);
    }
  }

  // ── 캘린더(.ics) 생성 ──
  function icsEscape(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  function icsFold(line) { const out = []; let i = 0; while (i < line.length) { out.push((i ? ' ' : '') + line.slice(i, i + 70)); i += 70; } return out.join('\r\n'); }
  function icsWrap(events, name) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//현장 관리장부//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEscape(name)}`];
    for (const e of events) {
      lines.push('BEGIN:VEVENT', `UID:${e.uid}@ledger`, `DTSTAMP:${stamp}`);
      if (e.allDay) lines.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(e.date, 1).replace(/-/g, '')}`);
      else lines.push(`DTSTART:${e.date.replace(/-/g, '')}T${e.time}00`, `DTEND:${e.date.replace(/-/g, '')}T${e.timeEnd}00`);
      if (e.rrule) lines.push(`RRULE:${e.rrule}`);
      lines.push(`SUMMARY:${icsEscape(e.summary)}`);
      if (e.desc) lines.push(`DESCRIPTION:${icsEscape(e.desc)}`);
      for (const a of e.alarms || []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(e.summary)}`, `TRIGGER:${a}`, 'END:VALARM');
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }
  function icsDeadlines() {
    const t = today();
    const c = company();
    // 12개월치. 월별 항목은 미래 기록이 없어도 모두 포함(알림 목적)
    const dl = computeDeadlines(t, addDays(t, 365)).filter((d) => !d.done && (d.kind !== 'site' || d.applies));
    const events = dl.map((d) => ({
      uid: d.key.replace(/[^\w.-]/g, '_'), allDay: true, date: d.due,
      summary: `[신고] ${d.title}${d.sub ? ' · ' + d.sub : ''} (${c.name})`,
      desc: `${d.agency}\n${d.desc || ''}\n\n현장 관리장부에서 생성`,
      alarms: ['-P6DT15H', '-PT15H'], // 7일 전 09:00, 전날 09:00
    }));
    downloadText(`신고기한_${c.name}_${t}.ics`, icsWrap(events, `신고 기한 · ${c.name}`), 'text/calendar');
    toast(`${events.length}건을 캘린더 파일로 만들었습니다`);
  }
  function icsDaily() {
    const t = today();
    const ev = [{ uid: 'daily-log-' + cid(), allDay: false, date: t, time: '1800', timeEnd: '1815', rrule: 'FREQ=DAILY',
      summary: '현장 일지 작성 (현장 관리장부)', desc: '오늘 출근 인원·지출·영수증 사진을 기록하세요.\nhttps://hyosigjo.github.io/construction-ledger/', alarms: ['PT0M'] }];
    downloadText(`일지알림_${t}.ics`, icsWrap(ev, '현장 일지 알림'), 'text/calendar');
    toast('매일 알림 캘린더 파일을 만들었습니다');
  }

  function downloadText(filename, text, type = 'text/csv') {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function toCSV(rows) {
    return '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  }

  async function handleAction(action, el) {
    const r = route();
    switch (action) {
      case 'new-log': nav('log/new'); break;
      case 'new-site': nav('site/new'); break;
      case 'new-worker': nav('worker/new'); break;
      case 'cancel': { const kind = D && D._kind; D = null; nav(kind === 'site' ? 'sites' : kind === 'worker' ? 'workers' : 'logs'); break; }

      case 'toggle-worker': {
        const wid = el.dataset.id;
        const i = D.attendance.findIndex((a) => a.workerId === wid);
        if (i >= 0) D.attendance.splice(i, 1);
        else { const w = S.workers.find((x) => x.id === wid); D.attendance.push({ workerId: wid, wage: Number(w.dailyWage) || 0 }); }
        render(); break;
      }
      case 'quick-worker': {
        const name = prompt('근로자 이름');
        if (!name) return;
        const wage = Number(prompt('기본 일당 (원)', '150000')) || 0;
        const w = { id: uid(), companyId: cid(), name: name.trim(), phone: '', trade: '', dailyWage: wage, birth: '', note: '' };
        await db.put('workers', w); S.workers.push(w);
        D.attendance.push({ workerId: w.id, wage });
        render(); break;
      }
      case 'add-expense': D.expenses.push({ id: uid(), category: RULES.EXPENSE_CATEGORIES[0], vendor: '', amount: '', proof: 'card', receiptId: '', memo: '' }); render(); break;
      case 'del-expense': D.expenses.splice(Number(el.dataset.idx), 1); render(); break;
      case 'add-income': D.income.push({ id: uid(), type: RULES.INCOME_TYPES[0], amount: '', memo: '', taxInvoice: false }); render(); break;
      case 'del-income': D.income.splice(Number(el.dataset.idx), 1); render(); break;

      case 'save-log': {
        if (!D.siteId) return toast('현장을 선택하세요');
        if (!D.date) return toast('날짜를 입력하세요');
        D.expenses = D.expenses.filter((e) => Number(e.amount) > 0 || e.vendor || e.receiptId);
        D.income = D.income.filter((i) => Number(i.amount) > 0);
        const rec = JSON.parse(JSON.stringify(D)); delete rec._kind; delete rec._new;
        await db.put('logs', rec);
        S.logs = S.logs.filter((l) => l.id !== rec.id).concat(rec);
        D = null; toast('일지를 저장했습니다'); nav(`logs/${ym(rec.date)}`); break;
      }
      case 'del-log': {
        if (!confirm('이 일지를 삭제할까요? 되돌릴 수 없습니다.')) return;
        await db.del('logs', D.id); S.logs = S.logs.filter((l) => l.id !== D.id);
        const k = ym(D.date); D = null; toast('삭제했습니다'); nav(`logs/${k}`); break;
      }
      case 'save-site': {
        if (!D.name.trim()) return toast('현장명을 입력하세요');
        const rec = JSON.parse(JSON.stringify(D)); delete rec._kind; delete rec._new;
        await db.put('sites', rec); S.sites = S.sites.filter((s) => s.id !== rec.id).concat(rec);
        const wasNew = D._new; D = null; toast('저장했습니다');
        if (wasNew) nav(`site/${rec.id}`); else nav('sites');
        break;
      }
      case 'del-site': {
        const n = S.logs.filter((l) => l.siteId === D.id).length;
        if (!confirm(`이 현장을 삭제할까요?${n ? ` 연결된 일지 ${n}건은 남지만 현장 미지정으로 표시됩니다.` : ''}`)) return;
        await db.del('sites', D.id); S.sites = S.sites.filter((s) => s.id !== D.id); D = null; nav('sites'); break;
      }
      case 'save-worker': {
        if (!D.name.trim()) return toast('이름을 입력하세요');
        const rec = JSON.parse(JSON.stringify(D)); delete rec._kind; delete rec._new;
        await db.put('workers', rec); S.workers = S.workers.filter((w) => w.id !== rec.id).concat(rec);
        D = null; toast('저장했습니다'); nav('workers'); break;
      }
      case 'del-worker': {
        if (!confirm('이 근로자를 명부에서 삭제할까요? 과거 일지의 출근 기록은 유지됩니다.')) return;
        await db.del('workers', D.id); S.workers = S.workers.filter((w) => w.id !== D.id); D = null; nav('workers'); break;
      }
      case 'toggle-done': await persistDone(el.dataset.key, el.checked); render(); break;
      case 'ics-deadlines': icsDeadlines(); break;
      case 'print': window.print(); break;
      case 'zip-receipts': {
        const k = el.dataset.k;
        const safe = (t) => String(t || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
        const files = [];
        for (const l of myLogs().filter((x) => ym(x.date) === k)) for (const e of l.expenses || []) {
          if (!e.receiptId) continue;
          const r = await db.get('receipts', e.receiptId);
          if (!r) continue;
          files.push({ name: `${l.date}_${safe(siteName(l.siteId))}_${safe(e.vendor || e.category)}_${Number(e.amount) || 0}원.jpg`, blob: r.blob });
        }
        if (!files.length) return toast('이 달에 첨부된 영수증 사진이 없습니다');
        // 지출 내역 CSV도 함께 넣기
        const rows = [['날짜', '현장', '분류', '거래처', '금액', '증빙종류', '파일명', '메모']];
        for (const l of myLogs().filter((x) => ym(x.date) === k)) for (const e of l.expenses || []) {
          rows.push([l.date, siteName(l.siteId), e.category, e.vendor, e.amount, RULES.PROOF_LABEL[e.proof] || '', e.receiptId ? `${l.date}_${safe(siteName(l.siteId))}_${safe(e.vendor || e.category)}_${Number(e.amount) || 0}원.jpg` : '', e.memo]);
        }
        files.push({ name: `지출내역_${k}.csv`, blob: new Blob([toCSV(rows)], { type: 'text/csv' }) });
        toast('묶는 중…');
        const zip = await makeZip(files);
        const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = `영수증_${company().name}_${k}.zip`; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        toast(`영수증 ${files.length - 1}장을 묶었습니다`); break;
      }
      case 'ics-daily': icsDaily(); break;

      case 'copy-attendance': {
        const cands = myLogs().filter((l) => l.id !== D.id && l.date <= D.date && (l.attendance || []).length);
        const src = cands.find((l) => l.siteId === D.siteId) || cands[0];
        if (!src) return toast('불러올 이전 일지가 없습니다');
        D.attendance = src.attendance.filter((a) => S.workers.some((w) => w.id === a.workerId)).map((a) => ({ workerId: a.workerId, wage: a.wage }));
        render(); toast(`${dateLabel(src.date)} ${siteName(src.siteId)} 인원 ${D.attendance.length}명을 불러왔습니다`); break;
      }
      case 'csv-attendance': {
        const k = el.dataset.k;
        const n = lastDayOf(k);
        const logs = myLogs().filter((l) => ym(l.date) === k);
        const head = ['사업체', '귀속월', '이름', '생년월일'];
        for (let d = 1; d <= n; d++) head.push(String(d));
        head.push('근무일수', '임금합계');
        const rows = [head];
        const by = {};
        for (const l of logs) for (const a of l.attendance || []) {
          const w = (by[a.workerId] = by[a.workerId] || { days: {}, wage: 0 });
          w.days[Number(l.date.slice(8))] = true; w.wage += Number(a.wage) || 0;
        }
        for (const [wid, w] of Object.entries(by)) {
          const wk = S.workers.find((x) => x.id === wid) || {};
          const r = [company().name, k, wk.name || '(삭제됨)', wk.birth || ''];
          for (let d = 1; d <= n; d++) r.push(w.days[d] ? 'O' : '');
          r.push(Object.keys(w.days).length, w.wage);
          rows.push(r);
        }
        downloadText(`출근부_${company().name}_${k}.csv`, toCSV(rows)); break;
      }

      case 'csv-workers': {
        const k = el.dataset.k;
        const logs = myLogs().filter((l) => ym(l.date) === k);
        const rows = [['사업체', '귀속월', '이름', '생년월일', '연락처', '현장', '근무일수', '근무일', '임금합계']];
        const by = {};
        for (const l of logs) for (const a of l.attendance || []) {
          const key = a.workerId + '|' + l.siteId;
          const w = (by[key] = by[key] || { wid: a.workerId, sid: l.siteId, days: 0, wage: 0, dates: [] });
          w.days++; w.wage += Number(a.wage) || 0; w.dates.push(l.date.slice(8));
        }
        for (const w of Object.values(by)) {
          const wk = S.workers.find((x) => x.id === w.wid) || {};
          rows.push([company().name, k, wk.name || '(삭제됨)', wk.birth || '', wk.phone || '', siteName(w.sid), w.days, w.dates.sort().join(' '), w.wage]);
        }
        downloadText(`근로내역_${company().name}_${k}.csv`, toCSV(rows)); break;
      }
      case 'csv-expenses': {
        const k = el.dataset.k;
        const rows = [['사업체', '날짜', '현장', '분류', '거래처', '금액', '증빙종류', '적격증빙', '영수증사진', '메모']];
        for (const l of myLogs().filter((x) => ym(x.date) === k)) for (const e of l.expenses || []) {
          rows.push([company().name, l.date, siteName(l.siteId), e.category, e.vendor, e.amount, RULES.PROOF_LABEL[e.proof] || '', RULES.QUALIFIED.includes(e.proof) ? 'O' : 'X', e.receiptId ? 'O' : 'X', e.memo]);
        }
        downloadText(`지출내역_${company().name}_${k}.csv`, toCSV(rows)); break;
      }
      case 'csv-income': {
        const k = el.dataset.k;
        const rows = [['사업체', '날짜', '현장', '구분', '금액', '세금계산서', '메모']];
        for (const l of myLogs().filter((x) => ym(x.date) === k)) for (const i of l.income || []) {
          rows.push([company().name, l.date, siteName(l.siteId), i.type, i.amount, i.taxInvoice ? 'O' : 'X', i.memo]);
        }
        downloadText(`매출수금_${company().name}_${k}.csv`, toCSV(rows)); break;
      }

      case 'add-company': {
        S.settings.companies.push({ id: uid(), name: `사업체 ${S.settings.companies.length + 1}`, type: 'individual', bizNo: '', note: '' });
        await saveSettings(); render(); break;
      }
      case 'backup': {
        S.settings.lastBackupAt = today(); await saveSettings();
        const receipts = await db.all('receipts');
        const enc = await Promise.all(receipts.map((r) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res({ id: r.id, dataUrl: fr.result }); fr.readAsDataURL(r.blob); })));
        const data = { version: 1, exportedAt: new Date().toISOString(), settings: S.settings, sites: S.sites, workers: S.workers, logs: S.logs, done: S.done, receipts: enc };
        downloadText(`현장관리장부_백업_${today()}.json`, JSON.stringify(data), 'application/json'); toast('백업 파일을 내려받았습니다'); break;
      }
      case 'wipe': {
        if (!confirm('정말 모든 데이터를 삭제할까요? 백업하지 않았다면 복구할 수 없습니다.')) return;
        if (!confirm('마지막 확인입니다. 삭제하시겠습니까?')) return;
        for (const s of db.STORES) await db.clear(s);
        S.urls = {}; await load(); toast('모두 삭제했습니다'); nav('home'); break;
      }
    }
  }

  async function handleFile(el) {
    const file = el.files && el.files[0];
    if (!file) return;
    if (el.dataset.action === 'receipt') {
      const blob = await shrinkImage(file);
      const id = uid();
      await db.put('receipts', { id, blob, createdAt: new Date().toISOString() });
      D.expenses[Number(el.dataset.idx)].receiptId = id;
      render();
    } else if (el.dataset.action === 'done-receipt') {
      const rec = isDone(el.dataset.key);
      if (!rec) return;
      const blob = await shrinkImage(file);
      const id = uid();
      await db.put('receipts', { id, blob, createdAt: new Date().toISOString() });
      if (rec.receiptId) await db.del('receipts', rec.receiptId);
      rec.receiptId = id; await db.put('done', rec);
      render(); toast('접수증을 보관했습니다');
    } else if (el.dataset.action === 'restore') {
      try {
        const data = JSON.parse(await file.text());
        if (!data.settings || !Array.isArray(data.logs)) throw new Error('형식 오류');
        if (!confirm(`${data.exportedAt ? data.exportedAt.slice(0, 10) + ' 백업' : '백업'}을 불러옵니다. 현재 데이터는 모두 교체됩니다. 계속할까요?`)) return;
        for (const s of db.STORES) await db.clear(s);
        await db.put('meta', data.settings);
        for (const x of data.sites || []) await db.put('sites', x);
        for (const x of data.workers || []) await db.put('workers', x);
        for (const x of data.logs || []) await db.put('logs', x);
        for (const x of data.done || []) await db.put('done', x);
        for (const r of data.receipts || []) { const blob = await (await fetch(r.dataUrl)).blob(); await db.put('receipts', { id: r.id, blob }); }
        S.urls = {}; await load(); toast('복원했습니다'); nav('home');
      } catch (e) { alert('백업 파일을 읽을 수 없습니다: ' + e.message); }
    }
  }

  // 영수증 사진은 긴 변 1600px, JPEG로 줄여 저장
  function shrinkImage(file) {
    return new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1600; let { width: w, height: h } = img;
        const sc = Math.min(1, max / Math.max(w, h)); w = Math.round(w * sc); h = Math.round(h * sc);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        c.toBlob((b) => { URL.revokeObjectURL(url); resolve(b || file); }, 'image/jpeg', 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function bindValue(el) {
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.type === 'number') return v === '' ? '' : Number(v);
    if (el.dataset.type === 'bool') return !!v;
    return v;
  }

  // ───────────────────────── 이벤트 ─────────────────────────
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'INPUT') return;
    e.preventDefault();
    handleAction(el.dataset.action, el).catch((err) => { console.error(err); alert('오류: ' + err.message); });
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.action && el.type === 'file') return handleFile(el).catch((err) => alert('오류: ' + err.message));
    if (el.dataset.action && el.type === 'checkbox') return handleAction(el.dataset.action, el).catch((err) => alert('오류: ' + err.message));
    if (el.dataset.bind && D) {
      setPath(D, el.dataset.bind, bindValue(el));
      afterBind(el.dataset.bind);
    }
    if (el.dataset.setting) { setPath(S.settings, el.dataset.setting, el.value); saveSettings().then(() => /\.type$|officerRegDate|officerTerm/.test(el.dataset.setting) ? render() : renderCompanySelect()); }
    if (el.id === 'companySelect') { S.settings.activeCompanyId = el.value; D = null; saveSettings().then(render); }
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.bind && D && el.type !== 'checkbox') { setPath(D, el.dataset.bind, bindValue(el)); afterBind(el.dataset.bind); }
  });
  window.addEventListener('hashchange', () => {
    const { view } = route();
    if (!['log', 'site', 'worker'].includes(view)) D = null;
    render().then(updateUsage);
  });

  async function updateUsage() {
    const el = $('#usage'); if (!el) return;
    try {
      const est = await navigator.storage.estimate();
      el.textContent = `${(est.usage / 1048576).toFixed(1)} MB 사용 / 약 ${(est.quota / 1073741824).toFixed(1)} GB 가능`;
    } catch { el.textContent = '확인 불가'; }
  }

  load().then(() => { if (!location.hash) location.hash = '#/home'; return render(); }).then(updateUsage)
    .catch((e) => { $('#app').innerHTML = `<div class="empty">불러오기 실패: ${esc(e.message)}</div>`; });
})();

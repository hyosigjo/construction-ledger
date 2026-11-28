#!/usr/bin/env node
// 현장 관리장부 CLI — 클로드(또는 사람)가 터미널에서 기록·조회할 때 씁니다. data/ 폴더를 직접 읽고 씁니다.
// 사용법은 `node cli.mjs help` 또는 CLAUDE.md 참고.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { FileStore } from './lib/store.mjs';

const root = dirname(fileURLToPath(import.meta.url));
globalThis.window = globalThis;
const require = createRequire(import.meta.url);
require('./js/rules.js');
require('./js/core.js');
const { RULES, CORE, toYMD, addDays } = globalThis;

const store = new FileStore(process.env.DATA_DIR || join(root, 'data'));
await store.ensure();

const DEFAULT_SETTINGS = { id: 'settings', companies: [
  { id: 'c1', name: '호미건축', type: 'individual', bizNo: '', note: '' },
  { id: 'c2', name: 'KL건설', type: 'individual', bizNo: '', note: '' },
], activeCompanyId: 'c1' };

// ── 인자 파싱: 위치 인자 + --key value (반복 가능) + --flag ──
function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      if (opt[k] === undefined) opt[k] = v; else opt[k] = [].concat(opt[k], v);
    } else pos.push(a);
  }
  return { pos, opt };
}
const list = (v) => (v === undefined ? [] : [].concat(v)).filter((x) => x !== true);
const today = () => toYMD(new Date());
const won = (n) => (Number(n) || 0).toLocaleString('ko-KR') + '원';
const uid = () => randomUUID();
function die(msg) { console.error('오류: ' + msg); process.exit(1); }
function parseDate(v) {
  if (!v || v === 'today' || v === '오늘') return today();
  if (v === 'yesterday' || v === '어제') return addDays(today(), -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})[\/.-](\d{1,2})$/); // 11/28 → 올해
  if (m) return `${today().slice(0, 4)}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  die(`날짜 형식을 알 수 없습니다: ${v} (YYYY-MM-DD, today, yesterday, 11/28)`);
}

// ── 데이터 로드 ──
async function loadAll() {
  let settings = (await store.all('meta')).find((x) => x.id === 'settings');
  if (!settings) { settings = DEFAULT_SETTINGS; await store.put('meta', settings); }
  return { settings, sites: await store.all('sites'), workers: await store.all('workers'), logs: await store.all('logs'), done: await store.all('done') };
}
function findCompany(D, q) {
  if (!q) die('사업체를 지정하세요: --company 호미건축 | KL건설  (사업체 목록: node cli.mjs companies)');
  const cs = D.settings.companies.filter((c) => c.id === q || c.name.replace(/\s/g, '').includes(String(q).replace(/\s/g, '')));
  if (cs.length !== 1) die(`사업체를 특정할 수 없습니다: "${q}" → ${cs.map((c) => c.name).join(', ') || '없음'}`);
  return cs[0];
}
function ctxFor(D, c) {
  return {
    company: c,
    sites: D.sites.filter((s) => s.companyId === c.id),
    workers: D.workers.filter((w) => w.companyId === c.id),
    logs: D.logs.filter((l) => l.companyId === c.id).sort((a, b) => b.date.localeCompare(a.date)),
    done: D.done,
  };
}
function findSite(ctx, q, { allowNone = false } = {}) {
  if (!q) { if (allowNone) return null; die('현장을 지정하세요: --site "현장명 일부"'); }
  const n = String(q).replace(/\s/g, '');
  let ss = ctx.sites.filter((s) => s.id === q || s.name.replace(/\s/g, '') === n);
  if (!ss.length) ss = ctx.sites.filter((s) => s.name.replace(/\s/g, '').includes(n));
  if (ss.length !== 1) die(`현장을 특정할 수 없습니다: "${q}" → ${ss.map((s) => s.name).join(', ') || '없음'} (현장 목록: node cli.mjs sites --company ${ctx.company.name})`);
  return ss[0];
}
function findWorker(ctx, name) {
  const n = name.replace(/\s/g, '');
  const ws = ctx.workers.filter((w) => w.name.replace(/\s/g, '') === n);
  return ws[0] || null;
}

// ── 명령 ──
const cmds = {};

cmds.help = () => console.log(`현장 관리장부 CLI

조회
  node cli.mjs companies                         사업체 목록
  node cli.mjs sites   --company 호미건축          현장 목록 (누적 손익 포함)
  node cli.mjs workers --company 호미건축          근로자 명부
  node cli.mjs log show --company 호미건축 [--date today|어제|2026-11-28] [--month 2026-11]
  node cli.mjs deadlines [--company 호미건축] [--days 45]   다가오는 신고 기한 (미지정 시 전체 사업체)
  node cli.mjs report --company 호미건축 --month 2026-11 [--out ./세무사전달/2026-11]   월 집계 (+CSV 4종)

기록
  node cli.mjs site add --company 호미건축 --name "○○빌라 외벽" [--client 발주처] [--amount 150000000]
                        [--contract 2026-11-10] [--start 2026-11-20] [--end 2027-02-28] [--retire]
  node cli.mjs worker add --company 호미건축 --name 김철수 --wage 180000 [--trade 형틀] [--phone 010-...] [--birth 1975-03-02]
  node cli.mjs log add --company 호미건축 --site "○○빌라" [--date today] [--work "작업 내용"] [--weather 맑음]
                       [--attend "김철수,박영희:200000,이신규:170000"]      (이름:일당 → 명부에 없으면 그 일당으로 새로 등록)
                       [--expense "자재|대한건재|150000|card|철근 2톤"]    (분류|거래처|금액|증빙|메모, 반복 가능)
                       [--income  "기성금|5000000|O|11월 1차"]             (구분|금액|세금계산서 발행 O/X|메모)
                       [--memo "특이사항"] [--replace]
       같은 사업체·현장·날짜 일지가 있으면 거기에 덧붙입니다(--replace 면 교체).
       증빙 코드: tax=세금계산서  tax-pending=세금계산서 받을 예정  card=카드  cash=현금영수증  simple=간이영수증  none=없음
  node cli.mjs done "<기한 key>"  [--undo]        신고 완료 체크 (key는 deadlines 출력에 표시)
  node cli.mjs company set --company KL건설 [--name 새이름] [--type corporate|individual] [--bizNo ...] [--officerRegDate 2019-05-10] [--officerTerm 3]

이동
  node cli.mjs import 백업.json                  앱(휴대폰)에서 내려받은 전체 백업을 data/ 로 합치기
`);

cmds.companies = async () => {
  const D = await loadAll();
  for (const c of D.settings.companies) {
    const ctx = ctxFor(D, c);
    console.log(`${c.name}  [${c.id}]  ${c.type === 'corporate' ? '법인' : '개인'}  현장 ${ctx.sites.length}  근로자 ${ctx.workers.length}  일지 ${ctx.logs.length}${c.officerRegDate ? `  임원등기 ${c.officerRegDate}(임기 ${c.officerTerm || 3}년)` : ''}`);
  }
};

cmds.company = async ({ pos, opt }) => {
  if (pos[0] !== 'set') die('company set --company ... 형식으로 쓰세요');
  const D = await loadAll(); const c = findCompany(D, opt.company);
  for (const k of ['name', 'type', 'bizNo', 'note', 'officerRegDate', 'officerTerm']) if (opt[k] !== undefined && opt[k] !== true) c[k] = opt[k];
  await store.put('meta', D.settings);
  console.log(`저장: ${c.name} (${c.type === 'corporate' ? '법인' : '개인'})`);
};

cmds.sites = async ({ opt }) => {
  const D = await loadAll(); const c = findCompany(D, opt.company); const ctx = ctxFor(D, c);
  if (!ctx.sites.length) return console.log(`${c.name}: 등록된 현장 없음`);
  for (const s of ctx.sites) {
    const ls = ctx.logs.filter((l) => l.siteId === s.id);
    const cost = CORE.sum(ls, (l) => CORE.logLabor(l) + CORE.logExpense(l)), inc = CORE.sum(ls, CORE.logIncome);
    console.log(`${s.status === 'done' ? '[완료]' : '[진행]'} ${s.name}  (${s.client || '발주처 미입력'})  계약 ${won(s.contractAmount)}  누적비용 ${won(cost)}  수금 ${won(inc)}  일지 ${ls.length}일  id=${s.id}`);
  }
};

cmds.workers = async ({ opt }) => {
  const D = await loadAll(); const c = findCompany(D, opt.company); const ctx = ctxFor(D, c);
  if (!ctx.workers.length) return console.log(`${c.name}: 등록된 근로자 없음`);
  const k = today().slice(0, 7);
  for (const w of ctx.workers.sort((a, b) => a.name.localeCompare(b.name, 'ko'))) {
    const days = ctx.logs.filter((l) => l.date.startsWith(k) && (l.attendance || []).some((a) => a.workerId === w.id)).length;
    console.log(`${w.name}  ${w.trade || ''}  일당 ${won(w.dailyWage)}  이달 ${days}일  ${w.phone || ''}`);
  }
};

cmds.site = async ({ pos, opt }) => {
  if (pos[0] !== 'add') die('site add ... 형식으로 쓰세요');
  const D = await loadAll(); const c = findCompany(D, opt.company);
  if (!opt.name || opt.name === true) die('--name 현장명이 필요합니다');
  const s = { id: uid(), companyId: c.id, name: String(opt.name).trim(), client: opt.client && opt.client !== true ? opt.client : '', contractAmount: Number(opt.amount) || '',
    contractDate: opt.contract && opt.contract !== true ? parseDate(opt.contract) : '', startDate: parseDate(opt.start), endDate: opt.end && opt.end !== true ? parseDate(opt.end) : '',
    retirementFund: !!opt.retire, status: 'active', note: opt.note && opt.note !== true ? opt.note : '' };
  await store.put('sites', s);
  console.log(`현장 등록: ${s.name} (${c.name})  착공 ${s.startDate}`);
  for (const t of RULES.siteTasks(s)) console.log(`  → 신고 기한: ${t.title}  ${t.due}${t.optional ? ' (대상 여부 확인)' : ''}`);
};

cmds.worker = async ({ pos, opt }) => {
  if (pos[0] !== 'add') die('worker add ... 형식으로 쓰세요');
  const D = await loadAll(); const c = findCompany(D, opt.company); const ctx = ctxFor(D, c);
  if (!opt.name || opt.name === true) die('--name 이름이 필요합니다');
  if (findWorker(ctx, String(opt.name))) die(`이미 명부에 있습니다: ${opt.name}`);
  const w = { id: uid(), companyId: c.id, name: String(opt.name).trim(), phone: opt.phone && opt.phone !== true ? opt.phone : '', trade: opt.trade && opt.trade !== true ? opt.trade : '',
    dailyWage: Number(opt.wage) || 0, birth: opt.birth && opt.birth !== true ? opt.birth : '', note: '' };
  await store.put('workers', w);
  console.log(`근로자 등록: ${w.name}  일당 ${won(w.dailyWage)} (${c.name})`);
};

cmds.log = async ({ pos, opt }) => {
  const D = await loadAll(); const c = findCompany(D, opt.company); const ctx = ctxFor(D, c);
  if (pos[0] === 'show') {
    let logs = ctx.logs;
    if (opt.month && opt.month !== true) logs = logs.filter((l) => l.date.startsWith(opt.month));
    else logs = logs.filter((l) => l.date === parseDate(opt.date));
    if (!logs.length) return console.log('일지 없음');
    for (const l of logs) {
      console.log(`\n■ ${l.date}  ${CORE.siteName(ctx, l.siteId)}  ${l.weather || ''}  id=${l.id}`);
      if (l.work) console.log(`  작업: ${l.work}`);
      if ((l.attendance || []).length) console.log(`  출근 ${l.attendance.length}명: ` + l.attendance.map((a) => `${CORE.workerName(ctx, a.workerId)}(${won(a.wage)})`).join(', '));
      for (const e of l.expenses || []) console.log(`  지출: ${e.category} ${e.vendor || ''} ${won(e.amount)} [${RULES.PROOF_LABEL[e.proof] || '증빙 없음'}]${e.receiptId ? ' 📷' : ''} ${e.memo || ''}` + RULES.checkExpense(e).map((x) => `  ⚠ ${x.text}`).join(''));
      for (const i of l.income || []) console.log(`  매출: ${i.type} ${won(i.amount)} 세금계산서 ${i.taxInvoice ? '발행' : '미발행'} ${i.memo || ''}`);
      if (l.memo) console.log(`  메모: ${l.memo}`);
    }
    return;
  }
  if (pos[0] !== 'add') die('log add | log show');
  const site = findSite(ctx, opt.site);
  const date = parseDate(opt.date);
  let log = ctx.logs.find((l) => l.siteId === site.id && l.date === date);
  const created = !log || opt.replace;
  if (created) log = { id: log && opt.replace ? log.id : uid(), companyId: c.id, siteId: site.id, date, work: '', weather: '', attendance: [], expenses: [], income: [], memo: '' };
  if (opt.work && opt.work !== true) log.work = log.work && !created ? `${log.work}\n${opt.work}` : opt.work;
  if (opt.weather && opt.weather !== true) log.weather = opt.weather;
  if (opt.memo && opt.memo !== true) log.memo = log.memo && !created ? `${log.memo}\n${opt.memo}` : opt.memo;
  const notes = [];
  for (const spec of list(opt.attend).flatMap((v) => String(v).split(','))) {
    const [nameRaw, wageRaw] = spec.split(':').map((x) => x.trim());
    if (!nameRaw) continue;
    let w = findWorker(ctx, nameRaw);
    if (!w) {
      if (!wageRaw) die(`명부에 없는 근로자: ${nameRaw}. "이름:일당" 형식으로 적으면 새로 등록합니다.`);
      w = { id: uid(), companyId: c.id, name: nameRaw, phone: '', trade: '', dailyWage: Number(wageRaw) || 0, birth: '', note: '' };
      await store.put('workers', w); ctx.workers.push(w); notes.push(`근로자 신규 등록: ${w.name} (${won(w.dailyWage)})`);
    }
    const wage = wageRaw ? Number(wageRaw) : Number(w.dailyWage) || 0;
    const ex = log.attendance.find((a) => a.workerId === w.id);
    if (ex) ex.wage = wage; else log.attendance.push({ workerId: w.id, wage });
  }
  const PROOF_ALIAS = { '세금계산서': 'tax', '계산서': 'tax', '세금계산서예정': 'tax-pending', '받을예정': 'tax-pending', '카드': 'card', '현금영수증': 'cash', '현영': 'cash', '간이': 'simple', '간이영수증': 'simple', '없음': 'none', '현금': 'none' };
  for (const spec of list(opt.expense)) {
    const [category, vendor, amount, proofRaw, memo] = String(spec).split('|').map((x) => (x || '').trim());
    if (!amount) die(`지출 형식: "분류|거래처|금액|증빙|메모" ← ${spec}`);
    const pr = (proofRaw || 'none').replace(/\s/g, '');
    const proof = RULES.PROOF_LABEL[pr] ? pr : PROOF_ALIAS[pr] || 'none';
    const cat = RULES.EXPENSE_CATEGORIES.find((x) => x.includes(category) || category.includes(x)) || category || '기타';
    log.expenses.push({ id: uid(), category: cat, vendor, amount: Number(amount), proof, receiptId: '', memo: memo || '' });
  }
  for (const spec of list(opt.income)) {
    const [type, amount, inv, memo] = String(spec).split('|').map((x) => (x || '').trim());
    if (!amount) die(`매출 형식: "구분|금액|세금계산서O/X|메모" ← ${spec}`);
    log.income.push({ id: uid(), type: RULES.INCOME_TYPES.find((x) => x.includes(type)) || type || '기타', amount: Number(amount), memo: memo || '', taxInvoice: /^(o|O|y|Y|발행|예)$/.test(inv || '') });
  }
  await store.put('logs', log);
  console.log(`${created ? '일지 작성' : '일지 추가 기록'}: ${date} ${site.name} (${c.name})`);
  console.log(`  출근 ${log.attendance.length}명 · 인건비 ${won(CORE.logLabor(log))} · 지출 ${won(CORE.logExpense(log))} · 매출 ${won(CORE.logIncome(log))}`);
  for (const n of notes) console.log('  ' + n);
  const issues = (log.expenses || []).flatMap((e) => RULES.checkExpense(e).map((x) => `${e.vendor || e.category} ${won(e.amount)}: ${x.text}`));
  if (issues.length) { console.log('  증빙 확인 필요:'); for (const x of issues) console.log('   - ' + x); }
};

cmds.deadlines = async ({ opt }) => {
  const D = await loadAll();
  const days = Number(opt.days) || 45;
  const companies = opt.company ? [findCompany(D, opt.company)] : D.settings.companies;
  for (const c of companies) {
    const ctx = ctxFor(D, c);
    const dl = CORE.computeDeadlines(ctx, addDays(today(), -30), addDays(today(), days)).filter((d) => !d.done && d.applies);
    console.log(`\n■ ${c.name} — ${dl.length}건`);
    for (const d of dl) {
      const tag = d.dday < 0 ? `${-d.dday}일 지남!` : d.dday === 0 ? '오늘 마감!' : `D-${d.dday}`;
      console.log(`  ${d.due} ${tag.padEnd(9)} ${d.title}${d.sub ? ' · ' + d.sub : ''}  (${d.agency})${d.shifted ? ' [주말→영업일]' : ''}`);
      console.log(`      key: ${d.key}`);
    }
  }
};

cmds.done = async ({ pos, opt }) => {
  const key = pos[0]; if (!key) die('done "<key>"');
  if (opt.undo) { await store.del('done', key); return console.log('완료 해제: ' + key); }
  await store.put('done', { id: key, doneAt: new Date().toISOString() });
  console.log('완료 처리: ' + key);
};

cmds.report = async ({ opt }) => {
  const D = await loadAll(); const c = findCompany(D, opt.company); const ctx = ctxFor(D, c);
  const k = opt.month && opt.month !== true ? opt.month : today().slice(0, 7);
  const R = CORE.monthReport(ctx, k);
  console.log(`■ ${c.name} ${k} 집계`);
  console.log('현장별: 수금 / 인건비 / 지출 / 차액');
  for (const r of R.bySite) console.log(`  ${r.s.name} (${r.days}일): ${won(r.income)} / ${won(r.labor)} / ${won(r.exp)} / ${won(r.income - r.labor - r.exp)}`);
  console.log(`  합계: ${won(R.tot.income)} / ${won(R.tot.labor)} / ${won(R.tot.exp)} / ${won(R.tot.income - R.tot.labor - R.tot.exp)}`);
  console.log('근로자별:');
  for (const w of R.workers) console.log(`  ${w.name}: ${w.days}일 ${won(w.wage)} (${w.sites.join(', ')})`);
  console.log(`증빙 확인 필요 ${R.issues.length}건, 세금계산서 수취 대기 ${R.taxPending.length}건, 매출 세금계산서 미발행 ${R.invoiceMissing.length}건`);
  for (const { log, exp, issues } of R.issues) console.log(`  - ${log.date} ${exp.vendor || exp.category} ${won(exp.amount)}: ${issues.map((x) => x.text).join('; ')}`);
  if (opt.out && opt.out !== true) {
    await fs.mkdir(opt.out, { recursive: true });
    const files = { [`근로내역_${c.name}_${k}.csv`]: CORE.csvWorkers(ctx, k), [`출근부_${c.name}_${k}.csv`]: CORE.csvAttendance(ctx, k), [`지출내역_${c.name}_${k}.csv`]: CORE.csvExpenses(ctx, k), [`매출수금_${c.name}_${k}.csv`]: CORE.csvIncome(ctx, k) };
    for (const [name, rows] of Object.entries(files)) await fs.writeFile(join(opt.out, name), CORE.toCSV(rows), 'utf8');
    // 영수증 사진 복사
    const rdir = join(opt.out, '영수증'); let n = 0;
    for (const { l, e } of R.expenses) {
      if (!e.receiptId) continue;
      const r = await store.getReceipt(e.receiptId); if (!r) continue;
      await fs.mkdir(rdir, { recursive: true });
      const safe = (t) => String(t || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
      await fs.writeFile(join(rdir, `${l.date}_${safe(CORE.siteName(ctx, l.siteId))}_${safe(e.vendor || e.category)}_${Number(e.amount) || 0}원.jpg`), r.buffer); n++;
    }
    console.log(`\nCSV 4종${n ? ` + 영수증 ${n}장` : ''} → ${opt.out}`);
  }
};

cmds.import = async ({ pos }) => {
  const file = pos[0]; if (!file) die('import 백업.json');
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!data.settings || !Array.isArray(data.logs)) die('앱 백업 파일 형식이 아닙니다');
  const D = await loadAll();
  // 사업체: 같은 id면 덮어쓰고, 새 id는 추가
  for (const c of data.settings.companies || []) { const i = D.settings.companies.findIndex((x) => x.id === c.id); if (i >= 0) D.settings.companies[i] = c; else D.settings.companies.push(c); }
  await store.put('meta', D.settings);
  let n = 0;
  for (const x of data.sites || []) { await store.put('sites', x); n++; }
  for (const x of data.workers || []) { await store.put('workers', x); n++; }
  for (const x of data.logs || []) { await store.put('logs', x); n++; }
  for (const x of data.done || []) { await store.put('done', x); n++; }
  for (const r of data.receipts || []) {
    const m = String(r.dataUrl || '').match(/^data:([^;]+);base64,(.+)$/); if (!m) continue;
    await store.putReceipt(r.id, Buffer.from(m[2], 'base64'), m[1]); n++;
  }
  console.log(`가져오기 완료: ${n}건 (사이트·근로자·일지·완료·사진 합산). 같은 id는 백업 내용으로 교체되었습니다.`);
};

const { pos, opt } = parseArgs(process.argv.slice(2));
const cmd = pos.shift() || 'help';
if (!cmds[cmd]) die(`알 수 없는 명령: ${cmd}  (node cli.mjs help)`);
await cmds[cmd]({ pos, opt });

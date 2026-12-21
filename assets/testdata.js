/* ==========================================================================
   Test data – Admin only (test-data.html)
   Adds ten made-up "Test ..." people with timesheets, clock cards, holiday requests, tool requests and
   planner rows for tax-year weeks 37 and 38, so every part of the site can be tried out.
   Every document carries testData: true (and the ids start with "test_"), so "Remove test data" finds and
   deletes exactly these and nothing else. Test people have no login and are not added to the sign-in list.
   Loads after app.js and clock.js (it uses the same pay calculator as the Clock Cards pages).
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'test-data.html': 'ad-testdata' });
Object.assign(INIT, { 'ad-testdata': initTestData });
Object.assign(ACTIONS, { 'td-load': () => tdLoad(), 'td-remove': () => tdRemove() });

const TD_COLLECTIONS = ['profiles', 'employees', 'timesheets', 'clockCards', 'holidayRequests', 'calendarEntries', 'toolRequests', 'plannerRows', 'hoursSplit'];

const TD_PEOPLE = [
  { id: 'test_alice', name: 'Test Alice Archer', ini: 'AA', team: '5-Day Week', ts: true, plan: true, note: '5-day week' },
  { id: 'test_ben', name: 'Test Ben Brooks', ini: 'BB', team: '5-Day Week', ts: true, plan: true, note: '5-day week' },
  { id: 'test_cara', name: 'Test Cara Clarke', ini: 'CC', team: 'Team 1', ts: true, plan: true, note: '4-day week, Team 1' },
  { id: 'test_dan', name: 'Test Dan Dawson', ini: 'DD', team: 'Team 1', ts: true, plan: true, note: '4-day week, Team 1' },
  { id: 'test_ella', name: 'Test Ella Ellis', ini: 'EE', team: 'Team 2', ts: true, plan: true, note: '4-day week, Team 2' },
  { id: 'test_finn', name: 'Test Finn Fisher', ini: 'FF', team: 'Team 2', ts: true, plan: true, note: '4-day week, Team 2' },
  { id: 'test_gina', name: 'Test Gina Grant', ini: 'GG', team: 'Office Staff', ts: false, plan: false, note: 'Office staff (clock card only)' },
  { id: 'test_hugo', name: 'Test Hugo Hart', ini: 'HH', team: 'Design Team', ts: false, plan: false, note: 'Design team (clock card only)' },
  { id: 'test_isla', name: 'Test Isla Irving', ini: 'II', team: '5-Day Week', ts: true, plan: true, note: '5-day week with extra permissions',
    flags: { timesheetEditor: true, holidayApprover: true, toolAdmin: true, hoursSplit: true, hoursCheck: true, plannerAccess: 'edit' } },
  { id: 'test_jack', name: 'Test Jack Jones', ini: 'JJ', team: 'Office Staff', ts: false, plan: false, note: 'Office staff with clock card permissions',
    flags: { clockEntry: true, clockApprove: true, payrollExport: true, plannerAccess: 'view' } }
];

const tdMsg = (t, k) => say('tdNote', t, k);

// The Monday that starts tax-year week n, using the same rule (and override) as the timesheet pages
async function tdWeekStart(n) {
  let ts = {};
  try { const sn = await db.doc('settings/timesheet').get(); if (sn.exists) ts = sn.data(); } catch (e) { /* defaults */ }
  const today = iso(new Date());
  let taxYear = Number(today.slice(0, 4));
  const w1 = y => (ts.week1 && ts.week1[y]) || mondayOf(`${y}-04-01`);
  if (today < w1(taxYear)) taxYear -= 1;
  return addDays(w1(taxYear), (n - 1) * 7);
}

/* ---------- building the sample timesheets and clock cards ---------- */

const tdMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const tdTime = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

// Splits one clocked period into jobs of (roughly) equal length on 15-minute steps
function tdJobs(pair, specs, approved) {
  const a = tdMin(pair[0]), b = tdMin(pair[1]);
  const n = specs.length, step = Math.max(15, Math.round((b - a) / n / 15) * 15);
  return specs.map((sp, i) => {
    const from = a + i * step, to = i === n - 1 ? b : a + (i + 1) * step;
    return { jobNo: sp.no || '', customer: sp.cust || '', workshop: !!sp.ws, from: tdTime(from), to: tdTime(to), assignedBy: sp.by || 'Darren Wilkinson', assignedOther: '',
      callOut: !!sp.co, noDinner: !!sp.nd, approved: !!approved };
  });
}

const TD_JOBS = [
  { no: '41872', cust: 'Hallam Engineering' }, { no: '41903', cust: 'Pennine Foods' }, { no: '41955', cust: 'Aire Valley Plastics' },
  { no: '42011', cust: 'Calder Pumps' }, { no: '42038', cust: 'Wakefield Bakery' }, { no: '42067', cust: 'Ossett Fabrications' }
];
const tdJob = i => TD_JOBS[i % TD_JOBS.length];

// A standard week for a team: [clock pairs] per weekday, from a pattern. extra: { 'Mon': {...} } tweaks.
function tdPattern(p, ws) {
  const dates = weekDates(ws);   // Monday .. Sunday
  const std = { '5-Day Week': { Mon: ['07:00', '16:00'], Tue: ['07:00', '16:00'], Wed: ['07:00', '16:00'], Thu: ['07:00', '16:00'], Fri: ['07:00', '14:30'] },
    'Team 1': { Mon: ['07:00', '17:30'], Tue: ['07:00', '17:30'], Wed: ['07:00', '17:30'], Thu: ['07:00', '17:30'], Fri: null },
    'Team 2': { Mon: null, Tue: ['07:00', '17:30'], Wed: ['07:00', '17:30'], Thu: ['07:00', '17:30'], Fri: ['07:00', '17:30'] },
    'Office Staff': { Mon: ['08:00', '16:30'], Tue: ['08:00', '16:30'], Wed: ['08:00', '16:30'], Thu: ['08:00', '16:30'], Fri: ['08:00', '14:30'] },
    'Design Team': { Mon: ['07:00', '16:00'], Tue: ['07:00', '16:00'], Wed: ['07:00', '16:00'], Thu: ['07:00', '16:00'], Fri: ['07:00', '14:30'] } }[p.team];
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const out = {};
  names.forEach((n, i) => {
    const pr = std[n];
    out[dates[i]] = pr ? { p: [[pr[0], pr[1]]], nd: false, lv: '' } : { p: [], nd: false, lv: 'x' };
  });
  return out;
}

function tdSheetFromClock(p, ws, clockDays, status, wk) {
  const days = {};
  weekDates(ws).forEach((d, di) => {
    const c = clockDays[d];
    const jobs = [];
    if (c && c.p.length) {
      c.p.forEach((pr, k) => {
        const evening = tdMin(pr[0]) >= 17 * 60;
        const specs = evening ? [{ ...tdJob(di + 2), co: true, nd: true }]
          : (p.team === 'Office Staff' ? [] : [tdJob(di + wk), di === 2 ? { no: '', cust: 'Workshop', ws: true } : tdJob(di + wk + 1)]);
        jobs.push(...tdJobs(pr, specs, status === 'approved'));
      });
    }
    days[d] = { vanReg: c && c.p.length && !(p.id === 'test_gina') ? ['YJ21 ABC', 'YJ22 DEF', 'YJ19 GHI'][di % 3] : '', comments: '', jobs: jobs.length ? jobs : [{ jobNo: '', customer: '', workshop: false, from: '', to: '', assignedBy: '', assignedOther: '', callOut: false, noDinner: false, approved: false }] };
  });
  return days;
}

async function tdBuild(ws37, ws38) {
  await ckTeams();
  const tsDocs = [], ckDocs = [];
  const clockFor = (p, ws, wk) => {
    const days = tdPattern(p, ws);
    const dts = weekDates(ws);
    // sample variations so there is something to look at
    if (p.id === 'test_alice' && wk === 0) { days[dts[2]].p.push(['19:00', '21:30']); days[dts[5]] = { p: [['07:00', '11:00']], nd: false, lv: '' }; }
    if (p.id === 'test_ben' && wk === 0) { days[dts[3]].p.push(['18:00', '20:00']); }
    if (p.id === 'test_isla' && wk === 1) { days[dts[1]].p.push(['18:30', '21:00']); }
    if (p.id === 'test_hugo' && wk === 1) { days[dts[2]] = { p: [], nd: false, lv: 'f' }; }
    if (p.id === 'test_gina' && wk === 0) { days[dts[4]] = { p: [['08:00', '12:00']], nd: false, lv: 'p' }; }
    return days;
  };
  TD_PEOPLE.forEach(p => {
    [[ws37, 0], [ws38, 1]].forEach(([ws, wk]) => {
      const cdays = clockFor(p, ws, wk);
      const team = teamOf(p.team);
      const r = computeWeek(team, ws, cdays, {});
      const calc = { x1: r.x1, x15: r.x15, x2: r.x2, extra: r.extra, leave: r.leaveTotal };
      // clock card status
      let cstatus = wk === 0 ? 'approved' : 'entered';
      let skipClock = wk === 1 && p.id === 'test_finn';
      if (!skipClock) {
        const doc = { employeeId: p.id, userId: p.id, employeeName: p.name, team: p.team, weekStart: ws, days: packDays(cdays), status: cstatus, calc, enteredBy: 'Test Jack Jones', testData: true, updatedAt: TS() };
        if (cstatus === 'approved') Object.assign(doc, { approvedBy: 'Test Jack Jones', approvedAt: TS(), override: {}, extraApproved: {}, log: [] });
        ckDocs.push({ id: `${p.id}_${ws}`, doc });
      }
      // timesheets
      if (p.ts) {
        let status = wk === 0 ? 'approved' : 'submitted';
        if (wk === 1 && p.id === 'test_cara') status = 'draft';
        if (wk === 1 && p.id === 'test_dan') return;                  // nothing started: shows as "Not completed"
        let days = tdSheetFromClock(p, ws, cdays, status, wk);
        if (wk === 1 && p.id === 'test_ben') {                        // 2 hours short against the clock card, for Check hours
          const d = weekDates(ws)[2]; const js = days[d].jobs; js[js.length - 1].to = tdTime(tdMin(js[js.length - 1].to) - 120);
        }
        if (wk === 1 && p.id === 'test_finn') { /* timesheet but no clock card yet */ }
        tsDocs.push({ id: `${p.id}_${ws}`, doc: { userId: p.id, employeeId: p.id, employeeName: p.name, weekStart: ws, status, days, testData: true, updatedAt: TS(), ...(status !== 'draft' ? { submittedAt: TS() } : {}) } });
      }
    });
  });
  return { tsDocs, ckDocs };
}

function tdHoliday() {
  const P = id => TD_PEOPLE.find(p => p.id === id);
  const items = [
    ['test_hr1', 'test_alice', '2027-01-11', '2027-01-15', 5, 'FULL', 'pending', 'Family trip'],
    ['test_hr2', 'test_ben', '2027-02-15', '2027-02-19', 5, 'FULL', 'approved', 'Half term'],
    ['test_hr3', 'test_cara', '2027-01-20', '2027-01-20', 1, 'FULL', 'pending', 'Dentist and errands'],
    ['test_hr4', 'test_ella', '2027-01-18', '2027-01-18', 1, 'FULL', 'rejected', 'Long weekend'],
    ['test_hr5', 'test_gina', '2027-01-22', '2027-01-22', 0.5, 'AM', 'approved', 'Appointment'],
    ['test_hr6', 'test_dan', '2027-03-08', '2027-03-12', 4, 'FULL', 'pending', 'Skiing'],
  ];
  const reqs = [], cal = [];
  items.forEach(([id, emp, a, b, days, k, status, reason]) => {
    const p = P(emp);
    reqs.push({ id, doc: { employeeId: emp, userId: emp, employeeName: p.name, startDate: a, endDate: b, days, deduct: days, session: k, birthday: false, reason, status, testData: true, createdAt: TS(),
      ...(status !== 'pending' ? { reviewedAt: TS(), reviewedBy: 'Test Isla Irving' } : {}) } });
    if (status !== 'rejected') cal.push({ id, doc: { employeeId: emp, employeeName: p.name, initials: p.ini, startDate: a, endDate: b, session: k, status, unpaidDates: [], testData: true } });
  });
  return { reqs, cal };
}

function tdTools() {
  const base = (id, emp, o) => ({ id, doc: { userId: emp, employeeId: emp, employeeName: TD_PEOPLE.find(p => p.id === emp).name, requestedCost: o.cost, requestedWeeks: o.weeks, enteredWithVat: false, enteredAmount: o.cost,
    createdAt: TS(), createdAtISO: new Date().toISOString(), testData: true, ...o } });
  return [
    base('test_tl1', 'test_alice', { kind: 'tool', tool: 'Cordless drill driver', productCode: 'DCD791', url: 'https://example.com/drill', cost: 74.99, weeks: 4, status: 'submitted' }),
    base('test_tl2', 'test_ben', { kind: 'workwear', tool: 'Safety boots', size: '9', colour: 'Black', url: 'https://example.com/boots', cost: 62, weeks: 4, allowance: 20, status: 'ordered', purchaseDate: '2026-12-10', firstPaymentDate: '2026-12-16' }),
    base('test_tl3', 'test_cara', { kind: 'workwear', tool: 'Hi-vis jacket', size: 'L', colour: 'Yellow', url: 'https://example.com/jacket', cost: 28.5, weeks: 2, status: 'submitted' }),
    base('test_tl4', 'test_dan', { kind: 'tool', tool: 'Digital caliper', productCode: '', url: 'https://example.com/caliper', cost: 19.99, weeks: 2, status: 'declined' })
  ];
}

function tdPlanner(ws37, ws38) {
  const rows = [];
  const sites = ['Hallam Engineering', 'Pennine Foods', 'Workshop', 'Calder Pumps', 'Aire Valley Plastics'];
  TD_PEOPLE.filter(p => p.plan).forEach((p, pi) => {
    [ws37, ws38].forEach((ws, wi) => {
      const days = {};
      weekDates(ws).slice(0, 5).forEach((d, di) => {
        if (p.team === 'Team 1' && di === 4) return;
        if (p.team === 'Team 2' && di === 0) return;
        days[d] = { job: tdJob(pi + di + wi).no, site: sites[(pi + di + wi) % sites.length] };
      });
      rows.push({ id: `${ws}_${p.id}`, doc: { weekStart: ws, employeeId: p.id, userId: p.id, days, testData: true, updatedAt: TS() } });
    });
  });
  return rows;
}

/* ---------- load / remove ---------- */

async function tdWrite(list, col) {
  for (let i = 0; i < list.length; i += 400) {
    const b = db.batch();
    list.slice(i, i + 400).forEach(x => b.set(db.collection(col).doc(x.id), x.doc));
    await b.commit();
  }
}

async function tdLoad() {
  if (!confirm('Add the test people and their sample data for weeks 37 and 38? Nothing real is changed, and you can remove it all again afterwards.')) return;
  const btn = $('tdLoad'); btn.disabled = true;
  try {
    const ws37 = await tdWeekStart(37), ws38 = await tdWeekStart(38);
    tdMsg('Adding people…');
    const profiles = [], employees = [];
    TD_PEOPLE.forEach((p, i) => {
      profiles.push({ id: p.id, doc: { displayName: p.name, role: 'employee', mustChangePassword: false, testData: true, createdAt: TS(), ...(p.flags || {}) } });
      employees.push({ id: p.id, doc: { userId: p.id, displayName: p.name, initials: p.ini, department: '', team: p.team, startDate: '2019-04-01', allowanceDays: 28, carryoverDays: 0, accrualDays: 0, longServiceDays: 0,
        active: true, timesheetRequired: p.ts, plannerListed: p.plan, plannerOrder: p.plan ? i + 1 : 0, testData: true } });
    });
    await tdWrite(profiles, 'profiles');
    await tdWrite(employees, 'employees');
    tdMsg('Adding timesheets and clock cards…');
    const { tsDocs, ckDocs } = await tdBuild(ws37, ws38);
    await tdWrite(tsDocs, 'timesheets');
    await tdWrite(ckDocs, 'clockCards');
    tdMsg('Adding holidays, tool requests and planner rows…');
    const h = tdHoliday();
    await tdWrite(h.reqs, 'holidayRequests');
    await tdWrite(h.cal, 'calendarEntries');
    await tdWrite(tdTools(), 'toolRequests');
    await tdWrite(tdPlanner(ws37, ws38), 'plannerRows');
    // the planner's row list: keep the real rows, add the test people after them
    const rs = await db.doc('settings/planner').get();
    const keep = (rs.exists && Array.isArray(rs.data().rows) ? rs.data().rows : []).filter(r => !String(r.id).startsWith('test_'));
    const testRows = TD_PEOPLE.filter(p => p.plan).map((p, i) => ({ id: p.id, name: p.name, team: p.team, userId: p.id, order: 9000 + i }));
    await db.doc('settings/planner').set({ rows: [...keep, ...testRows], updatedAt: TS() }, { merge: true });
    tdMsg(`Done. Added ${TD_PEOPLE.length} test people, ${tsDocs.length} timesheets, ${ckDocs.length} clock cards, ${h.reqs.length} holiday requests, 4 tool requests and planner rows for week 37 (${dateGB(ws37)}) and week 38 (${dateGB(ws38)}). Refresh the other pages to see them.`, 'ok');
  } catch (err) {
    tdMsg('Could not add the test data: ' + (err.code || err.message) + (err.code === 'permission-denied' ? ' – publish the latest firestore.rules in the Firebase console first.' : ''), 'error');
    reportError(err, 'Adding test data');
  } finally { btn.disabled = false; }
}

async function tdRemove() {
  if ($('tdConfirm').value.trim() !== 'REMOVE') return tdMsg('Type REMOVE in the box first.', 'error');
  if (!confirm('Delete all test people and every test timesheet, clock card, holiday request, tool request and planner row? Real data is not touched.')) return;
  const btn = $('tdRemoveBtn'); btn.disabled = true;
  try {
    let total = 0;
    for (const col of TD_COLLECTIONS) {
      tdMsg(`Removing from ${col}…`);
      const snap = await db.collection(col).where('testData', '==', true).get();
      await commitDeletes(snap.docs.map(d => d.ref));
      total += snap.size;
    }
    const rs = await db.doc('settings/planner').get();
    if (rs.exists && Array.isArray(rs.data().rows)) await db.doc('settings/planner').set({ rows: rs.data().rows.filter(r => !String(r.id).startsWith('test_')), updatedAt: TS() }, { merge: true });
    // anything the test people created themselves while you were testing (hours splits have no testData flag)
    const hs = await db.collection('hoursSplit').where('employeeId', '>=', 'test_').where('employeeId', '<', 'test_\uf8ff').get();
    await commitDeletes(hs.docs.map(d => d.ref));
    total += hs.size;
    $('tdConfirm').value = '';
    tdMsg(`Removed ${total} test documents.`, 'ok');
  } catch (err) {
    tdMsg('Could not remove the test data: ' + (err.code || err.message), 'error');
    reportError(err, 'Removing test data');
  } finally { btn.disabled = false; }
}

async function initTestData() {
  const s = await guard({ admin: true });
  if (!s) return;
  await ckTeams();
  const ws37 = await tdWeekStart(37), ws38 = await tdWeekStart(38);
  $('tdWeeks').textContent = `Week 37 starts Monday ${dateGB(ws37)} and week 38 starts Monday ${dateGB(ws38)}.`;
  $('tdPeople').innerHTML = TD_PEOPLE.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.team)}</td><td>${esc(p.note)}</td></tr>`).join('');
}

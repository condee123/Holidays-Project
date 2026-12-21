/* ==========================================================================
   Holiday Tracker – Firebase (Auth + Firestore, compat SDK)
   One script for every page. Each page sets <body data-page="..."> and this
   file runs the matching init function.
   ========================================================================== */

const auth = firebase.auth();
let db = firebase.firestore();   // swapped for a view-only copy while an admin is viewing as an employee
// Phones on mobile data or behind proxies often stall on Firestore's streaming connection (long blank waits, or a
// page that only works after a refresh). Plain long-polling is slightly slower on a perfect connection but reliable.
try { db.settings({ experimentalForceLongPolling: true, useFetchStreams: false }); } catch (_) { /* already started */ }

// A visible "loading" strip so a slow connection never looks like a blank page, with a Retry button if it takes long
let loadTimer = null;
function showLoading() {
  if (document.getElementById('loadingBar')) return;
  const bar = document.createElement('div');
  bar.id = 'loadingBar'; bar.className = 'loadbar'; bar.setAttribute('role', 'status');
  bar.innerHTML = '<span class="spin" aria-hidden="true"></span><span id="loadingText">Loading, please wait…</span>';
  document.body.prepend(bar);
  loadTimer = setTimeout(() => {
    const t = document.getElementById('loadingText');
    if (t) t.innerHTML = 'Still loading, the connection looks slow. <button type="button" class="small" data-action="reload">Try again</button>';
  }, 8000);
}
function hideLoading() {
  clearTimeout(loadTimer);
  const bar = document.getElementById('loadingBar');
  if (bar) bar.remove();
}
function showLoadError(err) {
  hideLoading();
  const bar = document.createElement('div');
  bar.className = 'loadbar error'; bar.setAttribute('role', 'alert');
  bar.innerHTML = 'This page could not finish loading (' + esc((err && (err.code || err.message)) || 'unknown problem') + '). <button type="button" class="small" data-action="reload">Try again</button>';
  document.body.prepend(bar);
}
// Retry a read a couple of times: the first attempt on a phone often fails while the connection is waking up
async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (err) { last = err; if (err && err.code === 'permission-denied') throw err; await sleep(700 * (i + 1)); }
  }
  throw last;
}
const TS = () => firebase.firestore.FieldValue.serverTimestamp();

const APP_VERSION = '54';
const DEFAULT_PW = '000000';
const DISPLAY_NAME = 'Calendar';   // the read-only login used on the office TV
const TEST_NAME = 'Test';          // the admin login used for testing (it can view the site as any employee)
const VIEW_KEY = 'viewAs';         // sessionStorage: the employee id an admin is currently viewing as
const homeFor = role => (role === 'admin' ? 'admin.html' : role === 'display' ? 'calendar.html' : 'employee.html');
// Where people land after signing in: the home page with the two projects (the TV login goes to the calendar)
const landingFor = role => (role === 'display' ? 'calendar.html' : 'home.html');
const page = document.body.dataset.page;

/* ---------- small helpers ---------- */

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const fmt = n => String(Math.round((Number(n) || 0) * 10) / 10);
const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
const dateGB = s => (s ? new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/* ---------- week and date helpers (Timesheet Log and Weekly Planner) ---------- */

const DAY_MS = 864e5;
const parseDate = s => new Date(s + 'T12:00:00');
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return iso(d); };
const mondayOf = s => addDays(s, -((parseDate(s).getDay() + 6) % 7));
const weekDates = ws => [0, 1, 2, 3, 4, 5, 6].map(n => addDays(ws, n));
const dayName = s => parseDate(s).toLocaleDateString('en-GB', { weekday: 'long' });
const shortDate = s => parseDate(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function say(id, text, type) {
  const el = $(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'note' + (type ? ' note--' + type : '');
}

// Shows a red bar at the top of the page, so a failure is never silent
function reportError(err, context) {
  console.error(context || '', err);
  let bar = $('errorBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'errorBar';
    bar.className = 'banner';
    bar.setAttribute('role', 'alert');
    document.body.prepend(bar);
  }
  const hint = err && err.code === 'permission-denied'
    ? ' Firestore blocked the request: publish the latest firestore.rules in the Firebase console.' : '';
  bar.textContent = (context ? context + ': ' : '') + (err && err.message ? err.message : String(err)) + hint;
}

window.addEventListener('unhandledrejection', e => reportError(e.reason, 'Something went wrong'));

// "Connor Dennison" -> connor.dennison@holiday.company.invalid ; a real email is used as typed
const nameToMail = n => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') + '@holiday.company.invalid';
const loginEmail = v => (v.includes('@') ? v.trim().toLowerCase() : nameToMail(v));

function makeInitials(name, taken) {
  const parts = name.trim().split(/\s+/);
  const first = parts[0][0].toUpperCase();
  const last = parts[parts.length - 1];
  let ini = first + last[0].toUpperCase();
  for (let i = 1; taken.has(ini) && i < last.length; i++) ini = first + last[0].toUpperCase() + last.slice(1, i + 1).toLowerCase();
  return ini;
}

// Employee records can be incomplete (older imports, hand-made documents), so every
// read goes through this: missing names or figures never break a page.
function normEmp(id, d) {
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const name = String(d.displayName || d.name || d.fullName || '').trim();
  return {
    ...d, id, displayName: name, hasName: !!name,
    initials: d.initials || (name ? makeInitials(name, new Set()) : '?'),
    team: d.team || '5-Day Week', department: d.department || '', startDate: d.startDate || '',
    timesheetRequired: d.timesheetRequired === true,
    plannerListed: d.plannerListed === true, plannerOrder: Number.isFinite(Number(d.plannerOrder)) && d.plannerOrder !== '' && d.plannerOrder !== null && d.plannerOrder !== undefined ? Number(d.plannerOrder) : 9999,
    allowanceDays: num(d.allowanceDays), carryoverDays: num(d.carryoverDays),
    accrualDays: num(d.accrualDays), longServiceDays: num(d.longServiceDays)
  };
}

// Named people alphabetically, unnamed records last
const byName = (a, b) => (a.hasName === b.hasName ? a.displayName.localeCompare(b.displayName) : a.hasName ? -1 : 1);

/* ---------- click delegation (no inline onclick handlers) ---------- */

const ACTIONS = {
  logout,
  reload: () => location.reload(),
  'viewas-exit': () => { setViewAs(''); location.href = 'home.html'; },
  resetPw,
  'cal-prev': () => changeMonth(-1),
  'cal-next': () => changeMonth(1),
  'tv-today': () => { tvStart = null; drawTv(); },
  'cal-today': () => { monthDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1); draw(); },
  'cal-goto': el => gotoMonth(el.dataset.date),
  approve: el => review(el.dataset.id, 'approved'),
  reject: el => review(el.dataset.id, 'rejected'),
  'log-delete': el => deleteLog(el.dataset.id),
  'emp-remove': el => removeEmployee(el.dataset.id),
  'emp-rename': el => openRename(el.dataset.id),
  'rename-save': () => saveRename(),
  'rename-cancel': () => closeRename(),
  'wipe-holidays': wipeHolidays,
  'rota-rebuild': rebuildRota,
  'save-employees': saveEmployees,
  'sync-names': syncNamesClicked,
  'apply-bh-rules': applyBankHolidayRules,
  'create-display': createDisplayUser,
  'create-test': createTestUser,
  'pw-reset': el => pwReset(el.dataset.uid, el.dataset.req),
  'pw-reset-pick': () => pwReset($('pwWho').value, null),
  'pw-dismiss': el => pwDismiss(el.dataset.req),
  'pw-random': pwRandom
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action]) ACTIONS[el.dataset.action](el);
});

/* ---------- settings, rota, working-day maths ---------- */

const DEFAULT_SETTINGS = {
  holidayYearStart: '2027-01-01', holidayYearEnd: '2027-12-31',
  initialAllowanceTeams: 28, initialAllowanceFiveDay: 28, bankHolidayCount: 8,
  team1Accrual: 3, team2Accrual: 4,
  bankHolidayRule: 1,   // 2 = bank holidays come off the allowance on working days, no days in lieu
  leaveTypes: ['Annual Leave', 'Sick Leave', 'Public Holiday', 'Unpaid', 'Other'],
  teams: ['5-Day Week', 'Office Staff', 'Design Team', 'Team 1', 'Team 2']
};

// Things that rarely change (company settings, the rota, bank holidays, the name list) are kept on the device for
// 10 minutes, so most page loads skip those database reads. Admin changes clear the saved copies straight away.
const MEMO_TTL = 10 * 60 * 1000;
const LONG_TTL = 12 * 60 * 60 * 1000;   // things that change a few times a year (rota, bank holidays)
async function memo(key, fetcher, ttl = MEMO_TTL) {
  try {
    const raw = localStorage.getItem('mc:' + key);
    if (raw) { const o = JSON.parse(raw); if (Date.now() - o.t < ttl) return o.v; }
  } catch (_) { /* storage unavailable: just fetch */ }
  const v = await fetcher();
  if (v === null || v === undefined) return v;   // nothing to remember yet
  try { localStorage.setItem('mc:' + key, JSON.stringify({ t: Date.now(), v })); } catch (_) { /* full or blocked: fine */ }
  return v;
}
function bustCache() {
  try { Object.keys(localStorage).filter(k => k.startsWith('mc:')).forEach(k => localStorage.removeItem(k)); } catch (_) { /* ignore */ }
}

let _settings = null;
async function getSettings() {
  if (_settings) return _settings;
  try {
    const data = await memo('settings', async () => { const snap = await db.doc('settings/company').get(); return snap.exists ? snap.data() : {}; });
    _settings = { ...DEFAULT_SETTINGS, ...data };
    // the two newer teams (and any team an admin adds) always appear, even if older saved settings do not list them
    _settings.teams = [...new Set([...DEFAULT_SETTINGS.teams, ...(Array.isArray(data.teams) ? data.teams : [])])];
    return _settings;
  } catch (err) {
    reportError(err, 'Could not load the company settings (using defaults)');
    return DEFAULT_SETTINGS;
  }
}

// The whole rota is kept in ONE document (settings/rotaAll) so a page load costs 1 read instead of ~365.
// It is built automatically the first time an administrator loads a page that needs the rota (or with the button
// on Admin Tools after the rota has been changed).
async function buildRotaDoc() {
  const snap = await db.collection('rotaDays').get();
  const days = {};
  snap.docs.forEach(d => { days[d.id] = d.data(); });
  await db.doc('settings/rotaAll').set({ days, count: snap.size, builtAt: TS() });
  bustCache();
  return days;
}

async function getRota(from, to) {
  const all = await memo('rotaAll', async () => {
    const d = await db.doc('settings/rotaAll').get();
    return d.exists && d.data().days ? d.data().days : null;
  }, LONG_TTL);
  const pick = days => { const map = {}; Object.keys(days).forEach(k => { if (k >= from && k <= to) map[k] = days[k]; }); return map; };
  if (all) return pick(all);
  // Summary document not built yet: an admin builds it now; everyone else reads the days they need
  if (window._isAdminSession) {
    try { return pick(await buildRotaDoc()); } catch (err) { console.warn('Rota summary not built:', err.message); }
  }
  return memo(`rota:${from}:${to}`, async () => {
    const snap = await db.collection('rotaDays')
      .orderBy(firebase.firestore.FieldPath.documentId()).startAt(from).endAt(to).get();
    const map = {};
    snap.docs.forEach(d => { map[d.id] = d.data(); });
    return map;
  }, LONG_TTL);
}

async function getRotaSafe(set) {
  try { return await getRota(set.holidayYearStart, set.holidayYearEnd); }
  catch (err) { reportError(err, 'Could not load the rota'); return {}; }
}

// Christmas shutdown periods: two boxes entered by an admin on the Employees page
function getShutdowns(set) {
  if (Array.isArray(set.shutdowns)) return set.shutdowns;
  return [
    { label: 'Christmas shutdown 2026–2027', start: '', end: '' },
    { label: 'Christmas shutdown 2027–2028', start: set.shutdownStart || '', end: set.shutdownEnd || '' }
  ];
}

function inShutdown(dateStr, set) {
  return getShutdowns(set).some(s => s.start && s.end && dateStr >= s.start && dateStr <= s.end);
}

function isWeekend(dateStr) {
  const dow = new Date(dateStr + 'T12:00:00').getDay();
  return dow === 0 || dow === 6;
}

// A day this team would normally work (not a weekend, bank holiday or their rest day)
function isWorkingDay(dateStr, team, rota) {
  if (isWeekend(dateStr)) return false;
  const r = rota[dateStr];
  if (!r) return true;
  if (r.bankHoliday) return false;
  if (team === 'Team 1' && r.team1Off) return false;
  if (team === 'Team 2' && r.team2Off) return false;
  return true;
}

// A day an employee can book as leave: a working day that is not in a shutdown
function isLeaveDay(dateStr, team, rota, set) {
  return isWorkingDay(dateStr, team, rota) && !inShutdown(dateStr, set);
}

function leaveDays(a, b, team, rota, set) {
  const d = new Date(a + 'T12:00:00'), end = new Date(b + 'T12:00:00');
  let n = 0;
  while (d <= end) { if (isLeaveDay(iso(d), team, rota, set)) n++; d.setDate(d.getDate() + 1); }
  return n;
}

// Working days inside the holiday year that fall in a shutdown: these come off everyone's allowance
function shutdownDays(team, set, rota) {
  const days = new Set();
  getShutdowns(set).forEach(s => {
    if (!s.start || !s.end) return;
    const d = new Date(s.start + 'T12:00:00'), end = new Date(s.end + 'T12:00:00');
    while (d <= end) {
      const k = iso(d);
      if (k >= set.holidayYearStart && k <= set.holidayYearEnd && isWorkingDay(k, team, rota)) days.add(k);
      d.setDate(d.getDate() + 1);
    }
  });
  return days.size;
}

// Bank holidays in the holiday year that fall on a day this team normally works.
// These come off the allowance. One on a rest day costs nothing and earns no day in lieu.
function bankHolidayDays(team, set, rota) {
  let n = 0;
  Object.entries(rota).forEach(([k, r]) => {
    if (!r.bankHoliday || k < set.holidayYearStart || k > set.holidayYearEnd || isWeekend(k)) return;
    if (team === 'Team 1' && r.team1Off) return;
    if (team === 'Team 2' && r.team2Off) return;
    n++;
  });
  return n;
}

function longServiceDays(start, set) {
  if (!start) return 0;
  const a = new Date(start + 'T12:00:00'), b = new Date(set.holidayYearStart + 'T12:00:00');
  let y = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) y--;
  return y >= 20 ? 5 : y >= 15 ? 3 : y >= 10 ? 2 : y >= 5 ? 1 : 0;
}

function defaultsFor(team, start, set) {
  const initial = (team === 'Team 1' || team === 'Team 2') ? set.initialAllowanceTeams : set.initialAllowanceFiveDay;   // every team except Team 1 and Team 2 is on a 5-day week
  const rules2 = set.bankHolidayRule === 2;
  return {
    // New rules: the full allowance, with bank holidays deducted separately. Old rules: bank holidays pre-deducted.
    allowanceDays: rules2 ? initial : initial - set.bankHolidayCount,
    accrualDays: rules2 ? 0 : (team === 'Team 1' ? set.team1Accrual : team === 'Team 2' ? set.team2Accrual : 0),
    longServiceDays: longServiceDays(start, set)
  };
}

// Days taken off the allowance by a request (a birthday day is not deducted)
const deducted = r => (r.deduct !== undefined ? r.deduct : r.days);

/* Paid and unpaid holiday. Employees may book more than their entitlement. The entitlement is used up in date
   order, so the earliest holidays in the year are paid and anything after it runs out is unpaid.
   items: [{ key, date, days }]. pool: entitlement left once bank holidays and shutdown are taken. */
function allocateLeave(items, pool) {
  const sorted = items.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.key).localeCompare(String(b.key)));
  let left = Math.max(0, pool);
  const out = {};
  sorted.forEach(it => {
    const paid = Math.min(it.days, left);
    left = Math.round((left - paid) * 100) / 100;
    out[it.key] = { paid, unpaid: Math.round((it.days - paid) * 100) / 100 };
  });
  return out;
}

// The last n leave days of a request: entitlement is used from the first day, so the unpaid days come at the end
function lastLeaveDays(a, b, team, rota, set, unpaid) {
  const n = Math.ceil((unpaid || 0) - 0.001);
  if (n <= 0) return [];
  const days = [], d = new Date(a + 'T12:00:00'), end = new Date(b + 'T12:00:00');
  while (d <= end) { if (isLeaveDay(iso(d), team, rota, set)) days.push(iso(d)); d.setDate(d.getDate() + 1); }
  return days.slice(-n);
}

// Warnings to show when a new request would be unpaid, or would push a later holiday into unpaid
function unpaidWarnings(t, item) {
  const before = allocateLeave(t.items, t.pool);
  const after = allocateLeave([...t.items, item], t.pool);
  const self = after[item.key].unpaid;
  const displaced = t.items.filter(it => after[it.key].unpaid > before[it.key].unpaid + 0.001);
  const out = [];
  if (self > 0) {
    out.push(`All of your holiday entitlement has been used. ${fmt(self)} of these ${fmt(item.days)} day(s) will be unpaid.`);
  }
  if (displaced.length) {
    const list = displaced.map(it => `${dateGB(it.date)}${it.label ? ' (' + it.label + ')' : ''}`).join(', ');
    const extra = sum(displaced, it => after[it.key].unpaid - before[it.key].unpaid);
    out.push(`Entitlement is used in date order, so this request uses entitlement before your later holiday on ${list}. ${fmt(extra)} day(s) of that will become unpaid. Entitlement must be taken before unpaid holidays can be used.`);
  }
  return out;
}

function summarise(emp, reqs, logs, set, rota) {
  const inYear = d => d >= set.holidayYearStart && d <= set.holidayYearEnd;
  const rules2 = set.bankHolidayRule === 2;
  const logged = sum(logs.filter(l => l.leaveType === 'Annual Leave' && inYear(l.date)), l => l.days);
  const approved = sum(reqs.filter(r => r.status === 'approved' && inYear(r.startDate)), deducted);
  const pending = sum(reqs.filter(r => r.status === 'pending' && inYear(r.startDate)), deducted);
  const shutdown = shutdownDays(emp.team, set, rota || {});
  const bank = rules2 ? bankHolidayDays(emp.team, set, rota || {}) : 0;
  const sick = logs.filter(l => l.leaveType === 'Sick Leave');
  const sickDays = sum(sick, l => l.days);
  // Old rules (before an admin applies the new ones) still add the stored in-lieu days
  const total = emp.allowanceDays + emp.carryoverDays + emp.longServiceDays + (rules2 ? 0 : emp.accrualDays);
  const booked = logged + approved;
  const used = booked + shutdown + bank;
  const items = [
    ...logs.filter(l => l.leaveType === 'Annual Leave' && inYear(l.date)).map((l, i) => ({ key: 'log:' + (l.id || i), date: l.date, days: l.days, label: 'recorded leave' })),
    ...reqs.filter(r => (r.status === 'approved' || r.status === 'pending') && inYear(r.startDate) && deducted(r) > 0)
      .map(r => ({ key: r.id, date: r.startDate, days: deducted(r), label: (r.endDate && r.endDate !== r.startDate ? 'to ' + dateGB(r.endDate) : '') }))
  ];
  const pool = total - shutdown - bank;
  const alloc = allocateLeave(items, pool);
  const unpaid = sum(Object.values(alloc), a => a.unpaid);
  return {
    total, booked, shutdown, bank, used, pending, items, pool, alloc, unpaid,
    available: total - used - pending,
    rules2, accrual: rules2 ? 0 : emp.accrualDays,
    sickDays, bradford: sick.length * sick.length * sickDays
  };
}

const bfClass = b => (b >= 900 ? 'bf-red' : b >= 100 ? 'bf-orange' : b >= 45 ? 'bf-amber' : '');

/* ---------- auth ---------- */

function currentUser() {
  return new Promise(res => { const off = auth.onAuthStateChanged(u => { off(); res(u); }); });
}

async function guard(opts = {}) {
  showLoading();
  const user = await currentUser();
  if (!user) { location.href = 'index.html'; return; }

  const realDb = db;
  // Ask for the profile and the person's employee record at the same time (the usual case)
  const empP = realDb.collection('employees').where('userId', '==', user.uid).limit(1).get().catch(() => null);
  const ps = await withRetry(() => realDb.collection('profiles').doc(user.uid).get());
  if (!ps.exists || ps.data().loginRetired) { await auth.signOut(); location.href = 'index.html'; return; }
  let realProfile = ps.data();
  // After a password reset the person signs in with a new login whose small profile points at their real one
  // (dataUid). Everything (data, role, permissions) then lives under that original id.
  const dataUid = realProfile.dataUid || user.uid;
  if (realProfile.dataUid) {
    const rp = await withRetry(() => realDb.collection('profiles').doc(realProfile.dataUid).get());
    if (!rp.exists) { await auth.signOut(); location.href = 'index.html'; return; }
    realProfile = { ...rp.data(), mustChangePassword: realProfile.mustChangePassword === true };
  }

  // An admin can view the site as any employee (view only). Nothing is changed in the database.
  let viewing = null;
  const viewId = realProfile.role === 'admin' ? getViewAs() : '';
  if (viewId) {
    try {
      const es = await realDb.collection('employees').doc(viewId).get();
      if (es.exists) {
        const e = normEmp(es.id, es.data());
        let tp = null;
        if (e.userId) { const tps = await realDb.collection('profiles').doc(e.userId).get(); if (tps.exists) tp = tps.data(); }
        viewing = { emp: e, p: tp || { displayName: e.displayName, role: 'employee', plannerAccess: 'none' } };
      } else setViewAs('');
    } catch (err) { console.warn('Could not view as that employee:', err.message); setViewAs(''); }
  }

  const p = viewing ? { ...viewing.p, role: 'employee' } : realProfile;
  const uid = viewing ? (viewing.emp.userId || viewing.emp.id) : dataUid;

  if (!viewing && p.mustChangePassword && page !== 'change') { location.href = 'change-password.html'; return; }
  if (p.role === 'display' && page !== 'calendar') { location.href = 'calendar.html'; return; }
  // Timesheet reviewers: admins, plus people an admin has given the timesheet editor permission to
  if (opts.tsEditor && p.role !== 'admin' && p.timesheetEditor !== true) { location.href = 'home.html'; return; }
  // Tool request managers: admins, plus people an admin has ticked on the Tool Requests people page
  if (opts.toolAdmin && p.role !== 'admin' && p.toolAdmin !== true) { location.href = 'home.html'; return; }
  // Clock cards: administrators and the people nominated to enter or approve them
  if (opts.clock && p.role !== 'admin' && p.clockEntry !== true && p.clockApprove !== true) { location.href = 'home.html'; return; }
  // Holiday approvals: administrators, plus people an administrator has ticked on the Permissions page
  if (opts.holidayStaff && p.role !== 'admin' && p.holidayApprover !== true) { location.href = homeFor(p.role); return; }
  // Sage payroll export: administrators, clock card approvers and people ticked on the Permissions page
  if (opts.payroll && p.role !== 'admin' && p.payrollExport !== true && p.clockApprove !== true) { location.href = landingFor(p.role); return; }
  // Hours split and Check hours: administrators, plus people ticked on the Permissions page
  if (opts.hoursSplit && p.role !== 'admin' && p.hoursSplit !== true) { location.href = landingFor(p.role); return; }
  if (opts.hoursCheck && p.role !== 'admin' && p.hoursCheck !== true) { location.href = landingFor(p.role); return; }
  if (opts.admin && p.role !== 'admin') { location.href = /^(ts|pl|tl|ad|ck)-/.test(page || '') ? landingFor(p.role) : homeFor(p.role); return; }

  let emp;
  if (viewing) emp = viewing.emp;
  else {
    const eq = dataUid === user.uid && (await empP) ? await empP : await realDb.collection('employees').where('userId', '==', dataUid).limit(1).get();
    emp = eq.empty ? null : normEmp(eq.docs[0].id, eq.docs[0].data());
  }

  if (viewing) db = viewOnly(realDb);
  buildNav(p, emp);
  window._isAdminSession = realProfile.role === 'admin' && !viewing;
  if (realProfile.role === 'admin') mountViewAs(realDb, viewing);
  if (p.role === 'admin') keepNameListFresh();
  hideLoading();
  const session = { user: viewing || dataUid !== user.uid ? { ...user, uid } : user, p, emp, viewing: !!viewing };
  if (window.ONCALL_HOOK) window.ONCALL_HOOK(session);   // on-call banners (assets/oncall.js)
  return session;
}

/* ---------- view as (admin only) ---------- */

function getViewAs() { try { return sessionStorage.getItem(VIEW_KEY) || ''; } catch (_) { return ''; } }
function setViewAs(id) { try { if (id) sessionStorage.setItem(VIEW_KEY, id); else sessionStorage.removeItem(VIEW_KEY); } catch (_) { /* ignore */ } }

// A copy of the database that can read but never write, used while viewing as someone else
function viewOnly(real) {
  const WRITES = new Set(['set', 'update', 'delete', 'add', 'commit', 'runTransaction']);
  const blocked = () => {
    const e = new Error('View only: nothing is saved while you are viewing as someone else.');
    e.code = 'view-only';
    return Promise.reject(e);
  };
  const wrap = t => new Proxy(t, {
    get(target, key) {
      if (WRITES.has(key)) return blocked;
      const v = target[key];
      if (typeof v !== 'function') return key === 'ref' && v ? wrap(v) : v;
      return (...args) => {
        const r = v.apply(target, args);
        return r && typeof r === 'object' && !(r instanceof Promise) && (typeof r.get === 'function' || typeof r.where === 'function' || typeof r.set === 'function') ? wrap(r) : r;
      };
    }
  });
  return wrap(real);
}

// Banner while viewing as someone, plus the "View as" switcher in the top bar (admins only)
async function mountViewAs(realDb, viewing) {
  const nav = $('nav');
  if (!nav) return;
  if (viewing) {
    document.body.classList.add('is-viewas');
    document.body.insertAdjacentHTML('afterbegin',
      `<div class="viewas-banner" role="status">Viewing as <b>${esc(viewing.emp.displayName)}</b> · view only, nothing here is saved <button type="button" class="small" data-action="viewas-exit">Back to my own view</button></div>`);
  }
  const wrapEl = document.createElement('label');
  wrapEl.className = 'viewas';
  wrapEl.innerHTML = '<span>View as</span><select id="viewAs" aria-label="View the site as an employee"><option value="">My own view</option></select>';
  const out = nav.querySelector('[data-action="logout"]');
  nav.insertBefore(wrapEl, out);
  const sel = wrapEl.querySelector('select');
  sel.onchange = () => { setViewAs(sel.value); location.href = 'home.html'; };
  try {
    // The list of names is remembered for 30 minutes in this browser instead of being read on every page
    const list = await memo('viewas', async () => {
      const snap = await realDb.collection('employees').get();
      return snap.docs.map(d => normEmp(d.id, d.data())).filter(e => e.active !== false && e.hasName).sort(byName).map(e => ({ id: e.id, displayName: e.displayName }));
    }, 30 * 60 * 1000);
    sel.insertAdjacentHTML('beforeend', list.map(e => `<option value="${esc(e.id)}">${esc(e.displayName)}</option>`).join(''));
    sel.value = viewing ? viewing.emp.id : '';
  } catch (err) { console.warn('Could not list employees for View as:', err.message); }
}

// Admins refresh the public sign-in name list at most once a day per browser (the Employees page has a button for it any time)
function keepNameListFresh() {
  try {
    const last = Number(localStorage.getItem('namesSyncedAt') || 0);
    if (Date.now() - last < 24 * 60 * 60 * 1000) return;
    syncDirectory()
      .then(() => localStorage.setItem('namesSyncedAt', String(Date.now())))
      .catch(err => console.warn('Sign-in name list not refreshed:', err.message));
  } catch (_) { /* storage unavailable */ }
}

function buildNav(p, emp) {
  const nav = $('nav');
  if (!nav) return;
  const brand = document.querySelector('.brand');
  const out = '<button type="button" class="ghost small" data-action="logout">Log out</button>';
  const area = page || '';

  if (p.role === 'display') {
    nav.innerHTML = out;
    if (brand) { brand.textContent = 'Holiday Calendar'; brand.removeAttribute('href'); }
    return;
  }
  if (area === 'home') {
    nav.innerHTML = out;
    if (brand) { brand.textContent = 'Company Portal'; brand.removeAttribute('href'); }
    return;
  }

  const here = location.pathname.split('/').pop() || 'index.html';
  const admin = p.role === 'admin';
  const links = [['home.html', 'Home']];
  if (area.startsWith('ts-')) {
    const reviewer = admin || p.timesheetEditor === true;
    if (reviewer) links.push(['timesheet-admin.html', 'Review timesheets']);
    if (admin || p.hoursSplit === true) links.push(['hours-split.html', 'Hours split']);
    if (admin || p.hoursCheck === true) links.push(['hours-check.html', 'Check hours']);
    if (reviewer) links.push(['filemaker-export.html', 'Export to FileMaker'], ['timesheet-export-test.html', 'Export test']);
    if (emp && (admin || emp.timesheetRequired)) links.push(['timesheet.html', 'My timesheet']);
    if (admin) links.push(['timesheet-people.html', 'Who fills in timesheets']);
    if (brand) { brand.textContent = admin ? 'Timesheet Log · Admin' : reviewer ? 'Timesheet Log · Review' : 'Timesheet Log'; brand.href = 'home.html'; }
  } else if (area.startsWith('ad-')) {
    links.push(['admin-tools.html', 'Admin Tools'], ['admin-permissions.html', 'Permissions'], ['admin-teams.html', 'Teams and hours']);
    if (brand) { brand.textContent = 'Admin Tools'; brand.href = 'home.html'; }
  } else if (area.startsWith('ck-')) {
    if (admin || p.clockEntry === true || p.clockApprove === true) links.push(['clock-cards.html', 'Clock cards'], ['clock-approve.html', 'Approve clock cards']);
    if (admin || p.hoursCheck === true) links.push(['clock-check.html', 'Check hours']);
    if (admin || p.clockApprove === true || p.payrollExport === true) links.push(['clock-export.html', 'Export for Sage']);
    links.push(['clock-month.html', admin || p.clockEntry === true || p.clockApprove === true ? 'Monthly hours' : 'My monthly hours']);
    if (brand) { brand.textContent = 'Clock Cards'; brand.href = 'home.html'; }
  } else if (area.startsWith('tl-')) {
    links.push(['tools.html', 'My requests']);
    if (admin || p.toolAdmin === true) links.push(['tools-admin.html', 'Manage requests']);
    if (brand) { brand.textContent = 'Tool / Workwear Requests'; brand.href = 'home.html'; }
  } else if (area.startsWith('pl-')) {
    links.push(['planner.html', 'Planner']);
    if (admin) links.push(['planner-people.html', 'Planner setup']);
    if (brand) { brand.textContent = admin ? 'Weekly Planner · Admin' : 'Weekly Planner'; brand.href = 'home.html'; }
  } else {
    if (admin) links.push(['admin.html', 'Approvals'], ['employees.html', 'Employees'], ['holiday-log.html', 'Holiday log']);
    else if (p.holidayApprover === true) links.push(['admin.html', 'Approvals']);
    if (!admin || emp) links.push(['employee.html', 'My holidays']);
    links.push(['calendar.html', 'Calendar']);
    if (brand) { brand.textContent = admin ? 'Holiday Tracker · Admin' : 'Holiday Tracker'; brand.href = 'home.html'; }
  }
  nav.innerHTML = links.map(([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ''}>${t}</a>`).join('') + out;
}

async function logout() {
  try { sessionStorage.setItem('justLoggedOut', '1'); } catch (_) { /* ignore */ }
  setViewAs('');
  bustCache();
  // Never let a slow sign-out leave the page hanging
  try { await Promise.race([auth.signOut(), sleep(3000)]); } catch (_) { /* ignore */ }
  location.replace('index.html');
}

// The sign-in dropdown: a listed name, or "use my email" for people with a real login email
function needsEmail() {
  const sel = $('who');
  const opt = sel.options[sel.selectedIndex];
  return sel.value === '__other' || (opt && opt.dataset.email === '1');
}

function loginValue() { return needsEmail() ? $('name').value : $('who').value; }

function toggleOther() {
  const typed = needsEmail();
  $('otherWrap').hidden = !typed;
  $('name').required = typed;
  $('nameLabel').textContent = $('who').value === '__other' ? 'Your name or email address' : 'Your login email address';
}

async function signIn(e, retried) {
  e.preventDefault();
  say('message', '');
  const who = loginValue().trim();
  if (!who) return say('message', 'Please choose your name.', 'error');
  try {
    const sel = $('who'), opt = sel.options[sel.selectedIndex];
    const mail = !needsEmail() && opt && opt.dataset.mail ? opt.dataset.mail : loginEmail(who);   // an alias login after a password reset
    const cred = await auth.signInWithEmailAndPassword(mail, $('pw').value);
    const snap = await db.collection('profiles').doc(cred.user.uid).get();
    if (!snap.exists) { await auth.signOut(); return say('message', 'Account not set up yet. Contact an administrator.', 'error'); }
    let p = snap.data();
    if (p.loginRetired) { await auth.signOut(); return say('message', 'Name or password not recognised.', 'error'); }
    if (p.dataUid) { const rp = await db.collection('profiles').doc(p.dataUid).get(); p = { ...rp.data(), mustChangePassword: p.mustChangePassword === true }; }
    if (p.mustChangePassword) { location.href = 'change-password.html'; return; }
    location.href = landingFor(p.role);
  } catch (err) {
    // The saved name list may be a few minutes old (for example just after a password reset): refresh it once and retry
    if (!retried && /^auth\/(user-not-found|wrong-password|invalid-credential|invalid-login-credentials)$/.test(err.code || '')) {
      const before = $('who').options[$('who').selectedIndex];
      const usedMail = before && before.dataset.mail;
      const keep = $('who').value;
      await loadLoginNames(true);
      $('who').value = keep;
      const after = $('who').options[$('who').selectedIndex];
      if ((after && after.dataset.mail) !== usedMail) return signIn(e, true);
    }
    say('message', err.code === 'auth/too-many-requests' ? 'Too many attempts. Try again later.' : 'Name or password not recognised.', 'error');
  }
}

// Forgotten password. The site has no working email, so choosing your name sends a request to the administrators,
// who reset it and tell you a temporary password. (A real email address still gets the normal reset email.)
async function resetPw() {
  const typed = needsEmail() ? $('name').value.trim() : '';
  if (typed.includes('@')) {
    try { await auth.sendPasswordResetEmail(typed); } catch (_) { /* don't reveal whether the account exists */ }
    return say('message', 'If that account exists, a reset email has been sent.', 'ok');
  }
  const name = (needsEmail() ? typed : $('who').value).trim();
  if (!name || $('who').value === '') return say('message', 'Choose your name in the list first, then press the button again.', 'error');
  try {
    await db.collection('passwordRequests').doc(name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).set({ displayName: name, requestedAt: TS(), status: 'open' });
  } catch (err) {
    if (err.code !== 'permission-denied') return say('message', 'Could not send the request (' + (err.code || err.message) + '). Please tell an administrator.', 'error');
    // A request for this name is already waiting: that is fine
  }
  say('message', 'Your request has been sent to the administrators. They will reset your password and tell you a temporary one; you will then be asked to choose your own.', 'ok');
}

// Admin: password requests and resets (Employees page). The reset itself runs in a Cloud Function, because only
// the Firebase Admin SDK is allowed to change somebody else's password.
let PWR = [];
async function renderPwResets() {
  if (!$('pwRows')) return;
  try {
    const [rq, pr] = await Promise.all([db.collection('passwordRequests').get(), db.collection('profiles').get()]);
    PWR = rq.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.status === 'open')
      .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
    const byName = {};
    pr.docs.forEach(d => { byName[String(d.data().displayName || '').toLowerCase()] = d.id; });
    const people = pr.docs.map(d => ({ uid: d.id, ...d.data() })).filter(x => x.displayName && x.role !== 'display')
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    $('pwRows').innerHTML = PWR.length ? PWR.map(x => {
      const uid = byName[String(x.displayName).toLowerCase()];
      const when = x.requestedAt && x.requestedAt.toDate ? x.requestedAt.toDate().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      return `<tr><td data-label="Name"><b>${esc(x.displayName)}</b></td><td data-label="Asked">${esc(when)}</td><td data-label="">` +
        (uid ? `<button type="button" class="small" data-action="pw-reset" data-uid="${esc(uid)}" data-req="${esc(x.id)}">Reset password</button> ` : '<span class="note">No matching login</span> ') +
        `<button type="button" class="small ghost" data-action="pw-dismiss" data-req="${esc(x.id)}">Dismiss</button></td></tr>`;
    }).join('') : '<tr><td colspan="3" class="note">No password requests waiting.</td></tr>';
    $('pwWho').innerHTML = '<option value="">Choose a person…</option>' + people.map(x => `<option value="${esc(x.uid)}">${esc(x.displayName)}</option>`).join('');
  } catch (err) {
    $('pwRows').innerHTML = `<tr><td colspan="3" class="note--error">Could not load requests: ${esc(err.code || err.message)}</td></tr>`;
  }
}

// Sets a temporary password chosen by the admin. A website cannot change another person's password without a
// paid server function, so instead the person gets a NEW sign-in (a hidden alias) with the temporary password.
// Their data stays where it is, and the old sign-in is switched off (firestore.rules refuses retired logins).
async function pwReset(uid, reqId) {
  const temp = $('pwTemp').value.trim();
  if (!uid) return say('pwNote', 'Choose a person first.', 'error');
  if (temp.length < 6) return say('pwNote', 'Type a temporary password of at least 6 characters first.', 'error');
  if (temp.length > 40) return say('pwNote', 'That temporary password is too long.', 'error');
  if (uid === window._me) return say('pwNote', 'That is your own login. Use "Change password" instead.', 'error');
  if (!confirm('Set this temporary password? Their current password will stop working.')) return;
  say('pwNote', 'Setting the temporary password…');
  const sec = firebase.initializeApp(firebase.app().options, 'pw-' + Date.now());
  try {
    const ps = await db.collection('profiles').doc(uid).get();
    if (!ps.exists || ps.data().dataUid) throw new Error('That person has no login.');
    const name = ps.data().displayName || '';
    const mail = nameToMail(name).replace('@', '.r' + Date.now().toString(36) + '@');
    const cred = await sec.auth().createUserWithEmailAndPassword(mail, temp);
    const olds = await db.collection('profiles').where('dataUid', '==', uid).get();
    const b = db.batch();
    b.set(db.collection('profiles').doc(cred.user.uid), { dataUid: uid, forName: name, mustChangePassword: true, createdAt: TS() });
    b.update(db.collection('profiles').doc(uid), { loginRetired: true });
    olds.docs.forEach(d => b.update(d.ref, { loginRetired: true }));
    b.set(db.collection('loginDirectory').doc(uid), { displayName: name, loginMail: mail }, { merge: true });
    if (reqId) b.delete(db.collection('passwordRequests').doc(reqId));
    await b.commit();
    $('pwResult').hidden = false;
    $('pwResult').innerHTML = `Temporary password for <b>${esc(name)}</b>: <code class="temp">${esc(temp)}</code><br>` +
      'Tell them this password now (sign in by choosing their name as usual). They will be asked to choose their own straight away.';
    $('pwTemp').value = '';
    say('pwNote', 'Done.', 'ok');
    renderPwResets();
  } catch (err) {
    say('pwNote', err.code === 'auth/operation-not-allowed' ? 'Email/password sign-in is switched off in Firebase.' :
      err.code === 'permission-denied' ? 'Firestore blocked it: publish the latest firestore.rules in the Firebase console.' : 'Could not set the password: ' + (err.message || err.code), 'error');
  } finally { try { await sec.auth().signOut(); await sec.delete(); } catch (_) { /* ignore */ } }
}

function pwRandom() { $('pwTemp').value = String(Math.floor(Math.random() * 900000) + 100000); }

async function pwDismiss(reqId) {
  try { await db.collection('passwordRequests').doc(reqId).delete(); renderPwResets(); }
  catch (err) { say('pwNote', 'Could not dismiss: ' + (err.code || err.message), 'error'); }
}

// Public list of names for the sign-in dropdown (loginDirectory holds display names only)
async function fetchLoginPeople(fresh) {
  if (fresh) { try { localStorage.removeItem('mc:loginPeople'); } catch (_) { /* ignore */ } }
  return memo('loginPeople', async () => {
    const snap = await db.collection('loginDirectory').get();
    return snap.docs.map(d => d.data()).filter(x => x.displayName).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, 2 * 60 * 1000);   // short: a password reset must reach phones quickly
}

async function loadLoginNames(fresh) {
  const sel = $('who');
  const other = '<option value="__other">My name isn\u2019t listed / use my email</option>';
  try {
    const people = await fetchLoginPeople(fresh);
    sel.innerHTML = '<option value="">Select your name…</option>' +
      people.map(x => `<option${x.loginMail ? ` data-mail="${esc(x.loginMail)}"` : x.emailLogin ? ' data-email="1"' : ''}>${esc(x.displayName)}</option>`).join('') + other;
    if (!people.length) {
      sel.value = '__other';
      say('message', 'The name list has not been set up yet. Type your name below; an administrator can fill the list from the Employees page.');
    }
  } catch (err) {
    sel.innerHTML = other;
    sel.value = '__other';
    say('message', 'Could not load the list of names (' + (err.code || err.message) + '). Type your name instead.', 'error');
  }
  toggleOther();
}

async function initLogin() {
  $('login').onsubmit = signIn;
  $('who').onchange = toggleOther;
  if ($('setupBtn')) $('setupBtn').onclick = runSetup;
  setViewAs('');

  let justLeft = false;
  try { justLeft = !!sessionStorage.getItem('justLoggedOut'); sessionStorage.removeItem('justLoggedOut'); } catch (_) { /* ignore */ }
  if (!justLeft) {
    const user = await currentUser();
    if (user) {
      try {
        const ps = await db.collection('profiles').doc(user.uid).get();
        if (ps.exists) { location.replace(landingFor(ps.data().role)); return; }
      } catch (_) { /* fall through to the sign-in form */ }
    }
  }
  loadLoginNames();
}

async function initChange() {
  const s = await guard();
  if (!s) return;
  $('change').onsubmit = async ev => {
    ev.preventDefault();
    const a = $('pw1').value, b = $('pw2').value;
    if (a.length < 10) return say('message', 'Use at least 10 characters.', 'error');
    if (a === DEFAULT_PW) return say('message', 'Choose something other than the default password.', 'error');
    if (a !== b) return say('message', 'Passwords do not match.', 'error');
    try {
      await auth.currentUser.updatePassword(a);
      await db.collection('profiles').doc(auth.currentUser.uid).update({ mustChangePassword: false });
      location.href = landingFor(s.p.role);
    } catch (err) {
      if (err.code === 'auth/requires-recent-login') { await auth.signOut(); location.href = 'index.html'; }
      else say('message', err.message, 'error');
    }
  };
}

/* ---------- login directory (names for the sign-in dropdown) ---------- */

// Mirrors every profile's display name into loginDirectory. Existing flags are kept.
async function syncDirectory() {
  const [ps, ds] = await Promise.all([db.collection('profiles').get(), db.collection('loginDirectory').get()]);
  const want = new Map(ps.docs.filter(d => d.data().displayName && !d.data().testData).map(d => [d.id, d.data().displayName]));
  const have = new Map(ds.docs.map(d => [d.id, d.data().displayName]));
  const batch = db.batch();
  let changes = 0;
  want.forEach((name, id) => {
    if (have.get(id) !== name) { batch.set(db.collection('loginDirectory').doc(id), { displayName: name }, { merge: true }); changes++; }
  });
  have.forEach((_, id) => {
    if (!want.has(id)) { batch.delete(db.collection('loginDirectory').doc(id)); changes++; }
  });
  if (changes) await batch.commit();
  return changes;
}

async function syncNamesClicked() {
  say('empNote', 'Updating the sign-in list…');
  try {
    const n = await syncDirectory();
    say('empNote', n ? `Sign-in list updated (${n} changes).` : 'Sign-in list is already up to date.', 'ok');
  } catch (err) {
    say('empNote', 'Could not update the sign-in list: ' + (err.code || err.message), 'error');
    reportError(err, 'Sign-in list');
  }
}

/* ==========================================================================
   One-time setup: create Admin + every employee from the Excel workbook,
   the Rota, bank holidays, settings and the holiday log
   ========================================================================== */

async function authUser(secApp, email) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await secApp.auth().createUserWithEmailAndPassword(email, DEFAULT_PW);
    } catch (e) {
      if (e.code === 'auth/email-already-in-use') return secApp.auth().signInWithEmailAndPassword(email, DEFAULT_PW);
      if (e.code === 'auth/too-many-requests' || e.code === 'auth/network-request-failed') { await sleep(3000); continue; }
      throw e;
    }
  }
  throw new Error('Gave up after repeated rate-limit errors');
}

async function runSetup() {
  bustCache();
  const S = window.SEED;
  const btn = $('setupBtn');
  if (!S) return say('setupMsg', 'seed-data.js is missing.', 'error');
  if (!confirm(`This creates the Admin login and ${S.employees.length} employee logins (password ${DEFAULT_PW}), plus the rota, bank holidays and settings in Firestore. Continue?`)) return;

  btn.disabled = true;
  $('setupLog').innerHTML = '';
  const log = (text, cls) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (cls) li.className = cls;
    $('setupLog').appendChild(li);
    li.scrollIntoView({ block: 'nearest' });
  };

  let secApp = null;
  try {
    /* 1. Admin login + profile (first-run bootstrap allowed by the security rules) */
    log('Creating the Admin login…');
    const adminEmail = nameToMail(S.adminName);
    let cred;
    try {
      cred = await auth.createUserWithEmailAndPassword(adminEmail, DEFAULT_PW);
    } catch (e) {
      if (e.code !== 'auth/email-already-in-use') throw e;
      try { cred = await auth.signInWithEmailAndPassword(adminEmail, $('setupPw').value || DEFAULT_PW); }
      catch (_) { throw new Error('Admin already exists and that password was not accepted. Type the current Admin password in the box above the button and try again.'); }
    }
    const adminUid = cred.user.uid;
    const profileRef = db.collection('profiles').doc(adminUid);

    let existing = null;
    try { const ps = await profileRef.get(); existing = ps.exists ? ps.data() : null; } catch (_) { /* treated as missing */ }
    const freshInstall = !existing;
    if (!existing) {
      const b = db.batch();
      b.set(db.doc('settings/setup'), { done: true, by: adminUid, createdAt: TS() });
      b.set(profileRef, { displayName: S.adminName, role: 'admin', mustChangePassword: true, createdAt: TS() });
      await b.commit();
      log('✓ Admin profile created');
    } else if (existing.role !== 'admin') {
      throw new Error('A profile named Admin exists but is not an administrator.');
    } else {
      log('Admin profile already exists – reusing', 'skip');
    }

    /* 2. Settings, bank holidays, rota */
    const settingsRef = db.doc('settings/company');
    if ((await settingsRef.get()).exists) {
      log('settings/company already exists – kept as it is', 'skip');
    } else {
      await settingsRef.set({
        ...S.company,
        shutdowns: [
          { label: 'Christmas shutdown 2026–2027', start: '', end: '' },
          { label: 'Christmas shutdown 2027–2028', start: S.company.shutdownStart, end: S.company.shutdownEnd }
        ],
        updatedAt: TS()
      });
      log('✓ settings/company written');
    }

    if (!(await db.collection('bankHolidays').limit(1).get()).empty) {
      log('bankHolidays already there – kept', 'skip');
    } else {
      const bhBatch = db.batch();
      S.bankHolidays.forEach(([date, name]) => bhBatch.set(db.collection('bankHolidays').doc(date), { date, name }));
      await bhBatch.commit();
      log(`✓ bankHolidays: ${S.bankHolidays.length} documents`);
    }

    if (!(await db.collection('rotaDays').limit(1).get()).empty) {
      log('rotaDays already there – kept', 'skip');
    } else {
      for (let i = 0; i < S.rota.length; i += 400) {
        const b = db.batch();
        S.rota.slice(i, i + 400).forEach(r => b.set(db.collection('rotaDays').doc(r[0]), {
          date: r[0], day: r[1], label: r[2], bankHoliday: !!r[2],
          team1Off: !!r[3], team2Off: !!r[4], team1Accrued: r[5], team2Accrued: r[6], companyShutdown: !!r[7]
        }));
        await b.commit();
      }
      log(`✓ rotaDays: ${S.rota.length} documents (full 2027 rota)`);
    }

    /* 3. Employees: Auth user + profile + employee record */
    const byName = {};
    (await db.collection('employees').get()).docs.forEach(d => { byName[d.data().displayName] = { id: d.id, userId: d.data().userId }; });

    secApp = firebase.initializeApp(firebase.app().options, 'seed-' + Date.now());
    let created = 0, skipped = 0, failed = 0;

    for (const e of S.employees) {
      if (byName[e.name]) { skipped++; log(`${e.name}: already set up – skipped`, 'skip'); continue; }
      try {
        const c = await authUser(secApp, nameToMail(e.name));
        const uid = c.user.uid;
        await secApp.auth().signOut();
        const b = db.batch();
        b.set(db.collection('profiles').doc(uid), { displayName: e.name, role: 'employee', mustChangePassword: true, createdAt: TS() });
        b.set(db.collection('employees').doc(uid), {
          userId: uid, displayName: e.name, initials: e.initials, department: e.department, team: e.team,
          startDate: e.start, allowanceDays: e.allowance, carryoverDays: e.carryover,
          accrualDays: e.accrual, longServiceDays: e.longService, active: true, createdAt: TS()
        });
        await b.commit();
        byName[e.name] = { id: uid, userId: uid };
        created++;
        log(`✓ ${e.name} – ${e.team}`);
        await sleep(250);
      } catch (err) {
        failed++;
        log(`✗ ${e.name}: ${err.code || err.message}`, 'err');
      }
    }

    /* 4. The read-only "Calendar" login for the office TV */
    try {
      await provisionDisplayUser(secApp, log);
      log(`✓ "${DISPLAY_NAME}" login ready – role display, password ${DEFAULT_PW}`);
    } catch (err) {
      failed++;
      log(`✗ "${DISPLAY_NAME}" login: ${err.code || err.message}`, 'err');
    }

    /* 4b. The "Test" admin login (can view the site as any employee) */
    try {
      await provisionTestUser(secApp, log);
      log(`✓ "${TEST_NAME}" login ready – role admin, password ${DEFAULT_PW}`);
    } catch (err) {
      failed++;
      log(`✗ "${TEST_NAME}" login: ${err.code || err.message}`, 'err');
    }

    /* 5. Holiday log entries from the workbook (first install only, so deleted entries stay deleted) */
    if (freshInstall) {
      for (const l of S.log) {
        const emp = byName[l.name];
        if (!emp) { log(`Log entry ${l.n}: ${l.name} not found – skipped`, 'err'); continue; }
        await db.collection('holidayLog').doc('excel-' + l.n).set({
          employeeId: emp.id, userId: emp.userId, employeeName: l.name,
          date: l.date, leaveType: l.type, days: l.days, notes: l.notes, createdAt: TS()
        });
      }
      log(`✓ holidayLog: ${S.log.length} entry from the workbook`);
    } else {
      log('holidayLog left as it is', 'skip');
    }

    await syncDirectory();
    log('✓ loginDirectory: sign-in dropdown list written');

    log(`Done. ${created} created, ${skipped} skipped, ${failed} failed. Sign in with the person’s name and password ${DEFAULT_PW}; everyone is asked to choose a new password on first login.`, 'done');
    await auth.signOut();
    if (failed === 0) btn.textContent = 'Setup complete';
    else btn.disabled = false;
  } catch (e) {
    console.error(e);
    log('Setup stopped: ' + (e.code || '') + ' ' + e.message, 'err');
    btn.disabled = false;
  } finally {
    if (secApp) { try { await secApp.delete(); } catch (_) { /* ignore */ } }
  }
}

/* ==========================================================================
   Employee page – balance, request form (with birthday day), history
   ========================================================================== */

async function initEmployee() {
  const s = await guard();
  if (!s) return;
  if (!s.emp) {
    if (s.p.role === 'admin') { location.href = 'admin.html'; return; }
    say('note', 'Your employee record is not linked yet. Ask an administrator.', 'error');
    return;
  }
  const e = s.emp;
  $('hello').textContent = 'Hello, ' + e.displayName;
  $('employee').value = e.displayName;
  $('tiles').innerHTML = '<div class="tile"><div class="label">Loading your allowance…</div><div class="value">…</div></div>';
  // Start every read at once instead of one after another
  const reads = Promise.all([
    db.collection('holidayRequests').where('userId', '==', s.user.uid).get(),
    db.collection('holidayLog').where('userId', '==', s.user.uid).get(),
    db.collection('birthdayUse').where('userId', '==', s.user.uid).get()
  ]);
  const set = await getSettings();
  const rotaP = getRotaSafe(set);
  const year = Number(set.holidayYearStart.slice(0, 4));
  $('yearInfo').textContent = `Holiday year ${dateGB(set.holidayYearStart)} – ${dateGB(set.holidayYearEnd)} · ${e.team}`;
  const [[rq, lg, bd], rota] = await Promise.all([reads, rotaP]);
  const reqs = rq.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => String(y.startDate || '').localeCompare(String(x.startDate || '')));
  const logs = lg.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
  const birthdayUsed = bd.docs.map(d => d.data()).find(b => b.year === year);
  const t = summarise(e, reqs, logs, set, rota);

  $('tiles').innerHTML = `
    <div class="tile primary"><div class="label">Available to book</div><div class="value">${fmt(Math.max(0, t.available))}</div></div>
    <div class="tile"><div class="label">Total entitlement</div><div class="value">${fmt(t.total)}</div></div>
    <div class="tile"><div class="label">Total days used</div><div class="value">${fmt(t.used)}</div>
      <div class="sub">Holidays ${fmt(t.booked)} + company shutdown ${fmt(t.shutdown)} + bank holidays ${fmt(t.bank)}</div></div>
    <div class="tile"><div class="label">Holidays booked</div><div class="value">${fmt(t.booked)}</div></div>
    <div class="tile"><div class="label">Bank holidays</div><div class="value">${fmt(t.bank)}</div></div>
    <div class="tile"><div class="label">Company shutdown</div><div class="value">${fmt(t.shutdown)}</div></div>
    <div class="tile"><div class="label">Awaiting approval</div><div class="value">${fmt(t.pending)}</div></div>${t.unpaid > 0 ? `
    <div class="tile warn"><div class="label">Unpaid days</div><div class="value">${fmt(t.unpaid)}</div><div class="sub">Booked after your entitlement ran out</div></div>` : ''}`;
  $('breakdown').textContent = `Entitlement = annual allowance ${fmt(e.allowanceDays)} + carryover ${fmt(e.carryoverDays)} + long service ${fmt(e.longServiceDays)}${t.rules2 ? '' : ' + bank holiday accrual ' + fmt(t.accrual)}. Total days used = ${fmt(t.booked)} holidays booked + ${fmt(t.bank)} bank holidays + ${fmt(t.shutdown)} company shutdown.`;

  $('rows').innerHTML = reqs.length ? reqs.map(x => `
    <tr>
      <td>${esc(dateGB(x.startDate))}${x.endDate !== x.startDate ? ' – ' + esc(dateGB(x.endDate)) : ''} ${x.session === 'AM' || x.session === 'PM' ? esc(x.session) : ''}</td>
      <td>${fmt(x.days)}${x.birthday ? ' <small>(incl. birthday day)</small>' : ''}${t.alloc[x.id] && t.alloc[x.id].unpaid > 0 ? `<br><small class="unpaid">${fmt(t.alloc[x.id].unpaid)} unpaid</small>` : ''}</td>
      <td><span class="pill ${esc(x.status)}">${esc(x.status)}</span></td>
      <td>${esc(x.reason)}${x.adminNote ? ` <small>(${esc(x.adminNote)})</small>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="empty">No requests yet.</td></tr>';

  $('logRows').innerHTML = logs.length ? logs.map(x => `
    <tr><td>${esc(dateGB(x.date))}</td><td>${esc(x.leaveType)}</td><td>${fmt(x.days)}</td><td>${esc(x.notes)}</td></tr>`).join('')
    : '<tr><td colspan="4" class="empty">Nothing recorded.</td></tr>';

  /* birthday day: once per holiday year, greyed out when used */
  const cb = $('birthday');
  cb.checked = false;
  if (birthdayUsed) {
    const used = reqs.find(x => x.id === birthdayUsed.requestId);
    cb.disabled = true;
    $('birthdayLabel').classList.add('disabled');
    say('birthdayNote', `Your ${year} birthday day has already been used${used ? ' (' + dateGB(used.startDate) + ')' : ''}.`);
  } else {
    cb.disabled = false;
    $('birthdayLabel').classList.remove('disabled');
    say('birthdayNote', `Once a year. It is an extra day, so it does not come off your allowance.`);
  }

  const calc = () => {
    const a = $('start').value, k = $('kind').value;
    const b = k === 'FULL' ? $('end').value : a;
    if (k !== 'FULL') $('end').value = a;
    const days = !a || !b || b < a ? 0 : k === 'FULL' ? leaveDays(a, b, e.team, rota, set) : (isLeaveDay(a, e.team, rota, set) ? 0.5 : 0);
    return { a, b, k, days, deduct: days - (cb.checked ? 1 : 0) };
  };

  // Messages about unpaid days for the dates currently chosen
  const unpaidFor = c => (c.deduct > 0 ? unpaidWarnings(t, { key: 'new', date: c.a, days: c.deduct, label: '' }) : []);

  const preview = () => {
    const c = calc();
    const box = $('preview');
    box.className = 'note';
    if (!c.a || !$('end').value) { box.textContent = ''; return; }
    if (!c.days) { box.textContent = 'No bookable days in that range (weekend, bank holiday, company shutdown or your rest day).'; return; }
    box.textContent = cb.checked
      ? `${fmt(c.days)} day(s) requested; the birthday day covers 1, so ${fmt(Math.max(c.deduct, 0))} day(s) come off your allowance.`
      : `This will use ${fmt(c.days)} day(s) of your allowance.`;
    const warn = unpaidFor(c);
    if (warn.length) {
      box.className = 'note warn';
      box.innerHTML = esc(box.textContent) + warn.map(w => `<br><b>${esc(w)}</b>`).join('');
    }
  };
  // On-call: a warning, and a box to say who covers, when the holiday falls in the person's own on-call week (assets/oncall.js)
  const oc = window.ocMount ? await window.ocMount(e, s, rota, set) : null;
  ['start', 'end', 'kind', 'birthday'].forEach(id => { $(id).onchange = () => { preview(); if (oc) oc.update(calc()); }; });

  $('request').onsubmit = async ev => {
    ev.preventDefault();
    const c = calc();
    if (!c.a || !c.b || c.b < c.a) return say('note', 'Check your dates.', 'error');
    if (c.a < set.holidayYearStart || c.b > set.holidayYearEnd) return say('note', `Requests are currently open for ${dateGB(set.holidayYearStart)} – ${dateGB(set.holidayYearEnd)} only.`, 'error');
    if (c.days <= 0) return say('note', 'No bookable days in that range.', 'error');
    if (cb.checked && (c.k !== 'FULL' || c.days < 1)) return say('note', 'Your birthday day must be part of a full-day request.', 'error');
    const clash = reqs.some(r => r.status !== 'rejected' && r.startDate <= c.b && r.endDate >= c.a && (r.session === 'FULL' || c.k === 'FULL' || r.session === c.k));
    if (clash) return say('note', 'You already have a request covering those dates.', 'error');
    if (oc) {
      await oc.sync(c);
      const ocErr = oc.validate();
      if (ocErr) return say('note', ocErr, 'error');
    }
    const warn = unpaidFor(c);
    if (warn.length && !confirm(warn.join('\n\n') + '\n\nDo you still want to send this request?')) return;

    try {
      const ref = db.collection('holidayRequests').doc();
      const batch = db.batch();
      const data = {
        employeeId: e.id, userId: s.user.uid, startDate: c.a, endDate: c.b, days: c.days, deduct: c.deduct,
        session: c.k, birthday: cb.checked, reason: $('reason').value.trim(), status: 'pending', createdAt: TS()
      };
      if (cb.checked) {
        data.birthdayKey = `${s.user.uid}_${year}`;
        batch.set(db.collection('birthdayUse').doc(data.birthdayKey), { userId: s.user.uid, employeeId: e.id, year, requestId: ref.id, createdAt: TS() });
      }
      if (oc) { const weeks = oc.write(batch, ref.id, c); if (weeks.length) data.onCallWeeks = weeks; }
      batch.set(ref, data);
      // Minimal public record for the shared calendar (initials + dates only)
      const alloc = c.deduct > 0 ? allocateLeave([...t.items, { key: 'new', date: c.a, days: c.deduct }], t.pool).new : { unpaid: 0 };
      batch.set(db.collection('calendarEntries').doc(ref.id), { employeeId: e.id, employeeName: e.displayName, initials: e.initials, startDate: c.a, endDate: c.b, session: c.k, status: 'pending', unpaidDates: lastLeaveDays(c.a, c.b, e.team, rota, set, alloc.unpaid) });
      await batch.commit();
      $('request').reset();
      $('employee').value = e.displayName;
      say('note', warn.length ? 'Request sent for approval. Some of these days will be unpaid.' : 'Request sent for approval.', warn.length ? '' : 'ok');
      initEmployee();
    } catch (err) { say('note', err.message, 'error'); }
  };
}

/* ==========================================================================
   Admin – approval queue + calendar
   ========================================================================== */

let NAMES = {};
let DIRNAMES = {};   // employee id -> full name, from the public sign-in name list (used where the employee records are private)

async function initAdmin() {
  const s = await guard({ holidayStaff: true });
  if (!s) return;
  await setupCalendar();
  await loadQueue();
  draw();
  pwAlert();
}

// A line at the top of the admin page when somebody has asked for a password reset
async function pwAlert() {
  if (!$('pwAlert')) return;
  try {
    const n = (await db.collection('passwordRequests').get()).docs.filter(d => d.data().status === 'open').length;
    $('pwAlert').hidden = !n;
    if (n) $('pwAlert').innerHTML = `<b>${n} password reset ${n === 1 ? 'request is' : 'requests are'} waiting.</b> <a href="employees.html#pwCard">Open the Employees page</a> to reset ${n === 1 ? 'it' : 'them'}.`;
  } catch (_) { /* not an admin view, or rules not published yet */ }
}

async function loadQueue() {
  try {
    const set = await getSettings();
    const [rs, es, cs, allReq, allLog, rota] = await Promise.all([
      db.collection('holidayRequests').where('status', '==', 'pending').get(),
      db.collection('employees').get(),
      db.collection('calendarEntries').where('startDate', '>=', set.holidayYearStart).get(),
      db.collection('holidayRequests').where('startDate', '>=', set.holidayYearStart).get(),
      db.collection('holidayLog').where('date', '>=', set.holidayYearStart).get(),
      getRotaSafe(set)
    ]);
    const emp = Object.fromEntries(es.docs.map(d => [d.id, normEmp(d.id, d.data())]));
    NAMES = Object.fromEntries(Object.values(emp).filter(x => x.hasName).map(x => [x.id, x.displayName]));
    const entries = cs.docs.map(d => ({ id: d.id, ...d.data() }));
    const rows = rs.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => String(x.startDate || '').localeCompare(String(y.startDate || '')));
    // Unpaid days per request (entitlement is used up in date order)
    const reqsAll = allReq.docs.map(d => ({ id: d.id, ...d.data() }));
    const logsAll = allLog.docs.map(d => ({ id: d.id, ...d.data() }));
    const unpaidOf = {};
    Object.values(emp).filter(x => x.hasName).forEach(x => {
      const t = summarise(x, reqsAll.filter(r => r.employeeId === x.id), logsAll.filter(l => l.employeeId === x.id), set, rota);
      Object.entries(t.alloc).forEach(([k, a]) => { unpaidOf[k] = a.unpaid; });
    });

    if (window.ocCfg) await window.ocCfg();
    const ocCovers = window.ocCoversFor ? await window.ocCoversFor(rows.map(r => r.id)) : {};
    syncCalendarMarks(entries, emp, unpaidOf, set, rota).catch(err => console.warn('Calendar unpaid marks not updated:', err.message));

    $('pending').innerHTML = rows.length ? rows.map(x => {
      const others = entries.filter(en => en.id !== x.id && en.startDate <= x.endDate && en.endDate >= x.startDate)
        .map(en => `${esc(NAMES[en.employeeId] || en.initials)}${en.status === 'pending' ? ' <small>(pending)</small>' : ''}`);
      const oc = window.ocQueueExtra ? window.ocQueueExtra(x, ocCovers[x.id]) : { html: '', ok: true };
      return `
      <tr>
        <td>${esc(emp[x.employeeId]?.displayName || 'Unknown')}<br><small>${esc(emp[x.employeeId]?.team || '')}</small></td>
        <td>
          <button type="button" class="linkbtn" data-action="cal-goto" data-date="${esc(x.startDate)}">${esc(dateGB(x.startDate))}${x.endDate !== x.startDate ? ' – ' + esc(dateGB(x.endDate)) : ''}</button>
          ${x.session !== 'FULL' ? esc(x.session) : ''}${oc.html}
        </td>
        <td>${fmt(x.days)}${x.birthday ? '<br><small>incl. birthday day</small>' : ''}${unpaidOf[x.id] > 0 ? `<br><small class="unpaid">${fmt(unpaidOf[x.id])} unpaid</small>` : ''}</td>
        <td>${esc(x.reason)}</td>
        <td>${others.length ? others.join('<br>') : '<small>Nobody else</small>'}</td>
        <td>
          ${oc.ok ? `<button type="button" class="small" data-action="approve" data-id="${esc(x.id)}">Approve</button>` : `<button type="button" class="small" disabled title="Waiting for the on-call cover to be accepted">Approve</button> <button type="button" class="small ghost" data-action="oc-force" data-id="${esc(x.id)}">Approve anyway</button>`}
          <button type="button" class="small red" data-action="reject" data-id="${esc(x.id)}">Reject</button>
        </td>
      </tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">Nothing waiting for approval.</td></tr>';
  } catch (err) {
    $('pending').innerHTML = `<tr><td colspan="6" class="note--error">Could not load the queue: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Approval queue');
  }
}

// Keeps the public calendar entries up to date: the person's full name (for the hover text) and which days are
// unpaid (entitlement is used in date order, so adding an earlier holiday can push a later one into unpaid).
async function syncCalendarMarks(entries, emp, unpaidOf, set, rota) {
  const ops = [];
  entries.forEach(en => {
    const e = emp[en.employeeId];
    if (!e || !e.hasName) return;
    const dates = lastLeaveDays(en.startDate, en.endDate, e.team, rota, set, unpaidOf[en.id] || 0);
    const upd = {};
    if ((en.unpaidDates || []).join(',') !== dates.join(',')) upd.unpaidDates = dates;
    if (en.employeeName !== e.displayName) upd.employeeName = e.displayName;
    if (Object.keys(upd).length) ops.push([en.id, upd]);
  });
  for (let i = 0; i < ops.length; i += 400) {
    const b = db.batch();
    ops.slice(i, i + 400).forEach(([id, upd]) => b.update(db.collection('calendarEntries').doc(id), upd));
    await b.commit();
  }
}

async function review(id, status) {
  const upd = { status, reviewedAt: TS(), reviewedBy: auth.currentUser.uid };
  if (status === 'rejected') {
    const n = prompt('Reason (optional):');
    if (n === null) return;
    if (n.trim()) upd.adminNote = n.trim();
  }
  try {
    const reqSnap = await db.collection('holidayRequests').doc(id).get();
    const req = reqSnap.data() || {};
    const batch = db.batch();
    batch.update(db.collection('holidayRequests').doc(id), upd);
    const cal = db.collection('calendarEntries').doc(id);
    if (status === 'approved') batch.update(cal, { status: 'approved' }); else batch.delete(cal);
    // A rejected request frees the employee's birthday day again
    if (status === 'rejected' && req.birthdayKey) batch.delete(db.collection('birthdayUse').doc(req.birthdayKey));
    if (status === 'rejected' && window.ocDropFor) await window.ocDropFor(id, batch);   // its on-call cover requests go too
    await batch.commit();
    say('note', 'Request ' + status + '.', 'ok');
  } catch (err) { say('note', err.message, 'error'); }
  await loadQueue();
  draw();
}

/* ==========================================================================
   Admin – employees (editable table, Christmas shutdown dates)
   ========================================================================== */

let EMPS = [];

async function initEmployees() {
  const s = await guard({ admin: true });
  if (!s) return;
  const set = await getSettings();
  window._me = s.user.uid;
  $('eteam').innerHTML = set.teams.map(t => `<option>${esc(t)}</option>`).join('');
  $('newEmp').onsubmit = addEmployee;
  $('emps').addEventListener('input', onCellEdit);
  $('emps').addEventListener('change', onCellEdit);
  await safeRender();
}

// Admin Tools page: shutdown dates, bank holiday rules, password resets, TV login, Test login
async function initTools() {
  const s = await guard({ admin: true });
  if (!s) return;
  window._me = s.user.uid;
  const set = await getSettings();
  $('shutdownForm').onsubmit = saveShutdowns;
  ['s1start', 's1end', 's2start', 's2end'].forEach(id => { $(id).onchange = previewShutdown; });
  renderPwResets();
  renderDisplayUser();
  renderTestUser();
  ROTA_CACHE = await getRotaSafe(set);
  fillShutdownForm(set);
  previewShutdown();
  $('ruleCard').hidden = set.bankHolidayRule === 2;
}

function fillShutdownForm(set) {
  const [a, b] = getShutdowns(set);
  $('s1label').textContent = a.label;
  $('s2label').textContent = b.label;
  $('s1start').value = a.start || ''; $('s1end').value = a.end || '';
  $('s2start').value = b.start || ''; $('s2end').value = b.end || '';
}

function shutdownFromForm(set) {
  const [a, b] = getShutdowns(set);
  return [
    { label: a.label, start: $('s1start').value, end: $('s1end').value },
    { label: b.label, start: $('s2start').value, end: $('s2end').value }
  ];
}

let ROTA_CACHE = {};

function previewShutdown() {
  const set = { ...(_settings || DEFAULT_SETTINGS), shutdowns: shutdownFromForm(_settings || DEFAULT_SETTINGS) };
  const per = team => shutdownDays(team, set, ROTA_CACHE);
  say('shutdownInfo', `Days taken off the ${set.holidayYearStart.slice(0, 4)} allowance: 5-day teams ${fmt(per('5-Day Week'))}, Team 1 ${fmt(per('Team 1'))}, Team 2 ${fmt(per('Team 2'))} (weekends, bank holidays and rest days are not counted).`);
}

async function saveShutdowns(ev) {
  ev.preventDefault();
  const set = await getSettings();
  const list = shutdownFromForm(set);
  for (const s of list) {
    if (!!s.start !== !!s.end) return say('shutdownNote', `${s.label}: enter both a start and an end date, or leave both blank.`, 'error');
    if (s.start && s.end < s.start) return say('shutdownNote', `${s.label}: the end date is before the start date.`, 'error');
  }
  try {
    await db.doc('settings/company').set({ shutdowns: list, updatedAt: TS() }, { merge: true });
    bustCache();
    _settings = null;
    say('shutdownNote', 'Shutdown dates saved. Every employee’s balance now includes them.', 'ok');
  } catch (err) { say('shutdownNote', err.message, 'error'); reportError(err, 'Saving shutdown dates'); return; }
  previewShutdown();
}

// The read-only "Calendar" login for the office TV (role "display": sees the calendar page only)
async function renderDisplayUser() {
  try {
    const snap = await db.collection('profiles').where('role', '==', 'display').get();
    const exists = !snap.empty;
    $('displayBtn').disabled = exists;
    $('displayRows').innerHTML = snap.docs.map(d => `<tr><td>${esc(d.data().displayName)}</td><td><span class="pill">display</span></td><td>${esc(nameToMail(d.data().displayName || ''))}</td></tr>`).join('')
      || '<tr><td colspan="3" class="empty">None yet.</td></tr>';
    $('displayInfo').textContent = exists
      ? `The "${DISPLAY_NAME}" login exists. Sign in with the name ${DISPLAY_NAME} and password ${DEFAULT_PW}.`
      : `The "${DISPLAY_NAME}" login has not been created yet.`;
  } catch (err) { reportError(err, 'TV display login'); }
}

// The "Test" admin login: signs in like an admin and can switch the whole site to any employee's view
async function renderTestUser() {
  if (!$('testBtn')) return;
  try {
    const snap = await db.collection('profiles').where('displayName', '==', TEST_NAME).get();
    const exists = snap.docs.some(d => d.data().role === 'admin');
    $('testBtn').disabled = exists;
    $('testRows').innerHTML = snap.docs.map(d => `<tr><td data-label="Name">${esc(d.data().displayName)}</td><td data-label="Role"><span class="pill">${esc(d.data().role)}</span></td><td data-label="Sign-in account">${esc(nameToMail(d.data().displayName || ''))}</td></tr>`).join('')
      || '<tr><td colspan="3" class="empty">None yet.</td></tr>';
    $('testInfo').textContent = exists
      ? `The "${TEST_NAME}" login exists. Sign in with the name ${TEST_NAME} and password ${DEFAULT_PW}, then use "View as" in the top bar.`
      : `The "${TEST_NAME}" login has not been created yet.`;
  } catch (err) { reportError(err, 'Test login'); }
}

async function createTestUser() {
  const btn = $('testBtn');
  btn.disabled = true;
  $('testLog').innerHTML = '';
  say('testNote', '');
  const step = (text, cls) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (cls) li.className = cls;
    $('testLog').appendChild(li);
  };
  const sec = firebase.initializeApp(firebase.app().options, 'test-' + Date.now());
  try {
    await provisionTestUser(sec, step);
    say('testNote', `Done. Sign in as "${TEST_NAME}" with ${DEFAULT_PW}, then pick an employee from "View as".`, 'ok');
    await renderTestUser();
  } catch (err) {
    btn.disabled = false;
    step(`✗ ${err.code || ''} ${err.message}`.trim(), 'err');
    say('testNote', 'Could not create the login.' + (err.code === 'permission-denied' ? ' Firestore blocked it: publish the latest firestore.rules in the Firebase console.' : ''), 'error');
  } finally { try { await sec.auth().signOut(); await sec.delete(); } catch (_) { /* ignore */ } }
}

// Creates (or repairs) the read-only "Calendar" login: sign-in account, profile, sign-in list entry.
// Used by the Employees-page button and by the first-time setup, so both behave the same.
async function provisionLogin(secApp, step, NAME, role) {
  const email = nameToMail(NAME);
  step(`Creating the "${NAME}" sign-in account ${email}…`);
  let cred;
  try {
    cred = await secApp.auth().createUserWithEmailAndPassword(email, DEFAULT_PW);
    step('✓ Sign-in account created');
  } catch (e) {
    if (e.code !== 'auth/email-already-in-use') throw e;
    try {
      cred = await secApp.auth().signInWithEmailAndPassword(email, DEFAULT_PW);
      step('Sign-in account already existed – reusing it', 'skip');
    } catch (_) {
      throw new Error(`A "${NAME}" sign-in already exists with a different password. Delete it under Firebase → Authentication → Users, then try again.`);
    }
  }
  const uid = cred.user.uid;
  await secApp.auth().signOut();

  step('Saving the profile…');
  await db.collection('profiles').doc(uid).set({ displayName: NAME, role, mustChangePassword: false, createdAt: TS() });
  step(`✓ Profile saved (role: ${role})`);

  try {
    await db.collection('loginDirectory').doc(uid).set({ displayName: NAME });
    step('✓ Added to the sign-in name list');
  } catch (e) {
    step(`Could not add the name to the sign-in list (${e.code || e.message}). You can still sign in: choose "My name isn’t listed" and type ${NAME}.`, 'skip');
  }

  const check = await db.collection('profiles').doc(uid).get();
  if (!check.exists || check.data().role !== role) throw new Error('The profile did not save.');
  return uid;
}

const provisionDisplayUser = (secApp, step) => provisionLogin(secApp, step, DISPLAY_NAME, 'display');
const provisionTestUser = (secApp, step) => provisionLogin(secApp, step, TEST_NAME, 'admin');

async function createDisplayUser() {
  const btn = $('displayBtn');
  btn.disabled = true;
  $('displayLog').innerHTML = '';
  say('displayNote', '');
  const step = (text, cls) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (cls) li.className = cls;
    $('displayLog').appendChild(li);
  };
  const sec = firebase.initializeApp(firebase.app().options, 'display-' + Date.now());
  try {
    await provisionDisplayUser(sec, step);
    say('displayNote', `Done. On the TV, choose "${DISPLAY_NAME}" (or type it) and sign in with ${DEFAULT_PW}.`, 'ok');
    await renderDisplayUser();
  } catch (err) {
    btn.disabled = false;
    step(`✗ ${err.code || ''} ${err.message}`.trim(), 'err');
    say('displayNote', 'Could not create the login.' + (err.code === 'permission-denied' ? ' Firestore blocked it: publish the latest firestore.rules in the Firebase console.' : ''), 'error');
  } finally { try { await sec.auth().signOut(); await sec.delete(); } catch (_) { /* ignore */ } }
}

// One-off update to the new bank holiday rules: allowances go back to the full figure
// (old figure + the bank holidays that were pre-deducted) and days in lieu are cleared.
async function applyBankHolidayRules() {
  const set = await getSettings();
  if (set.bankHolidayRule === 2) return;
  if (!confirm(`Update everyone to the new bank holiday rules?\n\nEach annual allowance goes up by ${set.bankHolidayCount} (the bank holidays that were already deducted) and bank holiday accrual is set to 0. Bank holidays are then deducted per person on the days they work.`)) return;
  say('ruleNote', 'Updating…');
  try {
    const snap = await db.collection('employees').get();
    const people = snap.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName);
    for (let i = 0; i < people.length; i += 400) {
      const batch = db.batch();
      people.slice(i, i + 400).forEach(x => batch.update(db.collection('employees').doc(x.id), { allowanceDays: x.allowanceDays + set.bankHolidayCount, accrualDays: 0 }));
      await batch.commit();
    }
    await db.doc('settings/company').set({ bankHolidayRule: 2, team1Accrual: 0, team2Accrual: 0, updatedAt: TS() }, { merge: true });
    bustCache();
    _settings = null;
    say('ruleNote', `Done. ${people.length} employees updated.`, 'ok');
    $('ruleCard').hidden = true;
  } catch (err) { say('ruleNote', 'Could not update: ' + (err.code || err.message), 'error'); reportError(err, 'Bank holiday rules'); }
}

// Wraps renderEmployees so a failure shows a message instead of leaving "Loading employees…" forever
async function safeRender() {
  try { await renderEmployees(); }
  catch (err) {
    $('emps').innerHTML = `<tr><td colspan="16" class="note--error">Could not show the employees: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Employees table');
  }
}

// Removes a leaver: the employee record, their sign-in (profile, sign-in list name, any reset logins) and their holiday
// records and calendar entries. Timesheets and the timesheet change log are kept as company records.
async function removeEmployee(id) {
  const x = EMPS.find(e => e.id === id);
  const name = x && x.hasName ? x.displayName : 'this record';
  const uid = x && x.userId;
  if (uid && uid === window._me) return say('empNote', 'You cannot remove your own login.', 'error');
  if (!confirm(`Remove ${name}?\n\nThis deletes their employee record, their sign-in, their holiday requests, holiday log and calendar entries. Their timesheets are kept. This cannot be undone.`)) return;
  say('empNote', 'Removing…');
  try {
    const refs = [db.collection('employees').doc(id)];
    if (uid) {
      refs.push(db.collection('profiles').doc(uid), db.collection('loginDirectory').doc(uid));
      const stubs = await db.collection('profiles').where('dataUid', '==', uid).get();
      stubs.docs.forEach(d => refs.push(d.ref));
      const more = await Promise.all([
        db.collection('holidayRequests').where('userId', '==', uid).get(),
        db.collection('holidayLog').where('userId', '==', uid).get(),
        db.collection('birthdayUse').where('userId', '==', uid).get()
      ]);
      more.forEach(q => q.docs.forEach(d => refs.push(d.ref)));
    }
    const cal = await db.collection('calendarEntries').where('employeeId', '==', id).get();
    cal.docs.forEach(d => refs.push(d.ref));
    await commitDeletes(refs);
    say('empNote', `${name} has been removed.`, 'ok');
    await safeRender();
  } catch (err) {
    say('empNote', 'Could not remove: ' + (err.code === 'permission-denied' ? 'publish the latest firestore.rules in the Firebase console first.' : (err.code || err.message)), 'error');
    reportError(err, 'Removing the record');
  }
}

// Deletes documents in batches of 400 (Firestore allows 500 writes per batch)
async function commitDeletes(refs, onProgress) {
  for (let i = 0; i < refs.length; i += 400) {
    const b = db.batch();
    refs.slice(i, i + 400).forEach(r => b.delete(r));
    await b.commit();
    if (onProgress) onProgress(Math.min(i + 400, refs.length), refs.length);
  }
}

// Admin Tools: clears all holiday data (used to remove trial data before going live)
const WIPE_COLLECTIONS = [['holidayRequests', 'holiday requests'], ['holidayLog', 'holiday log entries (sick, unpaid, etc.)'], ['calendarEntries', 'calendar entries'], ['birthdayUse', 'birthday day records']];
async function rebuildRota() {
  say('rotaNote', 'Rebuilding…');
  try { const d = await buildRotaDoc(); say('rotaNote', `Done. ${Object.keys(d).length} rota days saved in one document. Phones pick it up within 12 hours (or at once after logging out and in).`, 'ok'); }
  catch (err) { say('rotaNote', 'Could not rebuild: ' + (err.code || err.message), 'error'); }
}

async function wipeHolidays() {
  if ($('wipeConfirm').value.trim() !== 'DELETE') return say('wipeNote', 'Type DELETE in the box first.', 'error');
  if (!confirm('Delete ALL holiday requests, holiday log entries, calendar entries and birthday records?\n\nEmployees, allowances, timesheets and the planner are not touched. This cannot be undone.')) return;
  const btn = $('wipeBtn'); btn.disabled = true;
  try {
    let total = 0;
    for (const [col, label] of WIPE_COLLECTIONS) {
      say('wipeNote', `Deleting ${label}…`);
      const snap = await db.collection(col).get();
      await commitDeletes(snap.docs.map(d => d.ref), (n, all) => say('wipeNote', `Deleting ${label}: ${n} of ${all}…`));
      total += snap.size;
    }
    $('wipeConfirm').value = '';
    say('wipeNote', `Done. ${total} holiday records were deleted. Everyone's holiday balances are back to their full allowance.`, 'ok');
  } catch (err) {
    say('wipeNote', 'Could not finish: ' + (err.code === 'permission-denied' ? 'publish the latest firestore.rules in the Firebase console first.' : (err.code || err.message)), 'error');
    reportError(err, 'Clearing holiday data');
  } finally { btn.disabled = false; }
}

async function renderEmployees() {
  const set = await getSettings();
  let es, rs, ls, bs;
  try {
    [es, rs, ls, bs] = await Promise.all([
      db.collection('employees').get(),
      db.collection('holidayRequests').get(),
      db.collection('holidayLog').get(),
      db.collection('birthdayUse').get()
    ]);
  } catch (err) {
    $('emps').innerHTML = `<tr><td colspan="16" class="note--error">Could not load employees: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Employees');
    return;
  }
  const rota = await getRotaSafe(set);
  ROTA_CACHE = rota;

  EMPS = es.docs.map(d => normEmp(d.id, d.data())).sort(byName);
  const reqs = rs.docs.map(d => d.data());
  const logs = ls.docs.map(d => d.data());
  const year = Number(set.holidayYearStart.slice(0, 4));
  const birthdayUsers = new Set(bs.docs.map(d => d.data()).filter(b => b.year === year).map(b => b.userId));
  const num = (field, v) => `<td><input class="cell num" type="number" step="0.5" min="0" data-field="${field}" value="${esc(v)}" aria-label="${field}"></td>`;

  const unnamed = EMPS.filter(x => !x.hasName).length;
  $('empCount').textContent = `${EMPS.length} records` + (unnamed ? ` · ${unnamed} without a name` : '');
  $('emps').innerHTML = EMPS.map(x => {
    const t = summarise(x, reqs.filter(r => r.employeeId === x.id), logs.filter(l => l.employeeId === x.id), set, rota);
    const self = x.userId === window._me;
    return `
      <tr data-id="${esc(x.id)}">
        <td class="namecell">${x.hasName ? `<b>${esc(x.displayName)}</b> <small>${esc(x.initials)}</small>` : `<b class="note--error">(no name)</b> <small>${esc(x.id)}</small>`}<br><button type="button" class="linklike" data-action="emp-rename" data-id="${esc(x.id)}" aria-label="Change the name of ${esc(x.displayName || 'this record')}">Change name</button></td>
        <td><select class="cell" data-field="team" aria-label="Team">${set.teams.map(tm => `<option${tm === x.team ? ' selected' : ''}>${esc(tm)}</option>`).join('')}</select></td>
        <td><input class="cell" type="date" data-field="startDate" value="${esc(x.startDate)}" aria-label="Start date"></td>
        ${num('allowanceDays', x.allowanceDays)}
        ${num('carryoverDays', x.carryoverDays)}
        ${num('longServiceDays', x.longServiceDays)}
        <td class="num"><b>${fmt(t.total)}</b></td>
        <td class="num">${fmt(t.shutdown)}</td>
        <td class="num">${fmt(t.bank)}</td>
        <td class="num">${fmt(t.booked)}</td>
        <td class="num"><b>${fmt(t.used)}</b></td>
        <td class="num"><b>${fmt(t.available)}</b></td>
        <td class="num">${fmt(t.sickDays)}</td>
        <td class="num ${bfClass(t.bradford)}">${fmt(t.bradford)}</td>
        <td class="chk" title="Birthday day ${birthdayUsers.has(x.userId) ? 'used' : 'not used yet'}">${birthdayUsers.has(x.userId) ? '✓' : '–'}</td>
        <td class="chk">${self ? '' : `<button type="button" class="small red" data-action="emp-remove" data-id="${esc(x.id)}" aria-label="Remove ${esc(x.displayName || 'this record')}">Remove</button>`}</td>
      </tr>`;
  }).join('') || '<tr><td colspan="16" class="empty">No employees found in the employees collection.</td></tr>';
  updateSaveBar();
}

function dirtyRows() { return Array.from($('emps').querySelectorAll('tr.dirty')); }

function updateSaveBar() {
  const n = dirtyRows().length;
  $('saveAll').disabled = n === 0;
  say('empNote', n ? `${n} unsaved ${n === 1 ? 'change' : 'changes'}.` : '');
}

// Editing the team or start date refills the figures the workbook calculated from them
function onCellEdit(ev) {
  const el = ev.target.closest('[data-field]');
  const row = ev.target.closest('tr[data-id]');
  if (!el || !row) return;
  const set = _settings || DEFAULT_SETTINGS;
  const field = el.dataset.field;
  const get = f => row.querySelector(`[data-field="${f}"]`);
  if (ev.type === 'change' && field === 'startDate') get('longServiceDays').value = longServiceDays(el.value, set);
  if (ev.type === 'change' && field === 'team') {
    const d = defaultsFor(el.value, get('startDate').value, set);
    get('allowanceDays').value = d.allowanceDays;
  }
  row.classList.add('dirty');
  updateSaveBar();
}

async function saveEmployees() {
  const rows = dirtyRows();
  if (!rows.length) return;
  const batch = db.batch();
  for (const row of rows) {
    const v = f => row.querySelector(`[data-field="${f}"]`).value;
    const nums = ['allowanceDays', 'carryoverDays', 'longServiceDays'];
    const upd = { team: v('team'), startDate: v('startDate') || null };
    for (const f of nums) {
      const n = parseFloat(v(f));
      if (Number.isNaN(n) || n < 0) return say('empNote', 'Allowance figures must be numbers of 0 or more.', 'error');
      upd[f] = n;
    }
    batch.update(db.collection('employees').doc(row.dataset.id), upd);
  }
  $('saveAll').disabled = true;
  say('empNote', 'Saving…');
  try {
    await batch.commit();
    await safeRender();
    say('empNote', `Saved ${rows.length} ${rows.length === 1 ? 'employee' : 'employees'}.`, 'ok');
  } catch (err) {
    $('saveAll').disabled = false;
    say('empNote', 'Could not save: ' + (err.code || err.message), 'error');
    reportError(err, 'Saving employees');
  }
}

/* ---------- change an employee's name (version 47) ---------- */

let RENAME_ID = '';

function openRename(id) {
  const x = EMPS.find(e => e.id === id);
  if (!x) return;
  RENAME_ID = id;
  $('renameFor').textContent = x.hasName ? x.displayName : '(no name)';
  $('renameName').value = x.displayName;
  $('renameInitials').value = x.initials && x.initials !== '?' ? x.initials : '';
  $('renameNote').textContent = '';
  $('renameCard').hidden = false;
  $('renameCard').scrollIntoView({ block: 'center' });
  $('renameName').focus();
}

function closeRename() { RENAME_ID = ''; $('renameCard').hidden = true; }

// Updates every document in a query with the same fields. A collection that cannot be read or written is skipped (it is reported).
async function renameCopies(col, field, value, patch, skipped) {
  try {
    const q = await db.collection(col).where(field, '==', value).get();
    for (let i = 0; i < q.docs.length; i += 400) {
      const b = db.batch();
      q.docs.slice(i, i + 400).forEach(d => b.update(d.ref, patch));
      await b.commit();
    }
    return q.docs.length;
  } catch (err) { console.warn('Rename: ' + col + ' not updated:', err.message); skipped.push(col); return 0; }
}

async function saveRename() {
  const x = EMPS.find(e => e.id === RENAME_ID);
  if (!x) return;
  const name = $('renameName').value.trim().replace(/\s+/g, ' ');
  let initials = $('renameInitials').value.trim().toUpperCase();
  if (name.length < 2 || name.length > 60) return say('renameNote', 'Type the full name (2 to 60 letters).', 'error');
  if (!/^[^\d@<>]+$/.test(name)) return say('renameNote', 'A name cannot contain numbers or @ < >.', 'error');
  if (EMPS.some(e => e.id !== x.id && e.displayName.toLowerCase() === name.toLowerCase())) return say('renameNote', 'Someone else already has that name.', 'error');
  if (!initials) initials = makeInitials(name, new Set(EMPS.filter(e => e.id !== x.id).map(e => e.initials)));
  if (!/^[A-Z][A-Za-z]{1,3}$/.test(initials)) return say('renameNote', 'Initials should be 2 to 4 letters.', 'error');
  if (EMPS.some(e => e.id !== x.id && e.initials === initials)) return say('renameNote', `The initials ${initials} are already used by someone else. Type different initials.`, 'error');
  if (name === x.displayName && initials === x.initials) return say('renameNote', 'Nothing has changed.', 'error');
  if (!confirm(`Change the name from "${x.displayName}" to "${name}"?\n\nTheir holidays, timesheets, clock cards and requests all move to the new name. They keep signing in as before, until you tell them otherwise.`)) return;

  const old = x.displayName, uid = x.userId || '';
  const btn = document.querySelector('[data-action="rename-save"]'); if (btn) btn.disabled = true;
  say('renameNote', 'Changing the name…');
  const skipped = [];
  try {
    // 1. Sign-in. The sign-in address is worked out from the name, so keep the old one before the name changes.
    if (uid) {
      const ds = await db.collection('loginDirectory').doc(uid).get();
      const dd = ds.exists ? ds.data() : {};
      const keep = !dd.loginMail && dd.emailLogin !== true && old ? { loginMail: nameToMail(old) } : {};
      await db.collection('loginDirectory').doc(uid).set({ displayName: name, ...keep }, { merge: true });
      await db.collection('profiles').doc(uid).update({ displayName: name });
    }
    // 2. The employee record itself
    await db.collection('employees').doc(x.id).update({ displayName: name, initials });

    // 3. Copies of the name on other records (best effort: a page shows the new name even if one of these is skipped)
    const nameOnly = { employeeName: name };
    if (uid) {
      await Promise.all([
        renameCopies('holidayRequests', 'userId', uid, nameOnly, skipped),
        renameCopies('holidayLog', 'userId', uid, nameOnly, skipped),
        renameCopies('toolRequests', 'userId', uid, nameOnly, skipped),
        renameCopies('timesheets', 'userId', uid, nameOnly, skipped),
        renameCopies('timesheetLog', 'userId', uid, nameOnly, skipped),
        renameCopies('hoursSplit', 'userId', uid, nameOnly, skipped)
      ]);
    }
    await Promise.all([
      renameCopies('calendarEntries', 'employeeId', x.id, { employeeName: name, initials }, skipped),
      renameCopies('clockCards', 'employeeId', x.id, nameOnly, skipped),
      renameCopies('onCallCover', 'requesterEmployeeId', x.id, { requesterName: name }, skipped),
      renameCopies('onCallCover', 'originalEmployeeId', x.id, { originalName: name, originalInitials: initials }, skipped),
      renameCopies('onCallCover', 'coverEmployeeId', x.id, { coverName: name, coverInitials: initials }, skipped)
    ]);

    // 4. The on-call rota keeps its own list of names
    try {
      const rs = await db.doc('settings/oncall').get();
      if (rs.exists && Array.isArray(rs.data().people)) {
        let hit = false;
        const people = rs.data().people.map(pp => {
          if ((pp.id && pp.id === x.id) || (!pp.id && pp.name === old)) { hit = true; return { ...pp, name, initials }; }
          return pp;
        });
        if (hit) await db.doc('settings/oncall').update({ people });
      }
    } catch (err) { console.warn('Rename: on-call rota not updated:', err.message); skipped.push('on-call rota'); }

    closeRename();
    say('empNote', `${old} is now ${name} (${initials}).` + (skipped.length ? ' These could not be updated, so they still show the old name: ' + skipped.join(', ') + '. Publish the latest firestore.rules and try again.' : ''), skipped.length ? 'error' : 'ok');
    await safeRender();
  } catch (err) {
    say('renameNote', 'Could not change the name: ' + (err.code === 'permission-denied' ? 'publish the latest firestore.rules in the Firebase console first.' : (err.code || err.message)), 'error');
    reportError(err, 'Changing a name');
  } finally { if (btn) btn.disabled = false; }
}

async function addEmployee(ev) {
  ev.preventDefault();
  const set = await getSettings();
  const name = $('ename').value.trim();
  const pw = $('epw').value;
  if (pw.length < 6) return say('note', 'The temporary password needs at least 6 characters.', 'error');
  const email = $('eemail').value.trim() ? $('eemail').value.trim().toLowerCase() : nameToMail(name);
  const team = $('eteam').value, start = $('estart').value || null;
  const d = defaultsFor(team, start, set);
  const num = (id, fallback) => ($(id).value === '' ? fallback : parseFloat($(id).value));
  const initials = makeInitials(name, new Set(EMPS.map(x => x.initials)));

  const sec = firebase.initializeApp(firebase.app().options, 'secondary-' + Date.now());
  try {
    const cred = await sec.auth().createUserWithEmailAndPassword(email, pw);
    const uid = cred.user.uid;
    const batch = db.batch();
    batch.set(db.collection('profiles').doc(uid), { displayName: name, role: $('erole').value, mustChangePassword: true, createdAt: TS() });
    batch.set(db.collection('employees').doc(uid), {
      userId: uid, displayName: name, initials, department: '', team, startDate: start,
      allowanceDays: num('eallow', d.allowanceDays), carryoverDays: num('ecarry', 0),
      accrualDays: d.accrualDays, longServiceDays: num('elong', d.longServiceDays),
      active: true, createdAt: TS()
    });
    batch.set(db.collection('loginDirectory').doc(uid), { displayName: name, emailLogin: !!$('eemail').value.trim() });
    await batch.commit();
    say('addNote', `Created ${name}. Login: ${email}`, 'ok');
    $('newEmp').reset();
    $('epw').value = DEFAULT_PW;
    safeRender();
  } catch (err) { say('addNote', err.message, 'error'); }
  finally { try { await sec.auth().signOut(); await sec.delete(); } catch (_) { /* ignore */ } }
}

/* ==========================================================================
   Admin – holiday log (the Excel "Holiday Log" quick-entry sheet)
   ========================================================================== */

let LOGS = [];

async function initLog() {
  const s = await guard({ admin: true });
  if (!s) return;
  const set = await getSettings();
  $('ltype').innerHTML = set.leaveTypes.map(t => `<option>${esc(t)}</option>`).join('');
  $('lfilter').onchange = renderLog;
  $('logForm').onsubmit = addLog;

  try {
    const es = await db.collection('employees').get();
    EMPS = es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName).sort(byName);
  } catch (err) {
    reportError(err, 'Could not load the employee list');
    $('lemp').innerHTML = '<option value="">Employees could not be loaded</option>';
    return;
  }
  const opts = EMPS.map(x => `<option value="${esc(x.id)}">${esc(x.displayName)}</option>`).join('');
  $('lemp').innerHTML = opts || '<option value="">No employees found</option>';
  $('lfilter').innerHTML = '<option value="">All employees</option>' + opts;
  await loadLog();
}

async function loadLog() {
  try {
    const snap = await db.collection('holidayLog').get();
    LOGS = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    renderLog();
  } catch (err) {
    $('logRows').innerHTML = `<tr><td colspan="6" class="note--error">Could not load the log: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Holiday log');
  }
}

function renderLog() {
  const f = $('lfilter').value;
  const rows = LOGS.filter(l => !f || l.employeeId === f);
  $('logRows').innerHTML = rows.length ? rows.map(l => `
    <tr>
      <td>${esc(dateGB(l.date))}</td><td>${esc(l.employeeName)}</td><td>${esc(l.leaveType)}</td>
      <td>${fmt(l.days)}</td><td>${esc(l.notes)}</td>
      <td><button type="button" class="small red" data-action="log-delete" data-id="${esc(l.id)}">Delete</button></td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty">No entries.</td></tr>';
}

async function addLog(ev) {
  ev.preventDefault();
  const emp = EMPS.find(x => x.id === $('lemp').value);
  const days = parseFloat($('ldays').value);
  if (!emp || !$('ldate').value || !(days > 0)) return say('note', 'Choose an employee, date and number of days.', 'error');
  try {
    await db.collection('holidayLog').add({
      employeeId: emp.id, userId: emp.userId, employeeName: emp.displayName,
      date: $('ldate').value, leaveType: $('ltype').value, days, notes: $('lnotes').value.trim(), createdAt: TS()
    });
    $('ldate').value = ''; $('lnotes').value = ''; $('ldays').value = '1';
    say('note', 'Entry added.', 'ok');
    loadLog();
  } catch (err) { say('note', err.message, 'error'); }
}

async function deleteLog(id) {
  if (!confirm('Delete this entry?')) return;
  try { await db.collection('holidayLog').doc(id).delete(); loadLog(); }
  catch (err) { say('note', err.message, 'error'); }
}

/* ==========================================================================
   Calendar – approved/pending leave + the rota + shutdown (also used on the approvals page)
   ========================================================================== */

let monthDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

async function setupCalendar() {
  const set = await getSettings();
  const today = iso(new Date());
  if (today < set.holidayYearStart || today > set.holidayYearEnd) {
    const [y, m] = set.holidayYearStart.split('-').map(Number);
    monthDate = new Date(y, m - 1, 1);
  }
}

async function initCalendar() {
  const s = await guard();
  if (!s) return;
  if (s.p.role === 'display') { await initDisplay(); return; }
  await setupCalendar();
  const pick = () => { monthDate = new Date(Number($('calY').value), Number($('calM').value), 1); draw(); };
  $('calM').onchange = pick; $('calY').onchange = pick;
  draw();   // the month shows first; the bank holiday list below it fills in when it arrives
  try {
    const bh = await memo('bankHolidays', async () => {
      const snap = await db.collection('bankHolidays').orderBy(firebase.firestore.FieldPath.documentId()).get();
      return snap.docs.map(d => ({ id: d.id, name: d.data().name }));
    }, LONG_TTL);
    $('bhRows').innerHTML = bh.map(d => `<tr><td>${esc(dateGB(d.id))}</td><td>${esc(d.name)}</td></tr>`).join('')
      || '<tr><td colspan="2" class="empty">None loaded.</td></tr>';
  } catch (err) { reportError(err, 'Bank holidays'); }
}

function changeMonth(n) { monthDate.setMonth(monthDate.getMonth() + n); draw(); }

function gotoMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  monthDate = new Date(y, m - 1, 1);
  draw();
  $('grid').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// HTML for one month: weekday headings, then a cell per day with rota tags and leave chips
function monthCells(y, m, entries, rota, set) {
  const first = new Date(y, m, 1), last = new Date(y, m + 1, 0);
  let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => `<div class="head">${x}</div>`).join('');
  for (let i = 0; i < (first.getDay() + 6) % 7; i++) html += '<div class="day blank"></div>';

  for (let d = 1; d <= last.getDate(); d++) {
    const k = iso(new Date(y, m, d)), r = rota[k] || {};
    const shut = inShutdown(k, set);
    const cls = ['day', isWeekend(k) ? 'off' : '', r.bankHoliday ? 'bank' : '', shut ? 'shut' : ''].filter(Boolean).join(' ');

    const oncall = window.ocChip ? window.ocChip(k) : '';   // who is on call (assets/oncall.js)
    if (isWeekend(k)) { html += `<div class="${cls}"><b>${d}</b>${oncall ? `<div>${window.ocChip(k, true)}</div>` : ''}</div>`; continue; }

    let tags = '';
    if (!r.bankHoliday && !shut) {
      if (r.team1Off) tags += '<span class="tag t1">T1 off</span>';
      if (r.team2Off) tags += '<span class="tag t2">T2 off</span>';
    }
    if (shut) tags += '<span class="tag">Shutdown</span>';

    const chips = entries.filter(x => x.startDate <= k && x.endDate >= k)
      .map(x => {
        const unpaid = Array.isArray(x.unpaidDates) && x.unpaidDates.includes(k);
        const who = x.employeeName || NAMES[x.employeeId] || DIRNAMES[x.employeeId] || x.initials;
        const tip = who + (x.session !== 'FULL' ? ` (${x.session === 'AM' ? 'morning' : 'afternoon'})` : '') + (x.status === 'pending' ? ' – awaiting approval' : '') + (unpaid ? ' – unpaid day' : '');
        return `<span class="chip ${esc(x.status)}${unpaid ? ' unpaid' : ''}" title="${esc(tip)}" aria-label="${esc(tip)}">${esc(x.initials)}${x.session !== 'FULL' ? ' ' + esc(x.session) : ''}</span>`;
      }).join('');

    // The date and the T1 / T2 off tags share one line
    html += `<div class="${cls}"><div class="dh"><b>${d}</b>${tags}</div>${r.bankHoliday ? `<small>${esc(r.label)}</small>` : ''}<div>${chips}</div>${oncall ? `<div>${oncall}</div>` : ''}</div>`;
  }
  return html;
}

// Leave entries and rota days between two dates
async function loadRange(fIso, lIso, noteId) {
  try {
    // Only leave that could touch this period: it must start before the end, and (allowing for up to
    // 90 days of continuous leave) not before 90 days ahead of the start. Older entries are never downloaded.
    const back = new Date(fIso + 'T12:00:00'); back.setDate(back.getDate() - 90);
    const [es, rota, names] = await Promise.all([
      db.collection('calendarEntries').where('startDate', '>=', iso(back)).where('startDate', '<=', lIso).get(),
      getRota(fIso, lIso),
      memo('directory', async () => { try { const dir = await db.collection('loginDirectory').get(); return Object.fromEntries(dir.docs.map(d => [d.id, d.data().displayName])); } catch (_) { return null; } })
    ]);
    if (names) DIRNAMES = names;   // names are optional: initials still show without them
    if (window.ocLoad) await window.ocLoad(fIso, lIso);   // on-call rota and swaps (assets/oncall.js)
    say(noteId, '');
    return { ok: true, entries: es.docs.map(d => d.data()).filter(x => x.endDate >= fIso), rota };
  } catch (err) {
    say(noteId, 'Could not load the calendar: ' + (err.code || err.message), 'error');
    return { ok: false, entries: [], rota: {} };
  }
}

// keep the month and year drop-downs in step with the month on show (years: two back to three ahead, plus the one shown)
function syncMonthPicker(y, m, mId = 'calM', yId = 'calY') {
  const sy = $(yId), now = new Date().getFullYear();
  if (!sy) return;
  const years = new Set([y]);
  for (let i = now - 2; i <= now + 3; i++) years.add(i);
  sy.innerHTML = [...years].sort().map(v => `<option value="${v}">${v}</option>`).join('');
  sy.value = String(y); $(mId).value = String(m);
}

async function draw() {
  const set = await getSettings();
  const y = monthDate.getFullYear(), m = monthDate.getMonth();
  $('month').textContent = monthDate.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  syncMonthPicker(y, m);
  const { entries, rota } = await loadRange(iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0)), 'calnote');
  $('grid').innerHTML = monthCells(y, m, entries, rota, set);
}

/* ---------- office TV: read-only, several months, refreshes itself ---------- */

const TV_MONTHS = [1, 2, 3, 4, 6, 12];
const TV_COLUMNS = { 1: 1, 2: 2, 3: 3, 4: 2, 6: 3, 12: 4 };

async function initDisplay() {
  $('staffView').hidden = true;
  $('tvView').hidden = false;
  document.body.classList.add('tv');
  const sel = $('months');
  sel.innerHTML = TV_MONTHS.map(n => `<option value="${n}">${n} ${n === 1 ? 'month' : 'months'}</option>`).join('');
  let saved = 3;
  try { saved = Number(localStorage.getItem('tvMonths')) || 3; } catch (_) { /* storage unavailable */ }
  sel.value = TV_MONTHS.includes(saved) ? saved : 3;
  sel.onchange = () => {
    try { localStorage.setItem('tvMonths', sel.value); } catch (_) { /* ignore */ }
    drawTv();
  };
  const pickTv = () => { tvStart = new Date(Number($('tvY').value), Number($('tvM').value), 1); drawTv(); };
  $('tvM').onchange = pickTv; $('tvY').onchange = pickTv;
  await drawTv();
  // pick up new requests and the change of month: every 30 minutes, and not overnight when nobody is watching
  setInterval(() => { const h = new Date().getHours(); if (h >= 6 && h < 20 && !document.hidden) drawTv(); }, 30 * 60 * 1000);
}

let tvStart = null;   // null = follow today's month; set when someone picks a start month on the display page

async function drawTv() {
  const set = await getSettings();
  const n = Number($('months').value);
  const now = new Date();
  const start = tvStart || new Date(now.getFullYear(), now.getMonth(), 1);
  syncMonthPicker(start.getFullYear(), start.getMonth(), 'tvM', 'tvY');
  const end = new Date(start.getFullYear(), start.getMonth() + n, 0);
  const { ok, entries, rota } = await loadRange(iso(start), iso(end), 'tvNote');
  if (!ok) return;

  let html = '';
  for (let i = 0; i < n; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    html += `<section class="month-card"><h2>${d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><div class="grid">${monthCells(d.getFullYear(), d.getMonth(), entries, rota, set)}</div></section>`;
  }
  $('tvMonths').className = `tv-months cols-${TV_COLUMNS[n]} rows-${Math.ceil(n / TV_COLUMNS[n])}`;
  $('tvMonths').innerHTML = html;
  say('tvNote', 'Updated ' + now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
}

/* ---------- start ---------- */

const EXPECTED_PAGE = {
  'index.html': 'login', 'change-password.html': 'change', 'employee.html': 'employee',
  'calendar.html': 'calendar', 'admin.html': 'admin', 'employees.html': 'employees', 'admin-tools.html': 'ad-tools', 'admin-permissions.html': 'ad-perms', 'holiday-log.html': 'log'
};

function fileMismatch() {
  const file = location.pathname.split('/').pop() || 'index.html';
  if (!EXPECTED_PAGE[file] || EXPECTED_PAGE[file] === page) return false;
  const bar = document.createElement('div');
  bar.className = 'banner';
  bar.textContent = `Wrong page content: ${file} should contain the "${EXPECTED_PAGE[file]}" page but contains "${page || 'unknown'}". Re-upload the correct ${file} from the project folder.`;
  document.body.prepend(bar);
  return true;
}

// On a phone, tables with class "stack" turn into cards. Each cell gets its column heading as a label.
function labelStackedTables(root) {
  (root || document).querySelectorAll('table.stack').forEach(t => {
    const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach(tr => {
      [...tr.children].forEach((td, i) => { if (!td.dataset.label && heads[i] && !td.classList.contains('empty')) td.dataset.label = heads[i]; });
    });
  });
}
new MutationObserver(() => labelStackedTables()).observe(document.body, { childList: true, subtree: true });
labelStackedTables();

document.body.insertAdjacentHTML('beforeend', `<footer class="ver">Version ${APP_VERSION} · Created by Connor Dennison</footer>`);

const INIT = { login: initLogin, change: initChange, employee: initEmployee, admin: initAdmin, employees: initEmployees, 'ad-tools': initTools, log: initLog, calendar: initCalendar };
function start() {
  if (fileMismatch()) return;
  if (INIT[page]) Promise.resolve().then(() => INIT[page]()).catch(err => { console.error(err); showLoadError(err); });
  else if (page) reportError(new Error('This page needs assets/timesheet.js uploaded next to assets/app.js.'), 'Page not ready');
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

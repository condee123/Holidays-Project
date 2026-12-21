/* ==========================================================================
   Clock Cards project (version 34)
   - the pay engine (rounding, lunch, standard / 1.5x / 2x hours) - plain functions, no page code
   - clock-cards.html : pick a person and a week, type the times printed on the card, check, approve
   - clock-month.html : monthly hours for office staff (worked, target, hours still owed)
   - admin-teams.html : working hours for each team, and a way to add new teams
   Cards are stored in clockCards/{employeeId_weekStart}, one per person per week (Monday to Sunday).
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'clock-cards.html': 'ck-cards', 'clock-month.html': 'ck-month', 'admin-teams.html': 'ad-teams' });
Object.assign(INIT, { 'ck-cards': initClockCards, 'ck-month': initClockMonth, 'ad-teams': initTeamsAdmin });
Object.assign(ACTIONS, {
  'ck-prev': () => ckGoWeek(addDays(CK.ws, -7)),
  'ck-next': () => ckGoWeek(addDays(CK.ws, 7)),
  'ck-this': () => ckGoWeek(mondayOf(iso(new Date()))),
  'ck-save': () => ckSave('draft'),
  'ck-send': () => ckSave('entered'),
  'ck-approve': () => ckSave('approved'),
  'ck-reopen': () => ckSave('entered', true),
  'ck-scan': () => $('ckPhoto').click(),
  'tx-save': () => txSave(),
  'sc-save': () => scSave(),
  'ck-open': el => ckOpen(el.dataset.emp, el.dataset.week),
  'ck-clear-ov': el => { delete CK.override[el.dataset.f]; ckRefresh(); },
  'tm-save': el => tmSave(el.dataset.team),
  'tm-reset': el => tmReset(el.dataset.team),
  'tm-add': () => tmAdd()
});

/* ---------- storing days ----------
   Firestore does not allow an array inside an array, so each In/Out pair is stored as a small map {i, o}.
   On the page (and in computeWeek) a pair is still [in, out]. unpackDays also reads the old array form. */
function packDays(days) {
  const out = {};
  Object.keys(days || {}).forEach(k => { const d = days[k]; out[k] = { ...d, p: (d.p || []).map(x => ({ i: (x && x[0]) || '', o: (x && x[1]) || '' })) }; });
  return out;
}
function unpackDays(days) {
  const out = {};
  Object.keys(days || {}).forEach(k => { const d = days[k]; out[k] = { ...d, p: (d.p || []).map(x => (Array.isArray(x) ? x : [(x && x.i) || '', (x && x.o) || ''])) }; });
  return out;
}

/* ---------- time helpers ---------- */

// "0702", "702", "7:02", "7.02", "7" all mean 07:02 / 07:00. Returns minutes after midnight, or null.
function parseT(v) {
  if (v === null || v === undefined) return null;
  let s = String(v).trim();
  if (!s) return null;
  let h, m;
  if (/[:.]/.test(s)) { const [a, b = '0'] = s.split(/[:.]/); h = parseInt(a, 10); m = parseInt(b, 10); }
  else {
    s = s.replace(/\D/g, '');
    if (!s) return null;
    if (s.length <= 2) { h = parseInt(s, 10); m = 0; }
    else { h = parseInt(s.slice(0, s.length - 2), 10); m = parseInt(s.slice(-2), 10); }
  }
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return null;
  return h * 60 + m;
}
const fmtT = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const normT = v => { const m = parseT(v); return m === null ? '' : fmtT(m); };
const hh = n => String(Math.round((Number(n) || 0) * 100) / 100);
const ceil15 = m => Math.ceil(m / 15) * 15;      // clocking in at 7:02 is paid from 7:15
const floor15 = m => Math.floor(m / 15) * 15;    // clocking out at 15:59 is paid to 15:45
const dowOf = s => parseDate(s).getDay();        // 0 = Sunday ... 6 = Saturday

/* ---------- teams ---------- */

// days: 0 = Sunday ... 6 = Saturday. A day that is missing is not a working day for that team.
const wk = (start, end, noDinner) => ({ start, end, noDinner: !!noDinner });
const FIVE_DAY = { 1: wk('07:00', '16:00'), 2: wk('07:00', '16:00'), 3: wk('07:00', '16:00'), 4: wk('07:00', '16:00'), 5: wk('07:00', '14:30') };
const FOUR_DAY = { 1: wk('07:00', '17:30'), 2: wk('07:00', '17:30'), 3: wk('07:00', '17:30'), 4: wk('07:00', '17:30'), 5: wk('07:00', '17:30') };
const OFFICE = { 1: wk('08:00', '16:30'), 2: wk('08:00', '16:30'), 3: wk('08:00', '16:30'), 4: wk('08:00', '16:30'), 5: wk('08:00', '14:30') };
const CK_BUILTIN = {
  '5-Day Week': { days: FIVE_DAY, overtime: true, pay: 'weekly' },
  'Team 1': { days: FOUR_DAY, overtime: true, pay: 'weekly', weekly: 40, rota: true },
  'Team 2': { days: FOUR_DAY, overtime: true, pay: 'weekly', weekly: 40, rota: true },
  'Office Staff': { days: OFFICE, overtime: false, pay: 'monthly' },
  'Design Team': { days: FIVE_DAY, overtime: false, pay: 'weekly' }
};
let CK_TEAMS = null;

async function ckTeams(force) {
  if (CK_TEAMS && !force) return CK_TEAMS;
  let over = {};
  try {
    const d = await memo('clockTeams', async () => { const s = await db.doc('settings/clockTeams').get(); return s.exists ? s.data() : { teams: {} }; });
    over = (d && d.teams) || {};
  } catch (err) { console.warn('Team hours not loaded, using the defaults:', err.message); }
  CK_TEAMS = {};
  Object.keys(CK_BUILTIN).forEach(k => { CK_TEAMS[k] = { ...CK_BUILTIN[k], builtin: true, ...(over[k] || {}) }; });
  Object.keys(over).forEach(k => { if (!CK_BUILTIN[k]) CK_TEAMS[k] = { ...over[k], custom: true }; });
  return CK_TEAMS;
}
const teamOf = name => (CK_TEAMS && CK_TEAMS[name]) || CK_BUILTIN[name] || CK_BUILTIN['5-Day Week'];

// Paid hours in one standard day (this is also what a paid day off is worth)
function dayHours(team, dow) {
  const c = team.days && team.days[dow];
  if (!c) return 0;
  const a = parseT(c.start), b = parseT(c.end);
  if (a === null || b === null || b <= a) return 0;
  return Math.max(0, (b - a - (c.noDinner ? 0 : 30)) / 60);
}
const weeklyStd = team => (Number(team.weekly) > 0 ? Number(team.weekly) : [0, 1, 2, 3, 4, 5, 6].reduce((t, d) => t + dayHours(team, d), 0));

/* ---------- the pay engine ---------- */
/* days: { 'YYYY-MM-DD': { p: [['08:02','16:31'], ...up to 3 pairs], nd: true if no dinner, lv: '' | 'f' | 'a' | 'p' | 'x' } }
   lv: f = paid day off, a = paid morning off, p = paid afternoon off, x = rest day (nothing due)  */
const NIGHT_START_BEFORE = 4 * 60;   // a shift that clocks in before 04:00 is a night shift that "starts after midnight": 2x until 07:00
const SUNDAY_LUNCH_OVER = 6.5 * 60; // on a Sunday lunch is only taken off when more than 6.5 hours are worked
function computeWeek(team, ws, days, extraApproved) {
  const ot = team.overtime !== false;
  const res = { days: [], ordTotal: 0, leaveTotal: 0, x2: 0, x1: 0, x15: 0, extra: 0, std: weeklyStd(team), warnings: [] };
  weekDates(ws).forEach(date => {
    const d = (days && days[date]) || {};
    const dow = dowOf(date);
    const r = { date, dow, ord: 0, x2: 0, leave: 0, lunch: 0, pairs: [], flags: [] };
    let ordMin = 0, x2Min = 0, anyPair = false, allOutside = true;
    const win = team.days && team.days[dow], winS = win ? parseT(win.start) : null, winE = win ? parseT(win.end) : null;
    (d.p || []).forEach(pr => {
      const ai = parseT(pr[0]), bi = parseT(pr[1]);
      if (ai === null && bi === null) return;
      if (ai === null || bi === null) { r.flags.push('A clock-in or clock-out time is missing'); r.pairs.push({ bad: true }); return; }
      const s = ceil15(ai);
      let e = floor15(bi), over = false;
      if (bi < ai) { e += 1440; over = true; }          // clocked out after midnight
      if (e <= s) { r.pairs.push({ pIn: s, pOut: e, mins: 0, over }); return; }
      if (e - s > 16 * 60) r.flags.push('More than 16 hours in one go: please check the times');
      r.pairs.push({ pIn: s, pOut: e % 1440, mins: e - s, over });
      anyPair = true;
      // a shift wholly outside the day's normal hours (e.g. 18:00 to 22:00) has no lunch taken off
      if (!(winS !== null && winE !== null && (s >= winE || e <= winS))) allOutside = false;
      // part on the clock-in day
      const m1 = Math.max(0, Math.min(e, 1440) - s);
      if (m1) {
        if (ot && dow === 0) x2Min += m1;
        else if (ot && s < NIGHT_START_BEFORE) {                    // started after midnight: 2x until 07:00
          const early = Math.max(0, Math.min(e, 420) - s);
          x2Min += early; ordMin += m1 - early;
        } else ordMin += m1;
      }
      // part after midnight (belongs to the next calendar day)
      const a2 = Math.max(s, 1440) - 1440, b2 = e - 1440;
      if (b2 > a2) {
        if (!ot) ordMin += b2 - a2;
        else if (dowOf(addDays(date, 1)) === 0) x2Min += b2 - a2;
        else { const early = Math.max(0, Math.min(b2, 420) - a2); x2Min += early; ordMin += (b2 - a2) - early; }  // 2x until 7am
      }
    });
    const total = ordMin + x2Min;
    const skipLunch = (anyPair && allOutside) || (dow === 0 && total <= SUNDAY_LUNCH_OVER);
    if (total > 0 && !d.nd && !skipLunch) {
      const lunch = Math.min(30, total);
      r.lunch = lunch;
      let rest = lunch;
      const fromX2First = ot && dow === 0;
      const take = (isX2, avail) => { const t = Math.min(rest, avail); rest -= t; return t; };
      if (fromX2First) { x2Min -= take(true, x2Min); ordMin -= take(false, ordMin); }
      else { ordMin -= take(false, ordMin); x2Min -= take(true, x2Min); }
    }
    r.ord = ordMin / 60; r.x2 = x2Min / 60;
    const full = dayHours(team, dow);
    r.leave = d.lv === 'f' ? full : (d.lv === 'a' || d.lv === 'p') ? full / 2 : 0;
    r.flags.forEach(f => res.warnings.push(`${dayName(date)}: ${f}`));
    res.ordTotal += r.ord; res.leaveTotal += r.leave; res.x2 += r.x2;
    res.days.push(r);
  });
  const completed = res.ordTotal + res.leaveTotal;
  if (ot) {
    res.x15 = Math.min(res.ordTotal, Math.max(0, completed - res.std));      // only after the standard hours are done
    res.x1 = res.ordTotal - res.x15 + res.leaveTotal;
  } else if (team.pay === 'weekly') {
    res.extra = Math.min(res.ordTotal, Math.max(0, completed - res.std));    // extra hours need approving to be paid
    res.x1 = res.ordTotal - res.extra + res.leaveTotal + (extraApproved ? res.extra : 0);
  } else {
    res.x1 = res.ordTotal + res.leaveTotal;                                   // monthly staff: the month is checked on the dashboard
  }
  return res;
}

/* ---------- the clock cards page ---------- */

const CK = { emp: null, ws: mondayOf(iso(new Date())), days: {}, extraCols: false, override: {}, extraApproved: false,
  status: '', log: [], storedOv: {}, dirty: false, canEnter: false, canApprove: false, people: [], set: null, rota: {}, cal: [], auto: {}, week1: {}, low: {}, note: {} };
const CK_LV = { '': 'Worked', f: 'Paid day off', a: 'Paid morning off', p: 'Paid afternoon off', x: 'Rest day' };
const cardId = (empId, ws) => `${empId}_${ws}`;

async function initClockCards() {
  const s = await guard({ clock: 'any' });
  if (!s) return;
  window._ckSession = s;
  CK.canEnter = s.p.role === 'admin' || s.p.clockEntry === true;
  CK.canApprove = s.p.role === 'admin' || s.p.clockApprove === true;
  CK.me = (s.emp && s.emp.displayName) || s.p.displayName || 'Someone';
  CK.set = await getSettings();
  await ckTeams();
  await ckLoadWeek1();
  // the scan feature is admin-only until an admin switches it on for everyone with clock card access (Admin Tools)
  const scanBox = $('ckScanCard');
  scanBox.hidden = !(CK.scanOn || window._isAdminSession);
  $('ckScanAdmin').hidden = CK.scanOn || !window._isAdminSession;
  try {
    const es = await db.collection('employees').get();
    CK.people = es.docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName).sort(byName);
  } catch (err) { reportError(err, 'Could not load the employees'); return; }
  $('ckPerson').innerHTML = '<option value="">Choose a person…</option>' + CK.people.map(e => `<option value="${esc(e.id)}">${esc(e.displayName)} (${esc(e.team)})</option>`).join('');
  $('ckPerson').onchange = () => ckLoad();
  $('ckWeek').onchange = () => { if ($('ckWeek').value) ckGoWeek($('ckWeek').value); };
  $('ckPhoto').onchange = ckScanPhoto;
  $('ckExtra').onchange = () => { CK.extraCols = $('ckExtra').checked; ckDrawGrid(); };
  $('ckGrid').addEventListener('input', ckOnInput);
  $('ckGrid').addEventListener('change', ckOnInput);
  $('ckGrid').addEventListener('keydown', ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); ckFocusNext(ev.target); }
    // Tab goes straight along the In and Out boxes, day after day; at either end it carries on to the rest of the page as normal
    if (ev.key === 'Tab' && ev.target.classList && ev.target.classList.contains('ck-t')) {
      const all = Array.from($('ckGrid').querySelectorAll('input.ck-t:not(:disabled)'));
      const i = all.indexOf(ev.target), n = i + (ev.shiftKey ? -1 : 1);
      if (i >= 0 && all[n]) { ev.preventDefault(); all[n].focus(); all[n].select(); }
    }
  });
  $('ckTotals').addEventListener('input', ev => {
    const el = ev.target.closest('[data-ov]');
    if (el) { const v = el.value.trim(); if (v === '') delete CK.override[el.dataset.ov]; else CK.override[el.dataset.ov] = Math.max(0, parseFloat(v) || 0); CK.dirty = true; ckRefresh(true); }
    if (ev.target.id === 'ckExtraOk') { CK.extraApproved = ev.target.checked; CK.dirty = true; ckRefresh(); }
  });
  ckFillWeeks();
  $('ckWait').hidden = !CK.canApprove;
  if (CK.canApprove) ckWaiting();
  ckDrawGrid();
  // opened from Approve clock cards: ?emp=...&week=...
  const q = new URLSearchParams(location.search);
  if (q.get('emp') && CK.people.some(e => e.id === q.get('emp'))) ckOpen(q.get('emp'), /^\d{4}-\d{2}-\d{2}$/.test(q.get('week') || '') ? mondayOf(q.get('week')) : CK.ws);
}

async function ckWaiting() {
  try {
    const snap = await db.collection('clockCards').where('status', '==', 'entered').get();
    const rows = snap.docs.map(d => d.data()).sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1));
    $('ckWaitRows').innerHTML = rows.map(c => `<tr><td data-label="Name"><b>${esc(c.employeeName)}</b></td><td data-label="Week">${esc(dateGB(c.weekStart))} – ${esc(dateGB(addDays(c.weekStart, 6)))}</td>
      <td data-label="Hours (1x / 1.5x / 2x)">${hh(c.calc && c.calc.x1)} / ${hh(c.calc && c.calc.x15)} / ${hh(c.calc && c.calc.x2)}</td>
      <td class="tl-actions"><button type="button" class="small" data-action="ck-open" data-emp="${esc(c.employeeId)}" data-week="${esc(c.weekStart)}">Open</button></td></tr>`).join('')
      || '<tr><td colspan="4" class="empty">Nothing is waiting for approval.</td></tr>';
  } catch (err) { $('ckWaitRows').innerHTML = `<tr><td colspan="4" class="note--error">Could not load: ${esc(err.code || err.message)}</td></tr>`; }
}

function ckOpen(empId, week) {
  $('ckPerson').value = empId;
  CK.ws = week; ckFillWeeks();
  ckLoad();
  $('ckPerson').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ckGoWeek(ws) {
  if (CK.dirty && !confirm('You have changes that are not saved. Leave this week without saving?')) { ckFillWeeks(); return; }
  CK.ws = ws; ckFillWeeks();
  ckLoad();
}

/* ---------- tax weeks ---------- */

// Week 1 of a tax year is the week containing 1 April unless an admin has set another start date on the Admin Tools page
// (stored in settings/timesheet.week1, the same place the timesheet pages use, so the week numbers always agree).
async function ckLoadWeek1() {
  try { const sn = await db.doc('settings/timesheet').get(); CK.week1 = (sn.exists && sn.data().week1) || {}; CK.scanOn = !!(sn.exists && sn.data().scanEnabled); }
  catch (err) { CK.week1 = {}; CK.scanOn = false; }
}
const ckWeek1Of = y => CK.week1[y] || mondayOf(`${y}-04-01`);
function ckTax(ws) {
  const y = Number(ws.slice(0, 4));
  const ty = ws >= ckWeek1Of(y) ? y : y - 1;
  return { taxYear: ty, weekNo: Math.round((parseDate(ws) - parseDate(ckWeek1Of(ty))) / (7 * DAY_MS)) + 1 };
}
function ckWeekLabel(ws) {
  const t = ckTax(ws), a = parseDate(ws), b = parseDate(addDays(ws, 6));
  const f = (d, y) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: y ? 'numeric' : undefined });
  return `Week ${t.weekNo} · ${f(a)} – ${f(b, true)}`;
}
// The week drop-down: about a year back to a couple of months ahead, plus whichever week is chosen
function ckFillWeeks() {
  const sel = $('ckWeek'), now = mondayOf(iso(new Date()));
  const list = new Set([CK.ws]);
  for (let i = -60; i <= 10; i++) list.add(addDays(now, i * 7));
  sel.innerHTML = [...list].sort().reverse().map(w => `<option value="${w}"${w === CK.ws ? ' selected' : ''}>${esc(ckWeekLabel(w))}${w === now ? ' (this week)' : ''}</option>`).join('');
  sel.value = CK.ws;
}

// Is this a rota rest day for Team 1 / Team 2? The rota data only exists from 2027, so earlier dates (the Christmas 2026 shutdown)
// are worked out from the same two-week pattern: each team has one of Monday / Friday off every week, swapping each fortnight.
// Week commencing 4 Jan 2027: Team 2 off Monday, Team 1 off Friday; the following week the other way round.
function ckRotaOff(teamName, date, r) {
  if (r && (r.team1Off !== undefined || r.team2Off !== undefined)) return teamName === 'Team 1' ? !!r.team1Off : teamName === 'Team 2' ? !!r.team2Off : false;
  if (teamName !== 'Team 1' && teamName !== 'Team 2') return false;
  const dow = dowOf(date);
  if (dow !== 1 && dow !== 5) return false;
  const weeks = Math.round((parseDate(mondayOf(date)) - parseDate('2027-01-04')) / (7 * DAY_MS));
  const even = ((weeks % 2) + 2) % 2 === 0;
  // even weeks: Team 2 has Monday off, Team 1 has Friday off; odd weeks: Team 1 Monday, Team 2 Friday
  const monOff = even ? 'Team 2' : 'Team 1', friOff = even ? 'Team 1' : 'Team 2';
  return dow === 1 ? teamName === monOff : teamName === friOff;
}

async function ckLoad() {
  const id = $('ckPerson').value;
  CK.emp = CK.people.find(e => e.id === id) || null;
  CK.days = {}; CK.override = {}; CK.storedOv = {}; CK.log = []; CK.status = ''; CK.extraApproved = false; CK.dirty = false; CK.auto = {}; CK.low = {}; CK.note = {};
  say('ckNote', '');
  if (!CK.emp) { ckDrawGrid(); return; }
  $('ckLoading').hidden = false;
  try {
    const team = teamOf(CK.emp.team);
    const to = addDays(CK.ws, 6);
    const [snap, rota, cal] = await Promise.all([
      db.collection('clockCards').doc(cardId(CK.emp.id, CK.ws)).get(),
      getRota(CK.ws, to).catch(() => ({})),
      db.collection('calendarEntries').where('employeeId', '==', CK.emp.id).get().then(s => s.docs.map(d => d.data())).catch(() => [])
    ]);
    CK.rota = rota; CK.cal = cal;
    // what the holiday tracker says about each day (used for days nobody has filled in yet)
    weekDates(CK.ws).forEach(date => {
      const dow = dowOf(date), r = rota[date] || {};
      const works = !!(team.days && team.days[dow]);
      const rest = team.rota && ckRotaOff(CK.emp.team, date, rota[date]);
      if (rest && !isWeekend(date)) { CK.auto[date] = { lv: 'x', why: 'Rest day (rota)' }; return; }
      if (!works) { CK.auto[date] = { lv: 'x', why: 'Not a working day for this team' }; return; }
      if (r.bankHoliday) { CK.auto[date] = { lv: 'f', why: 'Bank holiday' }; return; }
      if (inShutdown(date, CK.set)) { CK.auto[date] = { lv: 'f', why: 'Company shutdown' }; return; }
      const c = cal.find(x => x.status === 'approved' && x.startDate <= date && x.endDate >= date && !(x.unpaidDates || []).includes(date));
      if (c) { CK.auto[date] = { lv: c.session === 'AM' ? 'a' : c.session === 'PM' ? 'p' : 'f', why: 'Approved holiday' }; return; }
      if (cal.some(x => x.status === 'pending' && x.startDate <= date && x.endDate >= date)) CK.note[date] = 'Holiday requested, not approved yet';
    });
    if (snap.exists) {
      const c = snap.data();
      CK.days = unpackDays(c.days); CK.override = { ...(c.override || {}) }; CK.storedOv = { ...(c.override || {}) };
      CK.log = Array.isArray(c.log) ? c.log : []; CK.status = c.status || 'draft'; CK.extraApproved = c.extraApproved === true;
      CK.exists = true;
      // a holiday booked (or cancelled) after the card was saved still flows in on days with no times
      if (CK.status !== 'approved') weekDates(CK.ws).forEach(date => {
        const d = CK.days[date], a = CK.auto[date];
        if (d && !(d.p || []).some(x => x && (x[0] || x[1])) && !d.nd) {
          const want = a ? a.lv : '';
          if ((d.lv || '') !== want) { d.lv = want; CK.dirty = true; }
        }
      });
    } else CK.exists = false;
    CK.extraCols = Object.values(CK.days).some(d => d.p && d.p.slice(1).some(p => p && (p[0] || p[1])));
    $('ckExtra').checked = CK.extraCols;
  } catch (err) { reportError(err, 'Could not load the clock card'); }
  $('ckLoading').hidden = true;
  ckDrawGrid();
}

// Rows: one per day, up to three In/Out pairs, like the printed card
function ckDrawGrid() {
  const box = $('ckGrid');
  if (!CK.emp) { box.innerHTML = '<p class="empty">Choose a person to start.</p>'; $('ckResult').hidden = true; $('ckHead').textContent = ''; return; }
  const team = teamOf(CK.emp.team);
  const locked = !CK.canEnter || CK.status === 'approved';
  const pairs = CK.extraCols ? 3 : 1;
  $('ckHead').innerHTML = `<b>${esc(CK.emp.displayName)}</b> · ${esc(CK.emp.team)} · week ${esc(dateGB(CK.ws))} – ${esc(dateGB(addDays(CK.ws, 6)))} ${ckPill()}`;
  const th = Array.from({ length: pairs }, (_, i) => `<th scope="col">In${pairs > 1 ? ' ' + (i + 1) : ''}</th><th scope="col">Out${pairs > 1 ? ' ' + (i + 1) : ''}</th>`).join('');
  box.innerHTML = `<table class="stack ck-table"><thead><tr><th scope="col">Day</th><th scope="col">Day type</th>${th}<th scope="col">No dinner</th><th scope="col">Paid times</th><th scope="col">Hours</th></tr></thead><tbody>${
    weekDates(CK.ws).map(date => {
      const d = CK.days[date] || {};
      const lv = d.lv !== undefined && d.lv !== null ? d.lv : (CK.auto[date] ? CK.auto[date].lv : '');
      const why = CK.auto[date] ? `<small class="tl-sub">${esc(CK.auto[date].why)}</small>` : CK.note[date] ? `<small class="tl-sub">${esc(CK.note[date])}</small>` : '';
      const p = d.p || [];
      const cells = Array.from({ length: pairs }, (_, i) => {
        const a = (p[i] && p[i][0]) || '', b = (p[i] && p[i][1]) || '';
        const inp = (k, v) => `<td data-label="${k === 0 ? 'In' : 'Out'}${pairs > 1 ? ' ' + (i + 1) : ''}"><input class="ck-t${CK.low[date + "|" + i + "|" + k] ? " ck-low" : ""}" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="0000" data-date="${date}" data-pair="${i}" data-k="${k}" value="${esc(v)}"${locked ? ' disabled' : ''} aria-label="${esc(dayName(date))} ${k === 0 ? 'clock in' : 'clock out'}${pairs > 1 ? ' ' + (i + 1) : ''}"></td>`;
        return inp(0, a) + inp(1, b);
      }).join('');
      return `<tr data-row="${date}"><td data-label="Day"><b>${esc(dayName(date))}</b><small class="tl-sub">${esc(shortDate(date))}</small>${why}</td>
        <td data-label="Day type"><select class="cell" data-date="${date}" data-lv aria-label="${esc(dayName(date))} day type"${locked ? ' disabled' : ''}>${Object.keys(CK_LV).map(k => `<option value="${k}"${k === lv ? ' selected' : ''}>${CK_LV[k]}</option>`).join('')}</select></td>
        ${cells}
        <td class="chk" data-label="No dinner"><input type="checkbox" data-date="${date}" data-nd${d.nd ? ' checked' : ''}${locked ? ' disabled' : ''} aria-label="${esc(dayName(date))} no dinner (worked through lunch)"></td>
        <td data-label="Paid times" data-out="times"></td><td data-label="Hours" data-out="hours"></td></tr>`;
    }).join('')}</tbody></table>`;
  $('ckResult').hidden = false;
  ckRefresh();
}

function ckPill() {
  const m = { draft: ['Draft', 'pill'], entered: ['Waiting for approval', 'pill'], approved: ['Approved', 'pill ok'] }[CK.status];
  return m ? `<span class="${m[1]}">${m[0]}</span>` : '<span class="pill">Not saved yet</span>';
}

// The days object as shown on screen: saved values, then what the holiday tracker suggests
function ckEffectiveDays() {
  const out = {};
  weekDates(CK.ws).forEach(date => {
    const d = CK.days[date] || {};
    out[date] = { p: d.p || [], nd: !!d.nd, lv: d.lv !== undefined && d.lv !== null ? d.lv : (CK.auto[date] ? CK.auto[date].lv : '') };
  });
  return out;
}

function ckOnInput(ev) {
  const el = ev.target;
  const date = el.dataset.date;
  if (!date) return;
  const d = CK.days[date] || (CK.days[date] = { p: [], nd: false });
  if (el.classList.contains('ck-t')) {
    const i = Number(el.dataset.pair), k = Number(el.dataset.k);
    while (d.p.length <= i) d.p.push(['', '']);
    if (!d.p[i]) d.p[i] = ['', ''];
    d.p[i][k] = el.value.trim();
    delete CK.low[date + '|' + i + '|' + k]; el.classList.remove('ck-low');
    // times typed on a day that defaulted to Rest day: it was worked after all
    if (el.value.trim() && d.lv === undefined && CK.auto[date] && CK.auto[date].lv === 'x') { d.lv = ''; const sl = $('ckGrid').querySelector(`select[data-date="${date}"]`); if (sl) sl.value = ''; }
    // four digits typed: tidy the box (07:02) and jump to the next one
    if (ev.type === 'input' && /^\d{4}$/.test(el.value.trim()) && parseT(el.value) !== null) { el.value = normT(el.value); d.p[i][k] = el.value; ckFocusNext(el); }
  } else if ('lv' in el.dataset) d.lv = el.value;
  else if ('nd' in el.dataset) d.nd = el.checked;
  CK.dirty = true;
  ckRefresh();
}

function ckFocusNext(el) {
  const all = Array.from($('ckGrid').querySelectorAll('input.ck-t:not(:disabled)'));
  const i = all.indexOf(el);
  if (i >= 0 && all[i + 1]) { all[i + 1].focus(); all[i + 1].select(); }
}

// Recalculate and redraw the paid times, hours, totals and warnings (typing never loses focus: only outputs change)
function ckRefresh(keepTotals) {
  if (!CK.emp) return;
  const team = teamOf(CK.emp.team);
  const days = ckEffectiveDays();
  const r = computeWeek(team, CK.ws, days, CK.extraApproved);
  CK.calc = r;
  r.days.forEach(day => {
    const row = $('ckGrid').querySelector(`tr[data-row="${day.date}"]`);
    if (!row) return;
    row.querySelector('[data-out="times"]').innerHTML = day.pairs.map(p => p.bad ? '<span class="was">incomplete</span>' : `${fmtT(p.pIn)} – ${fmtT(p.pOut)}${p.over ? ' <small>(next day)</small>' : ''}`).join('<br>') || '–';
    const worked = day.ord + day.x2;
    row.querySelector('[data-out="hours"]').innerHTML = `<b>${hh(worked)}</b>${day.x2 > 0 ? `<small class="tl-sub">${hh(day.x2)} at 2x</small>` : ''}${day.leave ? `<small class="tl-sub">+ ${hh(day.leave)} paid off</small>` : ''}${day.lunch && !(days[day.date].nd) ? `<small class="tl-sub">after ${day.lunch} min lunch</small>` : ''}`;
  });
  ckDrawTotals(r, team, keepTotals);
}

function ckDrawTotals(r, team, keepFocus) {
  const ot = team.overtime !== false;
  const canOv = CK.canApprove && CK.status !== 'approved';
  const rowsDef = [['x1', 'Standard hours (1x)', r.x1]];
  if (ot) rowsDef.push(['x15', 'Overtime (1.5x)', r.x15], ['x2', 'Sundays and after midnight (2x)', r.x2]);
  const calcTotal = rowsDef.reduce((t, x) => t + x[2], 0);
  const final = k => (CK.override[k] !== undefined ? CK.override[k] : (rowsDef.find(x => x[0] === k) || [0, 0, 0])[2]);
  const finalTotal = rowsDef.reduce((t, x) => t + final(x[0]), 0);
  const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.ov : null;
  const body = rowsDef.map(([k, label, calc]) => {
    const ovd = CK.override[k] !== undefined && Math.abs(CK.override[k] - calc) > 0.001;
    return `<tr${ovd ? ' class="chg"' : ''}><td data-label="Pay rate"><b>${label}</b></td><td data-label="Calculated">${hh(calc)} h</td>
      <td data-label="Override">${canOv ? `<input class="cell num${ovd ? ' ck-red' : ''}" data-ov="${k}" type="number" min="0" step="0.25" inputmode="decimal" placeholder="${hh(calc)}" value="${CK.override[k] !== undefined ? CK.override[k] : ''}" aria-label="Override for ${esc(label)}">${CK.override[k] !== undefined ? ` <button type="button" class="small ghost" data-action="ck-clear-ov" data-f="${k}">Clear</button>` : ''}`
        : (CK.override[k] !== undefined ? `<b class="ck-red">${hh(CK.override[k])} h</b>` : '–')}</td>
      <td data-label="To be paid"><b class="${ovd ? 'ck-red' : ''}">${hh(final(k))} h</b></td></tr>`;
  }).join('');
  const extraRow = r.extra > 0 && !ot && team.pay === 'weekly'
    ? `<p class="note warn"><b>${hh(r.extra)} extra hours</b> over the standard ${hh(r.std)} h. They are only paid (at the normal rate) if approved.
        <label class="check"><input type="checkbox" id="ckExtraOk"${CK.extraApproved ? ' checked' : ''}${CK.canApprove && CK.status !== 'approved' ? '' : ' disabled'}> Extra hours approved</label></p>` : '';
  const leaveNote = r.leaveTotal > 0 ? `<small>The 1x line includes ${hh(r.leaveTotal)} h of paid days off.</small>` : '';
  const warn = [];
  if (finalTotal > calcTotal + 0.001 && Object.keys(CK.override).length) warn.push(`<p class="note note--error" role="alert"><b>Warning:</b> the hours in the override boxes add up to ${hh(finalTotal)} h, which is more than the ${hh(calcTotal)} h worked out from the clock card.</p>`);
  r.warnings.forEach(w => warn.push(`<p class="note warn">${esc(w)}</p>`));
  const log = (CK.log || []).map(l => `<li class="ck-red">${esc(dateGB((l.at || '').slice(0, 10)))} ${esc((l.at || '').slice(11, 16))} · ${esc(l.by)} changed ${esc(l.field)} from ${esc(l.from)} h to ${esc(l.to)}${typeof l.to === 'number' ? ' h' : ''} (calculated ${esc(l.calc)} h)</li>`).join('');
  $('ckTotals').innerHTML = `<div class="table-wrap"><table class="stack"><thead><tr><th scope="col">Pay rate</th><th scope="col">Calculated</th><th scope="col">Override</th><th scope="col">To be paid</th></tr></thead><tbody>${body}
    <tr><td data-label="Pay rate"><b>Total</b></td><td data-label="Calculated"><b>${hh(calcTotal)} h</b></td><td data-label="Override"></td><td data-label="To be paid"><b>${hh(finalTotal)} h</b></td></tr></tbody></table></div>
    ${leaveNote}${extraRow}${warn.join('')}${log ? `<h3>Changes made by hand</h3><ul class="ck-log">${log}</ul>` : ''}`;
  if (keepFocus && focused) { const el = $('ckTotals').querySelector(`[data-ov="${focused}"]`); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) { /* number inputs */ } } }
  // buttons
  const b = [];
  if (CK.canEnter && CK.status !== 'approved') b.push('<button type="button" class="ghost" data-action="ck-save">Save draft</button>', '<button type="button" data-action="ck-send">Save and send for approval</button>');
  if (CK.canApprove && CK.status !== 'approved') b.push('<button type="button" data-action="ck-approve">Approve</button>');
  if (CK.canApprove && CK.status === 'approved') b.push('<button type="button" class="ghost" data-action="ck-reopen">Re-open this card</button>');
  $('ckButtons').innerHTML = b.join('');
  if (!CK.canEnter && CK.status !== 'approved') say('ckNote', CK.canApprove ? 'You can approve and override hours. Someone nominated for entering clock cards types in the times.' : '');
}

async function ckSave(status, reopen) {
  if (!CK.emp) return;
  const team = teamOf(CK.emp.team);
  const days = ckEffectiveDays();
  // keep only what was typed (blank pairs removed) so saved cards stay small
  const clean = {};
  Object.keys(days).forEach(k => {
    const d = days[k];
    const p = (d.p || []).map(x => [normT(x && x[0]) || String((x && x[0]) || '').trim(), normT(x && x[1]) || String((x && x[1]) || '').trim()]).filter(x => x[0] || x[1]);
    if (p.length || d.nd || d.lv) clean[k] = { p, nd: !!d.nd, lv: d.lv || '' };
  });
  const r = computeWeek(team, CK.ws, clean, CK.extraApproved);
  if (r.warnings.length && status !== 'draft' && !confirm('There are warnings on this card:\n\n' + r.warnings.join('\n') + '\n\nContinue anyway?')) return;
  const bad = [];
  Object.keys(clean).forEach(k => clean[k].p.forEach(x => { if ((x[0] && parseT(x[0]) === null) || (x[1] && parseT(x[1]) === null)) bad.push(`${dayName(k)}: "${x[0]}" / "${x[1]}"`); }));
  if (bad.length) return say('ckNote', 'These times are not valid, please fix them: ' + bad.join('; '), 'error');
  const ot = team.overtime !== false;
  const keys = ot ? ['x1', 'x15', 'x2'] : ['x1'];
  const calcVals = { x1: r.x1, x15: r.x15, x2: r.x2 };
  const calcTotal = keys.reduce((t, k) => t + calcVals[k], 0);
  const finalTotal = keys.reduce((t, k) => t + (CK.override[k] !== undefined ? CK.override[k] : calcVals[k]), 0);
  if (status === 'approved' && finalTotal > calcTotal + 0.001 && !confirm(`The override boxes add up to ${hh(finalTotal)} h, more than the ${hh(calcTotal)} h worked out from the card. Approve anyway?`)) return;
  const names = { x1: 'standard hours (1x)', x15: 'overtime (1.5x)', x2: 'double time (2x)' };
  const log = [...(CK.log || [])];
  if (CK.canApprove) keys.forEach(k => {
    const before = CK.storedOv[k], now = CK.override[k];
    if (before !== now && !(before === undefined && now === undefined)) log.push({ at: new Date().toISOString().slice(0, 16), by: CK.me, field: names[k], from: hh(before !== undefined ? before : calcVals[k]), to: now !== undefined ? now : 'calculated', calc: hh(calcVals[k]) });
  });
  const calc = { x1: r.x1, x15: r.x15, x2: r.x2, extra: r.extra, leave: r.leaveTotal };
  const ref = db.collection('clockCards').doc(cardId(CK.emp.id, CK.ws));
  const entering = CK.canEnter && CK.status !== 'approved';
  const payload = { updatedAt: TS(), status, calc };
  if (entering) Object.assign(payload, { days: packDays(clean), team: CK.emp.team, employeeName: CK.emp.displayName, enteredBy: CK.me });
  if (!CK.exists) Object.assign(payload, { employeeId: CK.emp.id, userId: CK.emp.userId || '', weekStart: CK.ws, days: packDays(clean), team: CK.emp.team, employeeName: CK.emp.displayName, enteredBy: CK.me });
  if (CK.canApprove) {
    payload.override = CK.override; payload.log = log; payload.extraApproved = CK.extraApproved;
    if (status === 'approved') { payload.approvedBy = CK.me; payload.approvedAt = TS(); }
    else if (reopen) { payload.approvedBy = ''; }
  }
  try {
    await ref.set(payload, { merge: true });
    CK.status = status; CK.exists = true; CK.storedOv = { ...CK.override }; CK.log = log; CK.dirty = false;
    ckDrawGrid();
    say('ckNote', status === 'approved' ? 'Approved.' : status === 'entered' ? 'Saved and sent for approval.' : reopen ? 'Re-opened.' : 'Draft saved.', 'ok');
    if (CK.canApprove) ckWaiting();
  } catch (err) { say('ckNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving the clock card'); }
}

/* ---------- monthly hours (office staff) ---------- */

async function initClockMonth() {
  const s = await guard({});
  if (!s) return;
  const staff = s.p.role === 'admin' || s.p.clockEntry === true || s.p.clockApprove === true;
  await ckTeams();
  const set = await getSettings();
  let people = [];
  if (staff) {
    try { people = (await db.collection('employees').get()).docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName && teamOf(e.team).pay === 'monthly').sort(byName); }
    catch (err) { reportError(err, 'Could not load the employees'); return; }
  } else if (s.emp) people = [s.emp];
  const mine = !staff;
  $('mPerson').innerHTML = people.map(e => `<option value="${esc(e.id)}">${esc(e.displayName)}</option>`).join('') || '<option value="">No monthly-paid staff</option>';
  $('mPersonBox').hidden = mine;
  $('mMonth').value = iso(new Date()).slice(0, 7);
  const draw = async () => {
    const e = people.find(x => x.id === $('mPerson').value);
    if (!e) { $('mBody').innerHTML = '<p class="empty">Nobody to show.</p>'; return; }
    const team = teamOf(e.team);
    if (team.pay !== 'monthly') { $('mBody').innerHTML = '<p class="note">Your hours are paid weekly, so there is no monthly total to show. Your clock cards are approved each week.</p>'; return; }
    const ym = $('mMonth').value || iso(new Date()).slice(0, 7);
    const first = ym + '-01', last = iso(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0));
    try {
      const q = mine ? db.collection('clockCards').where('userId', '==', s.user.uid) : db.collection('clockCards').where('employeeId', '==', e.id);
      const cards = (await q.get()).docs.map(d => d.data()).filter(c => c.weekStart <= last && addDays(c.weekStart, 6) >= first && (c.status === 'approved' || c.status === 'entered')).sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1));
      let worked = 0, lastEnd = '', provisional = 0;
      const rows = cards.map(c => {
        const t = teamOf(c.team || e.team);
        const r = computeWeek(t, c.weekStart, unpackDays(c.days), c.extraApproved === true);
        let w = 0;
        r.days.forEach(d => { if (d.date >= first && d.date <= last) w += d.ord + d.x2 + d.leave; });
        const ov = c.override && c.override.x1 !== undefined ? c.override.x1 - (c.calc ? c.calc.x1 : r.x1) : 0;   // a manual change counts in the month the week starts
        if (c.weekStart >= first && c.weekStart <= last) w += ov;
        worked += w;
        if (addDays(c.weekStart, 6) > lastEnd) lastEnd = addDays(c.weekStart, 6);
        if (c.status !== 'approved') provisional++;
        return `<tr><td data-label="Week">${esc(shortDate(c.weekStart))} – ${esc(shortDate(addDays(c.weekStart, 6)))}</td><td data-label="Hours in this month">${hh(w)} h${ov ? ' <small class="ck-red">(adjusted)</small>' : ''}</td><td data-label="Status">${c.status === 'approved' ? 'Approved' : 'Waiting for approval'}</td></tr>`;
      }).join('') || '<tr><td colspan="3" class="empty">No clock cards entered for this month yet.</td></tr>';
      let target = 0, toDate = 0;
      const entered = cards.map(c => c.weekStart);
      for (let d = first; d <= last; d = addDays(d, 1)) { const h = dayHours(team, dowOf(d)); target += h; if (entered.includes(mondayOf(d))) toDate += h; }   // only weeks that have a card count towards "owed" 
      // "Assume standard hours": every day after the last clocked day counts as a normal working day.
      // Weeks with no clock card are still left out of "owed", so only the unclocked days in weeks that have a card change the answer.
      const assume = $('mAssume').checked;
      let assumed = 0, assumedInCards = 0, assumedFrom = '';
      if (assume) {
        let lastClocked = '';
        const done = {};   // hours already counted on a day (a booked holiday or bank holiday is paid already)
        cards.forEach(c => {
          const r = computeWeek(teamOf(c.team || e.team), c.weekStart, unpackDays(c.days), c.extraApproved === true);
          r.days.forEach(d => {
            if (d.date >= first && d.date <= last && d.pairs.length && d.date > lastClocked) lastClocked = d.date;
            done[d.date] = d.ord + d.x2 + d.leave;
          });
        });
        const from = lastClocked ? addDays(lastClocked, 1) : first;
        for (let d = from; d <= last; d = addDays(d, 1)) {
          const add = Math.max(0, dayHours(team, dowOf(d)) - (done[d] || 0));
          assumed += add;
          if (entered.includes(mondayOf(d))) assumedInCards += add;
        }
        if (from <= last) assumedFrom = from;
      }
      const have = worked + assumedInCards;
      const owed = Math.max(0, toDate - have), spare = Math.max(0, have - toDate);
      $('mBody').innerHTML = `<div class="tiles">
          <div class="tile"><div class="label">Hours worked (incl. paid days off)</div><div class="value">${hh(worked)}</div></div>
          <div class="tile"><div class="label">Target for the whole month</div><div class="value">${hh(target)}</div></div>
          <div class="tile ${owed > 0 ? 'warn' : ''}"><div class="label">Hours still owed${assume ? ' (standard hours assumed)' : ''}</div><div class="value">${hh(owed)}</div></div>
          <div class="tile"><div class="label">Hours ahead</div><div class="value">${hh(spare)}</div></div></div>
        <p class="note">${assume ? `Assuming standard hours from ${assumedFrom ? esc(shortDate(assumedFrom)) : 'the end of the month'} to the end of the month (${hh(assumed)} h of standard working time). With those days counted, your ${hh(worked)} h worked is compared with ${hh(toDate)} h for the weeks that have a clock card, and the rest of the days cancel out.` : `Hours owed compare your hours with the target for the weeks that have a clock card entered (${hh(toDate)} h). Weeks not entered yet are not counted as owed.`}${provisional ? ` ${provisional} week(s) are still waiting for approval.` : ''}</p>
        <div class="table-wrap"><table class="stack"><thead><tr><th scope="col">Week</th><th scope="col">Hours in this month</th><th scope="col">Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    } catch (err) { $('mBody').innerHTML = `<p class="note--error">Could not load the hours: ${esc(err.code || err.message)}</p>`; reportError(err, 'Monthly hours'); }
  };
  try { $('mAssume').checked = localStorage.getItem('ckAssume') === '1'; } catch (_) { /* storage unavailable */ }
  $('mAssume').onchange = () => { try { localStorage.setItem('ckAssume', $('mAssume').checked ? '1' : '0'); } catch (_) { /* ignore */ } draw(); };
  $('mPerson').onchange = draw; $('mMonth').onchange = draw;
  draw();
}

/* ---------- Admin Tools: teams and their working hours ---------- */

// The whole teams map is written back each time (a merge would keep days that were switched off)
async function tmWrite(change) {
  const ref = db.doc('settings/clockTeams');
  const snap = await ref.get();
  const teams = snap.exists && snap.data().teams ? { ...snap.data().teams } : {};
  change(teams);
  await ref.set({ teams });
  bustCache();
}

const TM_DAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];

async function initTeamsAdmin() {
  const s = await guard({ admin: true });
  if (!s) return;
  await tmDraw();
}

async function tmDraw() {
  const teams = await ckTeams(true);
  $('tmList').innerHTML = Object.keys(teams).map(name => {
    const t = teams[name];
    const rows = TM_DAYS.map(([dow, label]) => {
      const c = (t.days && t.days[dow]) || null;
      return `<tr><td data-label="Day"><b>${label}</b></td>
        <td class="chk" data-label="Works"><input type="checkbox" data-dow="${dow}" data-f="on"${c ? ' checked' : ''} aria-label="${esc(name)} works ${label}"></td>
        <td data-label="Starts"><input type="time" step="900" data-dow="${dow}" data-f="start" value="${esc(c ? c.start : '')}"></td>
        <td data-label="Finishes"><input type="time" step="900" data-dow="${dow}" data-f="end" value="${esc(c ? c.end : '')}"></td>
        <td class="chk" data-label="No dinner"><input type="checkbox" data-dow="${dow}" data-f="nd"${c && c.noDinner ? ' checked' : ''}></td>
        <td data-label="Paid hours">${c ? hh(dayHours(t, dow)) : '–'}</td></tr>`;
    }).join('');
    return `<section class="card" data-team="${esc(name)}"><div class="card-head"><h2>${esc(name)}</h2><span class="pill">${hh(weeklyStd(t))} h a week · ${t.pay === 'monthly' ? 'paid monthly' : 'paid weekly'} · ${t.overtime !== false ? 'overtime rates' : 'no overtime rate'}</span></div>
      ${t.rota ? '<p class="note">Rest days for this team come from the rota in the Holiday Tracker. The weekly hours are fixed in the box below.</p>' : ''}
      <div class="table-wrap"><table class="stack"><thead><tr><th scope="col">Day</th><th scope="col">Works</th><th scope="col">Starts</th><th scope="col">Finishes</th><th scope="col">No dinner</th><th scope="col">Paid hours</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="form-grid">
        <div><label>How they are paid</label><select data-f="pay"><option value="weekly"${t.pay !== 'monthly' ? ' selected' : ''}>Weekly</option><option value="monthly"${t.pay === 'monthly' ? ' selected' : ''}>Monthly (hours added up for the month)</option></select></div>
        <div><label>Overtime rates (1.5x and 2x)</label><select data-f="ot"><option value="1"${t.overtime !== false ? ' selected' : ''}>Yes</option><option value="0"${t.overtime === false ? ' selected' : ''}>No</option></select></div>
        <div><label>Fixed weekly hours <span class="hint">leave blank to add up the days</span></label><input type="number" min="0" step="0.25" data-f="weekly" value="${t.weekly ? esc(t.weekly) : ''}"></div>
      </div>
      <p class="note" data-note></p>
      <div class="toolbar"><button type="button" data-action="tm-save" data-team="${esc(name)}">Save ${esc(name)}</button>${t.builtin ? `<button type="button" class="ghost" data-action="tm-reset" data-team="${esc(name)}">Put back the standard hours</button>` : ''}</div>
    </section>`;
  }).join('');
}

function tmRead(name) {
  const card = document.querySelector(`section[data-team="${CSS.escape(name)}"]`);
  const days = {};
  TM_DAYS.forEach(([dow]) => {
    const on = card.querySelector(`[data-dow="${dow}"][data-f="on"]`).checked;
    if (!on) return;
    days[dow] = { start: card.querySelector(`[data-dow="${dow}"][data-f="start"]`).value, end: card.querySelector(`[data-dow="${dow}"][data-f="end"]`).value, noDinner: card.querySelector(`[data-dow="${dow}"][data-f="nd"]`).checked };
  });
  const w = parseFloat(card.querySelector('[data-f="weekly"]').value);
  return { card, days, pay: card.querySelector('[data-f="pay"]').value, overtime: card.querySelector('[data-f="ot"]').value === '1', weekly: w > 0 ? w : 0 };
}

async function tmSave(name) {
  const t = tmRead(name);
  const note = t.card.querySelector('[data-note]');
  for (const k of Object.keys(t.days)) {
    if (parseT(t.days[k].start) === null || parseT(t.days[k].end) === null || parseT(t.days[k].end) <= parseT(t.days[k].start)) { note.className = 'note note--error'; note.textContent = 'Every working day needs a start time and a later finish time.'; return; }
  }
  if (!Object.keys(t.days).length) { note.className = 'note note--error'; note.textContent = 'Tick at least one working day.'; return; }
  try {
    const val = { days: t.days, pay: t.pay, overtime: t.overtime, ...(t.weekly ? { weekly: t.weekly } : {}) };
    if (CK_BUILTIN[name] && CK_BUILTIN[name].rota) val.rota = true;
    await tmWrite(t2 => { t2[name] = val; });
    await tmDraw();
    const n2 = document.querySelector(`section[data-team="${CSS.escape(name)}"] [data-note]`);
    if (n2) { n2.className = 'note note--ok'; n2.textContent = 'Saved.'; }
  } catch (err) { note.className = 'note note--error'; note.textContent = 'Could not save: ' + (err.code || err.message); reportError(err, 'Saving team hours'); }
}

async function tmReset(name) {
  if (!confirm(`Put ${name} back to its standard hours?`)) return;
  try {
    await tmWrite(t2 => { delete t2[name]; });
    await tmDraw();
  } catch (err) { await tmDraw(); }
}

async function tmAdd() {
  const name = $('tmName').value.trim();
  if (!name || name.length > 40) return say('tmNote', 'Give the new team a name (up to 40 letters).', 'error');
  const teams = await ckTeams();
  if (Object.keys(teams).some(n => n.toLowerCase() === name.toLowerCase())) return say('tmNote', 'There is already a team with that name.', 'error');
  try {
    const days = { 1: wk('09:00', '17:00'), 2: wk('09:00', '17:00'), 3: wk('09:00', '17:00'), 4: wk('09:00', '17:00'), 5: wk('09:00', '17:00') };
    await tmWrite(t2 => { t2[name] = { days, pay: 'weekly', overtime: true }; });
    const cs = await db.doc('settings/company').get();
    const cur = cs.exists && Array.isArray(cs.data().teams) ? cs.data().teams : [];
    await db.doc('settings/company').set({ teams: [...new Set([...cur, name])] }, { merge: true });
    bustCache();
    $('tmName').value = '';
    say('tmNote', `${name} added. Set its days and hours below, then choose it on the Employees page in the Holiday Tracker.`, 'ok');
    await tmDraw();
  } catch (err) { say('tmNote', 'Could not add the team: ' + (err.code || err.message), 'error'); reportError(err, 'Adding a team'); }
}

/* ---------- scan a clock card with the phone camera (version 34) ---------- */

const OCR_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js';
let _ocrWorker = null;

function loadScript(src) {
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(s); });
}

// The reading engine is downloaded the first time it is needed (about 10 MB, then kept by the browser)
async function ckOcrWorker() {
  if (_ocrWorker) return _ocrWorker;
  if (!window.Tesseract) await loadScript(OCR_CDN);
  _ocrWorker = await window.Tesseract.createWorker('eng', 1);
  await _ocrWorker.setParameters({ tessedit_char_whitelist: '0123456789:.', tessedit_pageseg_mode: '7' });
  return _ocrWorker;
}

// photo file -> greyscale pixels, 1200 px wide, upright
async function ckPhotoPixels(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await createImageBitmap(file); }
  const W = CardScan.WIDTH, H = Math.round(bmp.height * W / bmp.width);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, W, H);
  const rgba = cx.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) gray[i] = (rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114) | 0;
  return { gray, width: W, height: H };
}

async function ckOcrCell(img, attempt) {
  const w = await ckOcrWorker();
  // re-reads use a different size and reading mode so they are a genuine second opinion
  const k = [2, 3, 1.5, 4][attempt || 0] || 2;
  await w.setParameters({ tessedit_pageseg_mode: attempt === 2 ? '8' : '7' });
  const cv = document.createElement('canvas');
  cv.width = img.width * k; cv.height = img.height * k;
  const small = document.createElement('canvas'); small.width = img.width; small.height = img.height;
  const sc = small.getContext('2d'), id = sc.createImageData(img.width, img.height);
  for (let i = 0; i < img.data.length; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = img.data[i]; id.data[i * 4 + 3] = 255; }
  sc.putImageData(id, 0, 0);
  cv.getContext('2d').drawImage(small, 0, 0, cv.width, cv.height);
  const r = await w.recognize(cv);
  return { text: r.data.text, confidence: r.data.confidence };
}

// Usual clock-in for each day Monday..Sunday from the person's team (null on days they do not normally work)
function ckExpectedIns() {
  const team = teamOf(CK.emp.team);
  return weekDates(CK.ws).map(date => { const c = team.days && team.days[dowOf(date)]; const m = c ? parseT(c.start) : null; return m === null || m === undefined ? null : m; });
}

async function ckScanPhoto() {
  const input = $('ckPhoto'), file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!CK.emp) return say('ckScanNote', 'Choose the employee and the week first, then scan their card.', 'error');
  if (!CK.canEnter || CK.status === 'approved') return say('ckScanNote', 'This card is locked, so the times cannot be changed.', 'error');
  const had = Object.values(CK.days).some(d => (d.p || []).some(x => x && (x[0] || x[1])));
  if (had && !confirm('This week already has times typed in. Replace the days found on the photo?')) return;
  $('ckScanPic').src = URL.createObjectURL(file);
  $('ckScanBox').hidden = false;
  say('ckScanNote', 'Reading the photo… the first scan downloads the reading engine, so it can take a minute.', '');
  try {
    const px = await ckPhotoPixels(file);
    const res = await CardScan.scanCard(px, ckOcrCell, (n, t) => say('ckScanNote', `Reading the times… ${n} of ${t}`, ''), { expect: ckExpectedIns(), toleranceHours: 2 });
    if (!res.ok) return say('ckScanNote', res.reason, 'error');
    const dates = weekDates(CK.ws);
    let filled = 0, doubtful = 0;
    res.rows.forEach((row, i) => {
      if (!row.times.length) return;
      const date = dates[i], d = CK.days[date] || (CK.days[date] = { p: [], nd: false });
      d.p = [];
      row.times.slice(0, 6).forEach((t, n) => {
        const pi = Math.floor(n / 2), k = n % 2;
        if (!d.p[pi]) d.p[pi] = ['', ''];
        d.p[pi][k] = t; filled++;
        if ((row.conf[n] || 0) < 70) { CK.low[date + '|' + pi + '|' + k] = true; doubtful++; }
      });
      if (row.times.length > 2) { CK.extraCols = true; $('ckExtra').checked = true; }
      if (CK.auto[date] && CK.auto[date].lv === 'x' && d.lv === undefined) d.lv = '';
    });
    CK.dirty = true;
    ckDrawGrid();
    say('ckScanNote', filled
      ? `Found ${filled} time${filled === 1 ? '' : 's'}. ${doubtful ? doubtful + ' highlighted in yellow-brown with a gold border are doubtful. ' : ''}Check every time against the photo below before saving, and fill in any that were missed.`
      : 'No times could be read from that photo. Try again with the whole card flat, in good light, or type the times in.', filled ? 'ok' : 'error');
  } catch (err) { say('ckScanNote', 'Could not read the photo: ' + (err.message || err), 'error'); reportError(err, 'Scanning the clock card'); }
}

/* ---------- tax year start (Admin Tools page) ---------- */

function txYears() { const y = new Date().getFullYear(); return [y - 1, y, y + 1]; }

async function initTaxCard() {
  const sel = $('txYear'); if (!sel) return;
  await ckLoadWeek1();
  const now = ckTax(mondayOf(iso(new Date()))).taxYear;
  sel.innerHTML = [now - 1, now, now + 1].map(y => `<option value="${y}"${y === now ? ' selected' : ''}>${y}/${String(y + 1).slice(2)}</option>`).join('');
  sel.onchange = txShow;
  txShow();
  $('scOn').checked = !!CK.scanOn;
}
function txShow() {
  const y = Number($('txYear').value), set = CK.week1[y] || '';
  $('txDate').value = set;
  $('txHint').textContent = `Leave blank to use the week containing 1 April (week 1 starts ${dateGB(mondayOf(`${y}-04-01`))}). Week 1 is currently ${dateGB(ckWeek1Of(y))}.`;
}
async function txSave() {
  const y = Number($('txYear').value), v = $('txDate').value;
  if (v && parseDate(v).getDay() !== 1 && !confirm('That date is not a Monday. Weeks run Monday to Sunday, so use the Monday that starts week 1?')) return;
  try {
    const week1 = { ...CK.week1 };
    if (v) week1[y] = v; else delete week1[y];
    await db.doc('settings/timesheet').set({ week1, updatedAt: TS() }, { merge: true });
    CK.week1 = week1; txShow();
    say('txNote', 'Saved. Tax week numbers on the clock cards and timesheets now use this start date.', 'ok');
  } catch (err) { say('txNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving the tax year start'); }
}
async function scSave() {
  const on = $('scOn').checked;
  try {
    await db.doc('settings/timesheet').set({ scanEnabled: on, updatedAt: TS() }, { merge: true });
    CK.scanOn = on;
    say('scNote', on ? 'Scanning is now available to everyone who can use clock cards.' : 'Scanning is now admin-only.', 'ok');
  } catch (err) { $('scOn').checked = !on; say('scNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving the scan setting'); }
}
{ const prev = INIT['ad-tools']; INIT['ad-tools'] = async () => { await prev(); await initTaxCard(); }; }

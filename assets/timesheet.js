/* ==========================================================================
   Timesheet Log – loads after app.js and reuses its helpers
   (db, auth, guard, say, esc, iso, fmt, normEmp, byName, ACTIONS, INIT …)
   ========================================================================== */

Object.assign(EXPECTED_PAGE, {
  'home.html': 'home',
  'timesheet.html': 'ts-entry',
  'timesheet-admin.html': 'ts-admin',
  'timesheet-people.html': 'ts-people'
});

Object.assign(INIT, { home: initHome, 'ts-entry': initTsEntry, 'ts-admin': initTsAdmin, 'ts-people': initTsPeople });

Object.assign(ACTIONS, {
  'ts-prev': () => tsShiftWeek(-1),
  'ts-next': () => tsShiftWeek(1),
  'ts-now': () => tsGoWeek(mondayOf(iso(new Date()))),
  'ts-add': el => tsAddJob(el.dataset.day),
  'ts-del': el => tsDelJob(el.dataset.day, Number(el.dataset.j)),
  'ts-submit': tsSubmit,
  'ts-open': el => tsOpenReview(el.dataset.uid),
  'ts-back': tsBackToList,
  'ts-approve-all': tsApproveAll,
  'ts-unlock': tsUnlock,
  'ts-take-over': tsTakeOver,
  'ts-save-changes': tsSaveChanges,
  'ts-editor-add': tsAddEditor,
  'ts-editor-remove': el => tsRemoveEditor(el.dataset.id),
  'ts-adm-add': el => tsAdminAddJob(el.dataset.day),
  'ts-adm-del': el => tsAdminDelJob(el.dataset.day, Number(el.dataset.j)),
  'ts-show-original': tsToggleOriginal,
  'ts-save-options': tsSaveOptions,
  'ts-all-on': () => tsSetAll(true),
  'ts-all-off': () => tsSetAll(false)
});

/* ---------- dates and tax-year weeks ---------- */

// Week 1 of a tax year is the Monday-to-Sunday week that contains 1 April
// (an admin can override the start date for any tax year on the review page).
function week1Start(taxYear, ts) {
  const override = ts && ts.week1 && ts.week1[taxYear];
  return override || mondayOf(`${taxYear}-04-01`);
}

function weekInfo(weekStart, ts) {
  const y = Number(weekStart.slice(0, 4));
  const taxYear = weekStart >= week1Start(y, ts) ? y : y - 1;
  const weekNo = Math.round((parseDate(weekStart) - parseDate(week1Start(taxYear, ts))) / (7 * DAY_MS)) + 1;
  return { taxYear, weekNo, label: `${taxYear}/${String(taxYear + 1).slice(2)}` };
}

/* ---------- timesheet settings (drop-down options) ---------- */

const TS_DEFAULT_ASSIGNERS = ['Dan Varley', 'Darren Wilkinson', 'Dave Leigh', 'Chris Smith', 'Jack Craven'];

let _tsSettings = null;
async function getTsSettings(force) {
  if (_tsSettings && !force) return _tsSettings;
  let d = {};
  try {
    const snap = await db.doc('settings/timesheet').get();
    if (snap.exists) d = snap.data();
  } catch (err) { reportError(err, 'Could not load the timesheet settings (using the defaults)'); }
  _tsSettings = {
    assignedBy: Array.isArray(d.assignedBy) ? d.assignedBy : TS_DEFAULT_ASSIGNERS,
    vanRegs: Array.isArray(d.vanRegs) ? d.vanRegs : [],
    week1: d.week1 || {}
  };
  return _tsSettings;
}

/* ---------- the timesheet model ---------- */

const blankJob = () => ({ jobNo: '', customer: '', workshop: false, from: '', to: '', assignedBy: '', assignedOther: '', callOut: false, noDinner: false, approved: false });

function normDays(raw, ws) {
  const days = {};
  weekDates(ws).forEach(d => {
    const r = (raw && raw[d]) || {};
    days[d] = {
      vanReg: r.vanReg || '',
      comments: r.comments || '',
      jobs: Array.isArray(r.jobs) && r.jobs.length ? r.jobs.map(j => ({ ...blankJob(), ...j })) : [blankJob()]
    };
  });
  return days;
}

const jobHasData = j => !!(j.jobNo || j.customer || j.workshop || j.from || j.to || j.assignedBy || j.callOut || j.noDinner);
const dayHasData = d => !!(d.vanReg || d.comments) || d.jobs.some(jobHasData);
const sheetHasJobs = days => Object.values(days).some(d => d.jobs.some(jobHasData));
const sheetHasAnything = days => Object.values(days).some(dayHasData);

const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// Hours for one job: To minus From, in hours (15 min = 0.25, 30 = 0.5, 45 = 0.75). Past midnight counts as the next day.
function jobHours(j) {
  const a = toMin(j.from), b = toMin(j.to);
  if (a === null || b === null) return 0;
  let diff = b - a;
  if (diff < 0) diff += 1440;
  return diff / 60;
}
const fmtH = h => String(Math.round(h * 100) / 100);
const dayHours = d => sum(d.jobs, jobHours);
const sheetHours = days => sum(Object.values(days), dayHours);
const assignerName = j => (j.assignedBy === 'Other' ? j.assignedOther : j.assignedBy) || '';

const TS_STATUS = {
  none: ['Not completed', 'none'],
  partial: ['Partially complete', 'partial'],
  filled: ['Filled in', 'filled'],
  in_review: ['In review', 'in_review'],
  approved: ['Approved', 'approved']
};

function sheetState(sheet) {
  if (!sheet) return 'none';
  if (sheet.status === 'approved') return 'approved';
  if (sheet.status === 'in_review') return 'in_review';
  if (sheet.status === 'submitted') return 'filled';
  return sheetHasJobs(normDays(sheet.days, sheet.weekStart)) ? 'partial' : 'none';
}

const statusPill = key => `<span class="pill ${TS_STATUS[key][1]}">${TS_STATUS[key][0]}</span>`;

// Shared week navigation (employee entry page and admin review page)
const WK = { weekStart: mondayOf(iso(new Date())), onWeek: null };
function tsGoWeek(ws) { WK.weekStart = ws; if (WK.onWeek) WK.onWeek(); }
function tsShiftWeek(n) { tsGoWeek(addDays(WK.weekStart, 7 * n)); }

/* ==========================================================================
   Home page: choose Holiday Tracker or Timesheet Log
   ========================================================================== */

async function initHome() {
  const s = await guard();
  if (!s) return;
  const admin = s.p.role === 'admin';
  const reviewer = admin || s.p.timesheetEditor === true;
  const hoursPage = admin || s.p.hoursSplit === true ? 'hours-split.html' : s.p.hoursCheck === true ? 'hours-check.html' : '';
  const timesheetAllowed = reviewer || !!(s.emp && s.emp.timesheetRequired) || !!hoursPage;
  const clockStaff = admin || s.p.clockEntry === true || s.p.clockApprove === true;
  const clockOwn = !clockStaff && !!(s.emp && s.emp.team === 'Office Staff');
  const payrollOnly = !clockStaff && s.p.payrollExport === true;
  const plannerLevel = admin ? 'edit' : (s.p.plannerAccess || 'none');
  const plannerAllowed = plannerLevel === 'view' || plannerLevel === 'edit';
  $('hello').textContent = 'Hello, ' + ((s.emp && s.emp.displayName) || s.p.displayName || '');

  const today = new Date();
  if ($('today')) $('today').textContent = today.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const tile = (n, tag, href, title, text, enabled, disabledText, statId) => enabled
    ? `<a class="project" href="${href}"><div class="eyebrow-s">${n} · ${tag}</div><h2>${title}</h2><p>${text}</p><div class="stat" id="${statId}"></div></a>`
    : `<div class="project disabled" aria-disabled="true"><div class="eyebrow-s">${n} · ${tag}</div><h2>${title}</h2><p>${disabledText}</p></div>`;

  $('projects').innerHTML =
    tile('01', 'HOLIDAYS', admin ? 'admin.html' : 'employee.html', 'Holiday Tracker',
      admin ? 'Approve holiday requests, manage employees and allowances.' : 'Request leave, check your allowance and see who is off.', true, '', 'statHol') +
    tile('02', 'TIMESHEETS', reviewer ? 'timesheet-admin.html' : (s.emp && s.emp.timesheetRequired) || !hoursPage ? 'timesheet.html' : hoursPage, 'Timesheet Log',
      admin ? 'See who has filled in their timesheet, approve jobs and manage the drop-down lists.' : reviewer ? 'See who has filled in their timesheet, edit and approve jobs.' : (s.emp && s.emp.timesheetRequired) || !hoursPage ? 'Fill in your jobs and hours for the week.' : 'Check the hours people have entered and split them for FileMaker.',
      timesheetAllowed, 'You are not expected to fill in a timesheet.', 'statTs') +
    tile('03', 'PLANNER', 'planner.html', 'Weekly Planner',
      admin || plannerLevel === 'edit' ? 'Plan which jobs each person is on, week by week.' : 'See which jobs each person is on, week by week.',
      plannerAllowed, 'You do not have access to the planner.', 'statPl') +
    tile('04', 'TOOLS', 'tools.html', 'Tool / Workwear Requests',
      'Ask for a tool you need and see how much is left to pay off.', true, '', 'statTl') +
    (clockStaff || clockOwn || payrollOnly ? tile('05', 'CLOCK CARDS', clockStaff ? 'clock-cards.html' : payrollOnly ? 'clock-export.html' : 'clock-month.html', 'Clock Cards',
      clockStaff ? 'Enter the times from the clock cards, check the hours and approve them for pay.' : payrollOnly ? 'Export the approved hours for Sage payroll.' : 'See how many hours you have worked this month and how many are still owed.', true, '', 'statCk') : '') +
    (admin ? tile('06', 'ADMIN', 'admin-tools.html', 'Admin Tools',
      'Password resets, permissions, team hours, shutdown dates and trial data.', true, '', 'statAd') : '');

  // The numbers on each tile load afterwards; a tile works without them if one cannot be loaded
  const stat = (id, num, label, extra) => { const el = $(id); if (el) el.innerHTML = `<b>${esc(num)}</b><span>${esc(label)}</span>${extra || ''}`; };
  const ws = mondayOf(iso(today));
  (async () => {
    try {
      if (admin) {
        const q = await db.collection('holidayRequests').where('status', '==', 'pending').get();
        stat('statHol', q.size, 'awaiting approval');
      } else if (s.emp) {
        const set = await getSettings(), rota = await getRotaSafe(set);
        const [rq, lg] = await Promise.all([
          db.collection('holidayRequests').where('userId', '==', s.user.uid).get(),
          db.collection('holidayLog').where('userId', '==', s.user.uid).get()
        ]);
        const t = summarise(s.emp, rq.docs.map(d => ({ id: d.id, ...d.data() })), lg.docs.map(d => ({ id: d.id, ...d.data() })), set, rota);
        stat('statHol', fmt(Math.max(0, t.available)), 'days available');
      }
    } catch (err) { console.warn('Holiday figure not loaded:', err.message); }
    try {
      if (timesheetAllowed && (reviewer || (s.emp && s.emp.timesheetRequired))) {
        const ts = await getTsSettings();
        if (reviewer) {
          const q = await db.collection('timesheets').where('weekStart', '==', ws).get();
          stat('statTs', q.docs.filter(d => d.data().status === 'submitted').length, 'to review this week');
        } else {
          const q = await db.collection('timesheets').where('userId', '==', s.user.uid).where('weekStart', '==', ws).get();
          const sheet = q.empty ? null : q.docs[0].data();
          stat('statTs', weekInfo(ws, ts).weekNo, 'week', ' ' + statusPill(sheetState(sheet)));
        }
      }
    } catch (err) { console.warn('Timesheet figure not loaded:', err.message); }
    try {
      if (plannerAllowed) {
        const r = await db.doc('settings/planner').get();
        const n = r.exists && Array.isArray(r.data().rows) ? r.data().rows.length : 0;
        stat('statPl', n, 'people on the planner');
      }
    } catch (err) { console.warn('Planner figure not loaded:', err.message); }
    try {
      const manager = admin || s.p.toolAdmin === true;
      if (manager) {
        const q = await db.collection('toolRequests').where('status', '==', 'submitted').get();
        stat('statTl', q.size, 'waiting to be ordered');
      } else {
        const q = await db.collection('toolRequests').where('userId', '==', s.user.uid).get();
        const owed = q.docs.map(d => d.data()).filter(r => r.status === 'ordered' && typeof toolState === 'function').reduce((n, r) => n + toolState(r).left, 0);
        stat('statTl', '£' + owed.toFixed(2), 'left to pay');
      }
    } catch (err) { console.warn('Tool figure not loaded:', err.message); }
  })();
}

/* ==========================================================================
   Shared: holidays, what an admin changed, and the change log
   ========================================================================== */

// Holidays booked in the Holiday Tracker, shown on the matching day of the timesheet
async function loadHolidays(empId, ws) {
  const out = {};
  if (!empId) return out;
  try {
    const snap = await db.collection('calendarEntries').where('employeeId', '==', empId).get();
    const end = addDays(ws, 6);
    snap.docs.map(d => d.data())
      .filter(h => (h.status === 'approved' || h.status === 'pending') && h.startDate <= end && h.endDate >= ws)
      .forEach(h => {
        weekDates(ws).forEach(d => {
          if (d < h.startDate || d > h.endDate || isWeekend(d)) return;
          if (out[d] && out[d].status === 'approved' && h.status !== 'approved') return;
          const half = h.session === 'AM' || h.session === 'PM';
          out[d] = {
            status: h.status,
            label: h.status === 'pending' ? 'Holiday – awaiting approval' : half ? `Holiday (${h.session === 'AM' ? 'morning' : 'afternoon'})` : 'Holiday'
          };
        });
      });
  } catch (err) { console.warn('Holidays not loaded for the timesheet:', err.message); }
  return out;
}

const holBadge = h => (h ? `<span class="hol${h.status === 'pending' ? ' pending' : ''}">${esc(h.label)}</span>` : '');

const JOB_FIELDS = ['workshop', 'jobNo', 'customer', 'from', 'to', 'assignedBy', 'assignedOther', 'callOut', 'noDinner'];
const FIELD_LABELS = {
  workshop: 'Workshop', jobNo: 'Job No.', customer: 'Customer', from: 'From', to: 'To', assignedBy: 'Assigned by',
  assignedOther: 'Assigned by (name)', callOut: 'Call out', noDinner: 'No dinner', vanReg: 'Van reg', comments: 'Extra comments'
};
const fieldText = v => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : (v === '' || v == null ? '(blank)' : String(v)));
const clone = x => JSON.parse(JSON.stringify(x));

// Compares what the employee originally submitted with what is there now
// savedRaw: the timesheet as the admin last saved and sent it back. Once the employee changes a box again, that box
// is their own edit and no longer counts as an administrator change.
function tsDiff(origRaw, curRaw, ws, savedRaw) {
  const out = { changed: {}, now: {}, added: {}, removed: [] };
  if (!origRaw) return out;
  const o = normDays(origRaw, ws), c = normDays(curRaw, ws);
  weekDates(ws).forEach(d => {
    ['vanReg', 'comments'].forEach(f => { if (o[d][f] !== c[d][f]) { out.changed[`${d}|day|${f}`] = o[d][f]; out.now[`${d}|day|${f}`] = c[d][f]; } });
    c[d].jobs.forEach((j, i) => {
      const oj = o[d].jobs[i];
      if (!oj) { if (jobHasData(j)) out.added[`${d}|${i}`] = true; return; }
      JOB_FIELDS.forEach(f => { if (oj[f] !== j[f]) { out.changed[`${d}|${i}|${f}`] = oj[f]; out.now[`${d}|${i}|${f}`] = j[f]; } });
    });
    o[d].jobs.forEach((oj, i) => { if (i >= c[d].jobs.length && jobHasData(oj)) out.removed.push({ date: d, job: oj }); });
  });
  if (savedRaw) {
    const sv = normDays(savedRaw, ws), cu = normDays(curRaw, ws);
    Object.keys(out.changed).forEach(k => {
      const [d, j, f] = k.split('|');
      const same = j === 'day' ? sv[d][f] === cu[d][f] : !!(sv[d].jobs[Number(j)]) && sv[d].jobs[Number(j)][f] === cu[d].jobs[Number(j)][f];
      if (!same) { delete out.changed[k]; delete out.now[k]; }
    });
    Object.keys(out.added).forEach(k => {
      const [d, j] = k.split('|');
      const sj = sv[d].jobs[Number(j)];
      if (!sj || !jobHasData(sj)) delete out.added[k];
    });
  }
  return out;
}

// { was } when this field was changed by an admin, otherwise null. j is a job index or 'day'.
let CHG_LOG = [];   // the change log of the sheet being drawn, used to say who changed a box and when
function logFor(date, j, f) {
  const hit = CHG_LOG.filter(e => e.action === 'edit' && e.date === date && e.field === f && (j === 'day' ? !e.job : e.job === j + 1)).pop();
  return hit ? { by: hit.adminName, at: hit.atISO } : {};
}
function chgOf(diff, date, j, f) {
  if (!diff) return null;
  if (j === 'day') { const k = `${date}|day|${f}`; return k in diff.changed ? { was: fieldText(diff.changed[k]), now: fieldText(diff.now[k]), ...logFor(date, 'day', f) } : null; }
  if (diff.added[`${date}|${j}`]) return { was: '(row added)', added: true };
  const k = `${date}|${j}|${f}`;
  return k in diff.changed ? { was: fieldText(diff.changed[k]), now: fieldText(diff.now[k]), ...logFor(date, j, f) } : null;
}
const rc = c => (c ? ' chg' : '');
// A red pop-up tip on every box an administrator changed (hover, or tap on a phone)
const tipText = c => (c.added ? 'A job row added by an administrator' : `Changed${c.by ? ' by ' + c.by : ' by an administrator'}${c.at ? ', ' + whenText(c.at) : ''}: was ${c.was}, now ${c.now}`);
const rt = c => (c ? ` data-tip="${esc(tipText(c))}" tabindex="0"` : '');
// Shown in red directly under any box an administrator changed
const wasTag = c => (c ? (c.added ? '<small class="was">Row added by an administrator</small>' : `<small class="was">Changed by an administrator: <s>${esc(c.was)}</s> → <b>${esc(c.now)}</b></small>`) : '');
const firstChg = (...cs) => cs.find(Boolean) || null;

const jobSummary = j => [j.workshop ? 'Workshop' : j.jobNo, j.workshop ? '' : j.customer, (j.from || j.to) ? `${j.from}–${j.to}` : ''].filter(Boolean).join(' · ') || '(empty row)';

const whenText = iso => { try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };

async function loadChangeLog(uid, ws) {
  try {
    const snap = await db.collection('timesheetLog').where('userId', '==', uid).where('weekStart', '==', ws).get();
    return snap.docs.map(d => d.data()).sort((a, b) => String(a.atISO).localeCompare(String(b.atISO)));
  } catch (err) { console.warn('Change log not loaded:', err.message); return []; }
}

function logTable(entries) {
  if (!entries.length) return '<p class="lead">No changes have been made.</p>';
  return `<div class="table-wrap"><table class="stack"><thead><tr><th scope="col">When</th><th scope="col">By</th><th scope="col">Day</th><th scope="col">Change</th></tr></thead><tbody>${entries.map(e => {
    let what;
    if (e.action === 'edit') what = `${esc(e.label)}${e.job ? ` (job ${e.job})` : ''}: <s>${esc(e.oldValue)}</s> → <b class="chg-text">${esc(e.newValue)}</b>`;
    else if (e.action === 'add_job') what = `<span class="chg-text">Job row added</span>`;
    else if (e.action === 'remove_job') what = `<span class="chg-text">Job row ${e.job} removed:</span> ${esc(e.oldValue)}`;
    else if (e.action === 'send_back') what = 'Sent back to the employee to edit';
    else if (e.action === 'take_over') what = esc(e.label);
    else if (e.action === 'unlock') what = 'Approval removed so the timesheet could be edited';
    else what = esc(e.label || e.action);
    return `<tr><td data-label="When">${esc(whenText(e.atISO))}</td><td data-label="By">${esc(e.adminName)}</td><td data-label="Day">${e.date ? esc(dayName(e.date) + ' ' + shortDate(e.date)) : ''}</td><td data-label="Change">${what}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// Read-only table of a whole week (used for "my original timesheet")
function roSheetHtml(rawDays, ws) {
  const days = normDays(rawDays, ws);
  const rows = weekDates(ws).map(d => {
    const day = days[d];
    const jobs = day.jobs.filter(jobHasData);
    if (!jobs.length && !day.vanReg && !day.comments) return '';
    return (jobs.length ? jobs : [blankJob()]).map((j, i) => `
      <tr>
        <td data-label="Day">${i === 0 ? `<b>${dayName(d)}</b> ${shortDate(d)}` : ''}</td>
        <td data-label="Job No.">${j.workshop ? 'Workshop' : esc(j.jobNo)}</td>
        <td data-label="Customer">${esc(j.customer)}</td>
        <td data-label="Time">${esc(j.from)}${j.from || j.to ? ' – ' : ''}${esc(j.to)}</td>
        <td data-label="Assigned by">${esc(assignerName(j))}</td>
        <td data-label="Call out / No dinner">${[j.callOut ? 'Call out' : '', j.noDinner ? 'No dinner' : ''].filter(Boolean).join(', ')}</td>
        <td data-label="Van / comments">${i === 0 ? esc([day.vanReg, day.comments].filter(Boolean).join(' · ')) : ''}</td>
      </tr>`).join('');
  }).join('');
  return `<div class="table-wrap"><table class="sheet ro stack"><thead><tr><th>Day</th><th>Job No.</th><th>Customer</th><th>Time</th><th>Assigned by</th><th>Call out / No dinner</th><th>Van / comments</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">Nothing was entered.</td></tr>'}</tbody></table></div>`;
}


/* ==========================================================================
   Employee: weekly timesheet with automatic saving
   ========================================================================== */

let ENT = null;

async function initTsEntry() {
  const s = await guard();
  if (!s) return;
  if (s.p.role !== 'admin' && !(s.emp && s.emp.timesheetRequired)) { location.href = 'home.html'; return; }
  if (!s.emp) { say('note', 'Your employee record is not linked yet. Ask an administrator.', 'error'); return; }

  ENT = { s, emp: s.emp, ts: await getTsSettings(), dirty: false, queue: Promise.resolve(), timer: null, hol: {}, diff: null, original: null, showOriginal: false };
  WK.onWeek = loadEntryWeek;
  $('days').addEventListener('input', onSheetInput);
  $('days').addEventListener('change', onSheetChange);
  window.addEventListener('pagehide', () => { flushSave(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  await loadEntryWeek();
}

async function loadEntryWeek() {
  await flushSave();
  const ws = WK.weekStart;
  const uid = ENT.s.user.uid;
  ENT.weekStart = ws;
  ENT.info = weekInfo(ws, ENT.ts);
  ENT.docId = `${uid}_${ws}`;
  ENT.showOriginal = false;

  let data = {};
  try {
    const snap = await db.collection('timesheets').where('userId', '==', uid).where('weekStart', '==', ws).get();
    ENT.exists = !snap.empty;
    if (!snap.empty) data = snap.docs[0].data();
  } catch (err) { reportError(err, 'Could not load your timesheet'); ENT.exists = false; }
  ENT.days = normDays(data.days, ws);
  ENT.status = data.status || 'draft';
  ENT.original = data.original || null;
  ENT.editedAfter = !!data.editedAfterSubmit;
  ENT.adminSaved = data.adminSaved || null;
  ENT.diff = tsDiff(data.original, data.days, ws, data.adminSaved);
  const [plan, hol, log] = await Promise.all([loadPlanForWeek(ws), loadHolidays(ENT.emp.id, ws), loadChangeLog(uid, ws)]);
  ENT.plan = plan; ENT.hol = hol; ENT.log = log;
  renderEntry();
  watchEntry(uid, ws);
}

// Live view of the employee's own sheet: an administrator's edits, or a review starting, show up straight away
function watchEntry(uid, ws) {
  if (ENT.unsub) { try { ENT.unsub(); } catch (_) { /* ignore */ } ENT.unsub = null; }
  try {
    ENT.unsub = db.collection('timesheets').where('userId', '==', uid).where('weekStart', '==', ws).onSnapshot(async snap => {
      if (snap.empty || ws !== ENT.weekStart || snap.metadata.hasPendingWrites || ENT.dirty) return;
      const d = snap.docs[0].data();
      const days = normDays(d.days, ws);
      if ((d.status || 'draft') === ENT.status && sameData(days, ENT.days)) return;
      ENT.days = days;
      ENT.status = d.status || 'draft';
      ENT.exists = true;
      ENT.original = d.original || null;
      ENT.editedAfter = !!d.editedAfterSubmit;
      ENT.adminSaved = d.adminSaved || null;
      ENT.diff = tsDiff(d.original, d.days, ws, d.adminSaved);
      try { ENT.log = await loadChangeLog(uid, ws); } catch (_) { /* keep the old log */ }
      renderEntry();
      if (ENT.locked) say('note', 'An administrator has opened this timesheet for review, so it is now locked.', 'ok');
    }, err => console.warn('Live timesheet updates stopped:', err.message));
  } catch (err) { console.warn('Live timesheet updates unavailable:', err.message); }
}

// Compare two sheets ignoring the order of keys (Firestore sorts them)
function sameData(a, b) {
  const norm = v => (Array.isArray(v) ? v.map(norm) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, norm(v[k])])) : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

// Optional link to the Weekly Planner: what the planner says this person is doing each day.
// Never required and never filled in automatically; the employee chooses it from a drop-down.
async function loadPlanForWeek(ws) {
  try {
    const snap = await db.collection('plannerRows')
      .where('userId', '==', ENT.s.user.uid).where('weekStart', '==', ws).get();
    return snap.empty ? {} : (snap.docs[0].data().days || {});
  } catch (err) { return {}; }   // no planner, or no permission: simply no suggestions
}

function planPickControl(date, dis) {
  const c = ENT.plan && ENT.plan[date];
  if (dis || !c || !(c.job || c.site)) return '';
  if (/^(off shift|college|holiday)/i.test(String(c.site || '').trim())) return '';
  const label = [c.site, c.job].filter(Boolean).join(' · ');
  return `<div class="jf"><span class="jl">Planner</span><select class="cell plan-pick" data-plan-pick="1" aria-label="Fill job number and customer from the planner">
      <option value="">From planner…</option>
      <option value="1">${esc(label)}</option>
    </select></div>`;
}

function vanRegControl(day, locked, c) {
  const regs = ENT.ts.vanRegs;
  const dis = locked ? ' disabled' : '';
  if (!regs.length) return `<input class="cell" data-f="vanReg" value="${esc(day.vanReg)}" placeholder="Van reg" aria-label="Van reg"${dis}>`;
  const options = regs.includes(day.vanReg) || !day.vanReg ? regs : [...regs, day.vanReg];
  return `<select class="cell" data-f="vanReg" aria-label="Van reg"${dis}><option value="">Select…</option>${options.map(r => `<option${r === day.vanReg ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`;
}

// Hour and minute drop-downs: easy to use on a phone, minutes in steps of 15
function timeBox(label, field, value, dis, c) {
  const [h, m] = value ? value.split(':') : ['', ''];
  const hours = ['', ...Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))];
  const mins = ['', '00', '15', '30', '45'];
  if (m && !mins.includes(m)) mins.push(m);
  const opt = (v, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${v === '' ? '--' : v}</option>`;
  return `<div class="jf jf-t${rc(c)}"${rt(c)}><span class="jl">${label}</span><span class="t">
      <select class="cell th" data-f="${field}" data-part="h" aria-label="${label} hour"${dis}>${hours.map(v => opt(v, h)).join('')}</select>
      <span>:</span>
      <select class="cell tm" data-f="${field}" data-part="m" aria-label="${label} minutes"${dis}>${mins.map(v => opt(v, m)).join('')}</select>
    </span>${wasTag(c)}</div>`;
}

function assignedControl(job, dis) {
  const names = ENT.ts.assignedBy;
  const known = names.includes(job.assignedBy) || job.assignedBy === 'Other' || !job.assignedBy;
  const options = known ? names : [...names, job.assignedBy];
  return `<select class="cell" data-f="assignedBy" aria-label="Assigned by"${dis}>
      <option value="">Select…</option>
      ${options.map(n => `<option${n === job.assignedBy ? ' selected' : ''}>${esc(n)}</option>`).join('')}
      <option value="Other"${job.assignedBy === 'Other' ? ' selected' : ''}>Other</option>
    </select>
    ${job.assignedBy === 'Other' ? `<input class="cell other" data-f="assignedOther" value="${esc(job.assignedOther)}" placeholder="Type a name" aria-label="Other name"${dis}>` : ''}`;
}

function jobCard(date, j, i, n, locked) {
  const dis = locked ? ' disabled' : '';
  const diff = ENT.diff;
  const c = f => chgOf(diff, date, i, f);
  const last = i === n - 1;
  const ws = !!j.workshop;
  const controls = locked ? '' : `<div class="rowtools">${last ? `<button type="button" class="small ghost plus" data-action="ts-add" data-day="${date}" aria-label="Add another job on ${dayName(date)}">+ Add job</button>` : ''}${i > 0 ? `<button type="button" class="small ghost del" data-action="ts-del" data-day="${date}" data-j="${i}" aria-label="Remove this job">Remove</button>` : ''}</div>`;
  const ca = firstChg(c('assignedBy'), c('assignedOther'));
  return `
    <div class="jobc${diff && diff.added[`${date}|${i}`] ? ' chg-row' : ''}" data-day="${date}" data-j="${i}">
      <div class="jf jf-ws${rc(c('workshop'))}"${rt(c('workshop'))}>
        <label class="check"><input type="checkbox" data-f="workshop"${ws ? ' checked' : ''}${dis}> Workshop <span class="hint-inline">(no job number)</span></label>${wasTag(c('workshop'))}
      </div>
      <div class="jf${rc(c('jobNo'))}"${rt(c('jobNo'))}><span class="jl">Job No.</span>
        ${ws ? '<input class="cell" value="Workshop" disabled aria-label="Job number (not needed for the workshop)">'
             : `<input class="cell" data-f="jobNo" value="${esc(j.jobNo)}" placeholder="Job no." aria-label="Job number"${dis}>`}${wasTag(c('jobNo'))}</div>
      <div class="jf${rc(c('customer'))}"${rt(c('customer'))}><span class="jl">Customer</span>
        ${ws ? '<input class="cell" value="–" disabled aria-label="Customer (not needed for the workshop)">'
             : `<input class="cell" data-f="customer" value="${esc(j.customer)}" placeholder="Customer" aria-label="Customer"${dis}>`}${wasTag(c('customer'))}</div>
      ${timeBox('From', 'from', j.from, dis, c('from'))}
      ${timeBox('To', 'to', j.to, dis, c('to'))}
      <div class="jf${rc(ca)}"${rt(ca)}><span class="jl">Assigned by</span>${assignedControl(j, dis)}${wasTag(ca)}</div>
      <div class="jf jf-checks">
        <label class="check${rc(c('callOut'))}"${rt(c('callOut'))}><input type="checkbox" data-f="callOut"${j.callOut ? ' checked' : ''}${dis}> Call out</label>
        <label class="check${rc(c('noDinner'))}"${rt(c('noDinner'))}><input type="checkbox" data-f="noDinner"${j.noDinner ? ' checked' : ''}${dis}> No dinner</label>
        ${wasTag(firstChg(c('callOut'), c('noDinner')))}
      </div>
      ${planPickControl(date, dis)}
      ${controls}
    </div>`;
}

function daySection(date, day, locked) {
  const diff = ENT.diff;
  const removed = diff ? diff.removed.filter(r => r.date === date) : [];
  const cv = chgOf(diff, date, 'day', 'vanReg'), cc = chgOf(diff, date, 'day', 'comments');
  const dis = locked ? ' disabled' : '';
  return `
    <section class="dayc${isWeekend(date) ? ' weekend' : ''}${ENT.hol[date] ? ' on-holiday' : ''}" data-day="${date}">
      <header class="dayh"><b>${dayName(date)}</b> <span>${shortDate(date)}</span> ${holBadge(ENT.hol[date])}<small class="muted dayhours" data-dayhours="${date}"></small></header>
      ${day.jobs.map((j, i) => jobCard(date, j, i, day.jobs.length, locked)).join('')}
      ${removed.map(r => `<p class="removed chg">Removed by an administrator: ${esc(jobSummary(r.job))}</p>`).join('')}
      <div class="dayf">
        <div class="jf${rc(cv)}"${rt(cv)}><span class="jl">Van reg</span>${vanRegControl(day, locked)}${wasTag(cv)}</div>
        <div class="jf jf-wide${rc(cc)}"${rt(cc)}><span class="jl">Extra comments</span><textarea class="cell" rows="2" data-f="comments" aria-label="Extra comments"${dis}>${esc(day.comments)}</textarea>${wasTag(cc)}</div>
      </div>
    </section>`;
}

const ENTRY_NOTES = {
  draft: 'Draft – your entries are saved automatically as you type. Press Save & submit when the week is done.',
  submitted: 'Submitted – waiting for approval. Any change you make is sent to the administrator straight away, until they open it for review.',
  in_review: 'This timesheet is being reviewed, so it is locked. Ask an administrator if something needs changing.',
  approved: 'This timesheet has been approved and is locked.'
};

function renderEntry() {
  const ws = ENT.weekStart, info = ENT.info;
  const locked = ENT.status === 'in_review' || ENT.status === 'approved';
  ENT.locked = locked;
  const today = mondayOf(iso(new Date()));

  $('weekTitle').textContent = `Week ${info.weekNo} · ${dateGB(ws)} – ${dateGB(addDays(ws, 6))}`;
  $('weekSub').textContent = `Tax year ${info.label}${ws === today ? ' · this week' : ''}`;
  $('weekNext').disabled = ws >= today;

  CHG_LOG = ENT.log || [];
  $('days').innerHTML = weekDates(ws).map(d => daySection(d, ENT.days[d], locked)).join('');
  const key = ENT.status === 'submitted' ? 'filled' : ENT.status === 'in_review' ? 'in_review' : ENT.status === 'approved' ? 'approved' : (sheetHasJobs(ENT.days) ? 'partial' : 'none');
  $('sheetStatus').innerHTML = statusPill(key);
  const nChg = ENT.diff ? Object.keys(ENT.diff.changed).length + Object.keys(ENT.diff.added).length + ENT.diff.removed.length : 0;
  $('sheetNote').textContent = (ENTRY_NOTES[ENT.status] || ENTRY_NOTES.draft)
    + (nChg ? ` An administrator has changed ${nChg === 1 ? '1 thing' : nChg + ' things'} on this timesheet. Each change is shown in red under the box it affects.` : '');
  $('submitBtn').hidden = locked;
  say('note', '');
  renderChangesCard();
  refreshTotals();
}

// "Changes made by an administrator" and the original timesheet as submitted
function renderChangesCard() {
  const card = $('changesCard');
  const has = !!ENT.original || ENT.log.length > 0;
  card.hidden = !has;
  if (!has) return;
  $('changeLog').innerHTML = logTable(ENT.log);
  $('originalBtn').hidden = !ENT.original;
  $('originalBtn').textContent = ENT.showOriginal ? 'Hide my original timesheet' : 'Show my original timesheet';
  $('originalBox').hidden = !ENT.showOriginal || !ENT.original;
  if (ENT.showOriginal && ENT.original) $('originalBox').innerHTML = '<h3>As you submitted it</h3>' + roSheetHtml(ENT.original, ENT.weekStart);
}

function tsToggleOriginal() { ENT.showOriginal = !ENT.showOriginal; renderChangesCard(); }

function refreshTotals() {
  weekDates(ENT.weekStart).forEach(d => {
    const el = document.querySelector(`[data-dayhours="${d}"]`);
    if (el) { const h = dayHours(ENT.days[d]); el.textContent = h ? fmtH(h) + ' h' : ''; }
  });
  $('weekTotal').textContent = fmtH(sheetHours(ENT.days)) + ' h';
}

/* ---- editing: every change is written to the model, then saved ---- */

function fieldTarget(el) {
  if (ENT.locked) return null;
  const sec = el.closest('[data-day]');
  if (!sec) return null;
  const day = ENT.days[sec.dataset.day];
  const f = el.dataset.f;
  if (f === 'vanReg' || f === 'comments') return { obj: day, f };
  const jc = el.closest('.jobc');
  if (!jc) return null;
  return { obj: day.jobs[Number(jc.dataset.j)], f };
}

// A change after submitting stays Submitted and is pushed to the administrator straight away (flagged as changed)
function touchSheet() {
  if (ENT.status === 'submitted') ENT.editedAfter = true;
}

function onSheetInput(ev) {
  const el = ev.target.closest('[data-f]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  const t = fieldTarget(el);
  if (!t) return;
  t.obj[t.f] = el.value;
  touchSheet();
  scheduleSave(false);
}

function onSheetChange(ev) {
  const pick = ev.target.closest('[data-plan-pick]');
  if (pick) {
    const jc = pick.closest('.jobc');
    const c = ENT.plan && ENT.plan[jc.dataset.day];
    if (pick.value && c && !ENT.locked) {
      const job = ENT.days[jc.dataset.day].jobs[Number(jc.dataset.j)];
      job.workshop = false;
      job.jobNo = c.job || job.jobNo;
      job.customer = c.site || job.customer;
      touchSheet();
      scheduleSave(false);
      renderEntry();
    }
    return;
  }
  const el = ev.target.closest('[data-f]');
  if (!el) return;
  const t = fieldTarget(el);
  if (!t) return;

  if (el.dataset.part) {
    const box = el.closest('.t');
    const hEl = box.querySelector('.th'), mEl = box.querySelector('.tm');
    if (hEl.value === '') { t.obj[t.f] = ''; mEl.value = ''; }
    else {
      if (mEl.value === '') mEl.value = '00';
      t.obj[t.f] = `${hEl.value}:${mEl.value}`;
    }
    const jc = el.closest('.jobc');
    const date = jc.dataset.day, idx = Number(jc.dataset.j);
    if (t.f === 'to' && endsBeforeStart(t.obj)) {
      // To is earlier than From: the job runs past midnight, so the rest moves to the next day
      touchSheet();
      tsSplitOverMidnight(date, idx);
      return;
    }
    if (t.f === 'from' && endsBeforeStart(t.obj)) {
      t.obj.to = '';
      renderEntry();
      say('note', 'The To time was cleared because it was before the new From time.', 'error');
      touchSheet();
      scheduleSave(true);
      return;
    }
  } else if (el.type === 'checkbox') {
    t.obj[t.f] = el.checked;
    if (t.f === 'workshop') renderEntry();   // hides or shows the job number and customer boxes
  } else {
    t.obj[t.f] = el.value;
    if (t.f === 'assignedBy') { renderEntry(); }   // shows or hides the "Other" name box
  }
  touchSheet();
  refreshTotals();
  scheduleSave(true);
}

// To before From (00:00 counts as the end of the day, so it is allowed)
const endsBeforeStart = j => !!(j.from && j.to && j.to !== '00:00' && toMin(j.to) < toMin(j.from));

// A job that finishes after midnight: this day runs to 00:00 and the time after midnight becomes
// a copy of the job on the next day (which may be in next week's timesheet).
async function tsSplitOverMidnight(date, idx) {
  const day = ENT.days[date];
  const job = day.jobs[idx];
  const end = job.to;
  const next = addDays(date, 1);
  const copyOf = () => ({ ...blankJob(), jobNo: job.jobNo, customer: job.customer, workshop: job.workshop,
    from: '00:00', to: end, assignedBy: job.assignedBy, assignedOther: job.assignedOther, callOut: job.callOut, noDinner: job.noDinner });
  const place = nd => {
    // update the earlier copy if this job was split before, otherwise use an empty row, otherwise add one
    const same = nd.jobs.find(j => j.from === '00:00' && j.jobNo === job.jobNo && j.customer === job.customer && !!j.workshop === !!job.workshop);
    if (same) { same.to = end; return; }
    const blank = nd.jobs.findIndex(j => !jobHasData(j));
    if (blank >= 0) nd.jobs[blank] = copyOf(); else nd.jobs.push(copyOf());
    if (!nd.vanReg && day.vanReg) nd.vanReg = day.vanReg;
  };
  const nextWs = mondayOf(next);
  job.to = '00:00';

  if (nextWs === ENT.weekStart) {
    place(ENT.days[next]);
    renderEntry();
    scheduleSave(true);
    say('note', `That job runs past midnight, so ${end} onwards has been added on ${dayName(next)} ${shortDate(next)} with the same details.`, 'ok');
    return;
  }

  // Sunday night into next week: write it into next week's timesheet
  try {
    const uid = ENT.s.user.uid;
    const snap = await db.collection('timesheets').where('userId', '==', uid).where('weekStart', '==', nextWs).get();
    const existing = snap.empty ? null : snap.docs[0].data();
    if (existing && (existing.status === 'in_review' || existing.status === 'approved')) {
      job.to = end;
      renderEntry();
      say('note', `Next week's timesheet is already locked, so the time after midnight could not be added there. Ask an administrator.`, 'error');
      return;
    }
    const days = normDays(existing && existing.days, nextWs);
    place(days[next]);
    const info = weekInfo(nextWs, ENT.ts);
    const payload = {
      userId: uid, employeeId: ENT.emp.id, employeeName: ENT.emp.displayName, weekStart: nextWs, weekNo: info.weekNo, taxYear: info.label,
      days, status: existing ? existing.status : 'draft', updatedAt: TS()
    };
    if (existing && existing.status === 'submitted') { payload.editedAfterSubmit = true; payload.employeeEditedAt = TS(); }
    if (!existing) payload.createdAt = TS();
    await db.collection('timesheets').doc(`${uid}_${nextWs}`).set(payload, { merge: true });
    renderEntry();
    scheduleSave(true);
    say('note', `That job runs past midnight, so ${end} onwards has been added to next week's timesheet on ${dayName(next)} ${shortDate(next)}.`, 'ok');
  } catch (err) {
    job.to = end;
    renderEntry();
    say('note', 'Could not add the time after midnight to next week: ' + (err.code || err.message), 'error');
  }
}

function tsAddJob(date) {
  if (ENT.locked) return;
  ENT.days[date].jobs.push(blankJob());
  touchSheet();
  renderEntry();
  scheduleSave(true);
  const rows = document.querySelectorAll(`.jobc[data-day="${date}"] [data-f="jobNo"]`);
  if (rows.length) rows[rows.length - 1].focus();
}

function tsDelJob(date, index) {
  if (ENT.locked) return;
  const job = ENT.days[date].jobs[index];
  if (jobHasData(job) && !confirm('Remove this job row?')) return;
  ENT.days[date].jobs.splice(index, 1);
  if (!ENT.days[date].jobs.length) ENT.days[date].jobs.push(blankJob());
  touchSheet();
  renderEntry();
  scheduleSave(true);
}


/* ---- saving ---- */

function scheduleSave(immediate) {
  if (ENT.locked) return;
  ENT.dirty = true;
  say('saveInd', 'Saving…');
  clearTimeout(ENT.timer);
  ENT.timer = setTimeout(() => saveNow(), immediate ? 0 : 600);
}

function flushSave() {
  if (!ENT || !ENT.dirty) return Promise.resolve();
  clearTimeout(ENT.timer);
  return saveNow();
}

function saveNow(submit) {
  ENT.queue = ENT.queue.then(() => doSave(submit)).catch(() => {});
  return ENT.queue;
}

async function doSave(submit) {
  if (!ENT.dirty && !submit) return;
  ENT.dirty = false;
  if (!ENT.exists && !submit && !sheetHasAnything(ENT.days)) { say('saveInd', ''); return; }
  const payload = {
    userId: ENT.s.user.uid, employeeId: ENT.emp.id, employeeName: ENT.emp.displayName,
    weekStart: ENT.weekStart, weekNo: ENT.info.weekNo, taxYear: ENT.info.label,
    days: ENT.days, status: ENT.status, updatedAt: TS()
  };
  if (!ENT.exists) payload.createdAt = TS();
  if (submit) { payload.submittedAt = TS(); payload.editedAfterSubmit = false; ENT.editedAfter = false; }
  else if (ENT.status === 'submitted' && ENT.editedAfter) { payload.editedAfterSubmit = true; payload.employeeEditedAt = TS(); }
  try {
    await db.collection('timesheets').doc(ENT.docId).set(payload, { merge: true });
    ENT.exists = true;
    say('saveInd', 'All changes saved at ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + (ENT.status === 'submitted' ? ' and sent to the administrator.' : '.'), 'ok');
    return true;
  } catch (err) {
    ENT.dirty = true;
    say('saveInd', 'Not saved yet: ' + (err.code || err.message) + (err.code === 'permission-denied' ? ' (the timesheet may have been locked for review)' : ''), 'error');
    return false;
  }
}

function validateSheet() {
  if (!sheetHasJobs(ENT.days) && !Object.keys(ENT.hol).length) return 'Enter at least one job (or Workshop) before submitting.';
  for (const d of weekDates(ENT.weekStart)) {
    const jobs = ENT.days[d].jobs;
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      if (!jobHasData(j)) continue;
      const where = `${dayName(d)} ${shortDate(d)}, job ${i + 1}`;
      if (!j.workshop && !j.jobNo.trim()) return `${where}: enter the job number, or tick Workshop.`;
      if (!j.workshop && !j.customer.trim()) return `${where}: enter the customer.`;
      if (!j.from || !j.to) return `${where}: enter both the From and To times.`;
      if (toMin(j.from) === toMin(j.to)) return `${where}: From and To are the same time.`;
      if (endsBeforeStart(j)) return `${where}: To cannot be before From. For a job past midnight, choose the finish time and the rest moves to the next day.`;
      if (!j.assignedBy) return `${where}: choose who assigned the job.`;
      if (j.assignedBy === 'Other' && !j.assignedOther.trim()) return `${where}: type the name of who assigned the job.`;
    }
  }
  return '';
}

async function tsSubmit() {
  if (ENT.locked) return;
  const problem = validateSheet();
  if (problem) return say('note', problem, 'error');
  if (!confirm(`Submit week ${ENT.info.weekNo} for approval?`)) return;
  clearTimeout(ENT.timer);
  ENT.status = 'submitted';
  ENT.dirty = true;
  const saved = await saveNow(true);
  if (saved === false) { ENT.status = 'draft'; return say('note', 'Could not submit. Check the message next to the Save button.', 'error'); }
  renderEntry();
  say('note', 'Submitted for approval.', 'ok');
}

/* ==========================================================================
   Admin: who has filled in a timesheet, review and approve
   ========================================================================== */

let ADM = null;

async function initTsAdmin() {
  const s = await guard({ tsEditor: true });
  if (!s) return;
  const isAdm = s.p.role === 'admin';
  if (!isAdm && $('optionsCard')) $('optionsCard').hidden = true;   // the drop-down lists are admin only
  ADM = { s, ts: await getTsSettings(), people: [], sheets: {}, cur: null, unsub: null, canEdit: isAdm ? s.p.timesheetEdit !== false : true };
  WK.onWeek = renderAdminWeek;
  $('reviewRows').addEventListener('change', onReviewChange);
  await renderAdminWeek();
}

async function renderAdminWeek() {
  ADM.cur = null;
  $('reviewView').hidden = true;
  $('listView').hidden = false;
  const ws = WK.weekStart;
  const info = weekInfo(ws, ADM.ts);
  $('weekTitle').textContent = `Week ${info.weekNo} · ${dateGB(ws)} – ${dateGB(addDays(ws, 6))}`;
  $('weekSub').textContent = `Tax year ${info.label}`;
  fillOptionsForm();

  try {
    const es = await db.collection('employees').get();
    ADM.people = es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName && x.timesheetRequired).sort(byName);
  } catch (err) {
    $('sheetRows').innerHTML = `<tr><td colspan="5" class="note--error">Could not load the timesheets: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Timesheets');
    return;
  }
  watchAdminWeek(ws);
}

// Live list: whenever an employee saves, submits or changes a timesheet the list and any open review update straight away
function watchAdminWeek(ws) {
  if (ADM.unsub) { try { ADM.unsub(); } catch (_) { /* ignore */ } ADM.unsub = null; }
  ADM.watchWeek = ws;
  const onData = snap => {
    if (ws !== WK.weekStart) return;
    ADM.sheets = Object.fromEntries(snap.docs.map(d => [d.data().userId, { id: d.id, ...d.data() }]));
    if (ADM.cur) syncReview(); else paintAdminList();
  };
  try {
    ADM.unsub = db.collection('timesheets').where('weekStart', '==', ws).onSnapshot(onData, err => {
      $('sheetRows').innerHTML = `<tr><td colspan="5" class="note--error">Could not load the timesheets: ${esc(err.message)}</td></tr>`;
      reportError(err, 'Timesheets');
    });
  } catch (err) { reportError(err, 'Timesheets'); }
}

const stampText = t => {
  const d = t && typeof t.toDate === 'function' ? t.toDate() : null;
  return d ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
};

function paintAdminList() {
  const counts = { none: 0, partial: 0, filled: 0, in_review: 0, approved: 0 };
  $('sheetRows').innerHTML = ADM.people.map(p => {
    const sh = ADM.sheets[p.userId];
    const key = sheetState(sh);
    counts[key]++;
    const hours = sh ? sheetHours(normDays(sh.days, sh.weekStart)) : 0;
    const changed = sh && sh.status === 'submitted' && sh.editedAfterSubmit;
    return `
      <tr>
        <td><b>${esc(p.displayName)}</b><br><small>${esc(p.team)}</small></td>
        <td>${statusPill(key)}${changed ? ' <span class="pill changed">Changed after submitting</span>' : ''}</td>
        <td class="num">${hours ? fmtH(hours) : '–'}</td>
        <td>${sh && sh.updatedAt ? (stampText(changed ? sh.employeeEditedAt : sh.updatedAt) || 'Saved') : ''}</td>
        <td><button type="button" class="small" data-action="ts-open" data-uid="${esc(p.userId)}"${key === 'none' && !ADM.canEdit ? ' disabled' : ''}>${key === 'approved' ? 'View' : key === 'none' ? 'Fill in' : 'Open'}</button></td>
      </tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">Nobody is set to fill in timesheets yet. Use "Who fills in timesheets" to choose people.</td></tr>';

  $('summary').innerHTML = Object.keys(counts).map(k => `<span>${statusPill(k)} ${counts[k]}</span>`).join(' ');
}

// A change arrived for the timesheet that is open in the review (made by the employee or another admin)
function syncReview() {
  const c = ADM.cur;
  const doc = c && ADM.sheets[c.userId];
  if (!doc) return;
  const days = normDays(doc.days, doc.weekStart);
  if (doc.status === c.status && sameData(days, c.days)) return;
  c.days = days;
  c.status = doc.status;
  c.original = doc.original || null;
  c.adminSaved = doc.adminSaved || null;
  renderReview();
  loadChangeLog(c.userId, c.weekStart).then(l => { if (ADM.cur === c) { c.log = l; renderReview(); } }).catch(() => {});
  say('reviewMsg', 'This timesheet was just updated. The latest version is shown.', 'ok');
}

function adminJobs(days) { return Object.values(days).flatMap(d => d.jobs.filter(jobHasData)); }

async function tsOpenReview(uid) {
  const person = ADM.people.find(p => p.userId === uid);
  // Nobody has started this week yet: an admin can still open an empty sheet and fill it in
  const doc = ADM.sheets[uid] || (ADM.canEdit ? { id: `${uid}_${WK.weekStart}`, weekStart: WK.weekStart, days: null, status: 'none' } : null);
  if (!person || !doc) return;
  const days = normDays(doc.days, doc.weekStart);
  let status = doc.status;
  try {
    // Opening a submitted timesheet starts the review: employee edits are locked and old ticks are cleared
    if (status === 'submitted') {
      Object.values(days).forEach(d => d.jobs.forEach(j => { j.approved = false; }));
      status = 'in_review';
      await db.collection('timesheets').doc(doc.id).update({ days, status, editedAfterSubmit: false, reviewedBy: ADM.s.user.uid, reviewedAt: TS() });
    }
  } catch (err) { reportError(err, 'Starting the review'); return; }
  ADM.cur = { person, id: doc.id, userId: uid, weekStart: doc.weekStart, days, status, original: doc.original || null, adminSaved: doc.adminSaved || null, hol: {}, log: [] };
  $('listView').hidden = true;
  $('reviewView').hidden = false;
  renderReview();
  const [hol, log] = await Promise.all([loadHolidays(person.id, doc.weekStart), loadChangeLog(uid, doc.weekStart)]);
  ADM.cur.hol = hol; ADM.cur.log = log;
  renderReview();
}

const adminName = () => (ADM.s.emp && ADM.s.emp.displayName) || ADM.s.p.displayName || 'Administrator';

function assignedAdminControl(j, date, i) {
  const names = ADM.ts.assignedBy;
  const known = names.includes(j.assignedBy) || j.assignedBy === 'Other' || !j.assignedBy;
  const options = known ? names : [...names, j.assignedBy];
  const at = `data-day="${date}" data-j="${i}"`;
  return `<select class="cell" data-ef="assignedBy" ${at} aria-label="Assigned by"><option value="">Select…</option>${options.map(n => `<option${n === j.assignedBy ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="Other"${j.assignedBy === 'Other' ? ' selected' : ''}>Other</option></select>
    ${j.assignedBy === 'Other' ? `<input class="cell other" data-ef="assignedOther" ${at} value="${esc(j.assignedOther)}" placeholder="Name" aria-label="Other name">` : ''}`;
}

function renderReview() {
  const c = ADM.cur;
  const draft = c.status === 'draft' || c.status === 'none';   // not submitted yet
  const editable = c.status === 'in_review' && ADM.canEdit;
  CHG_LOG = c.log;
  const diff = tsDiff(c.original, c.days, c.weekStart, c.adminSaved);
  $('reviewTitle').textContent = `${c.person.displayName} – week ${weekInfo(c.weekStart, ADM.ts).weekNo}`;
  $('reviewStatus').innerHTML = statusPill(c.status === 'none' ? 'none' : draft ? 'partial' : c.status === 'approved' ? 'approved' : c.status === 'in_review' ? 'in_review' : 'filled');
  $('reviewNote').textContent = draft
    ? (ADM.canEdit
      ? 'The employee has not submitted this timesheet. You can tick jobs below to approve them as they are, or press "Edit" to change or complete it yourself first. Either way the employee is locked out of it until you send it back.'
      : 'Not submitted yet. You can tick jobs below to approve them as they are, but only an administrator with edit permission can change them.')
    : c.status === 'approved' ? 'Every job is approved. Press "Unlock to edit" if something needs correcting.'
    : c.status === 'in_review' && !ADM.canEdit ? 'You can view and approve this timesheet but not edit it. Ask an administrator with edit permission to change anything (set under "Who fills in timesheets").'
    : 'You can edit any box below. Each change is saved straight away, logged, and shown in red; the employee can still see their original. Tick each job to approve it; when every job is ticked the timesheet becomes Approved.';
  $('unlockBtn').hidden = c.status !== 'approved' || !ADM.canEdit;
  $('takeBtn').hidden = !(draft && ADM.canEdit);

  const dayRows = date => {
    const day = c.days[date];
    const n = day.jobs.length;
    const hol = holBadge(c.hol[date]);
    const cv = chgOf(diff, date, 'day', 'vanReg'), cc = chgOf(diff, date, 'day', 'comments');
    const removed = diff.removed.filter(r => r.date === date);
    const rows = day.jobs.map((j, i) => {
      const k = f => chgOf(diff, date, i, f);
      const at = `data-day="${date}" data-j="${i}"`;
      const has = jobHasData(j);
      const last = i === n - 1;
      const ca = firstChg(k('assignedBy'), k('assignedOther'));
      const dateCell = i === 0
        ? `<td class="daycell" rowspan="${n}"><b>${dayName(date)}</b><br>${shortDate(date)}<br>${hol}<small class="muted">${dayHours(day) ? fmtH(dayHours(day)) + ' h' : ''}</small></td>` : '';
      const dayCells = i === 0 ? `
        <td rowspan="${n}" class="${rc(cv).trim()}"${rt(cv)}>${editable ? (ADM.ts.vanRegs.length
          ? `<select class="cell" data-ef="vanReg" data-day="${date}" aria-label="Van reg"><option value="">Select…</option>${(ADM.ts.vanRegs.includes(day.vanReg) || !day.vanReg ? ADM.ts.vanRegs : [...ADM.ts.vanRegs, day.vanReg]).map(r => `<option${r === day.vanReg ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`
          : `<input class="cell" data-ef="vanReg" data-day="${date}" value="${esc(day.vanReg)}" aria-label="Van reg">`) : esc(day.vanReg)}${wasTag(cv)}</td>
        <td rowspan="${n}" class="${rc(cc).trim()}"${rt(cc)}>${editable ? `<textarea class="cell" rows="2" data-ef="comments" data-day="${date}" aria-label="Extra comments">${esc(day.comments)}</textarea>` : esc(day.comments)}${wasTag(cc)}</td>` : '';
      const tools = editable ? `<div class="rowtools">${last ? `<button type="button" class="small ghost" data-action="ts-adm-add" data-day="${date}" aria-label="Add a job row on ${dayName(date)}">+</button>` : ''}${(i > 0 || n > 1) ? `<button type="button" class="small ghost del" data-action="ts-adm-del" data-day="${date}" data-j="${i}" aria-label="Remove this job row">×</button>` : ''}</div>` : '';
      const cell = (f, inner, cls) => `<td class="${(cls || '') + rc(k(f))}"${rt(k(f))}>${inner}${wasTag(k(f))}</td>`;
      const timeIn = f => {
        const [h, m] = j[f] ? j[f].split(':') : ['', ''];
        const hours = ['', ...Array.from({ length: 24 }, (_, n) => String(n).padStart(2, '0'))];
        const mins = ['', '00', '15', '30', '45'];
        if (m && !mins.includes(m)) mins.push(m);
        const opt = (v, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${v === '' ? '--' : v}</option>`;
        return `<span class="t"><select class="cell th" data-ef="${f}" data-part="h" ${at} aria-label="${FIELD_LABELS[f]} hour">${hours.map(v => opt(v, h)).join('')}</select><span>:</span><select class="cell tm" data-ef="${f}" data-part="m" ${at} aria-label="${FIELD_LABELS[f]} minutes">${mins.map(v => opt(v, m)).join('')}</select></span>`;
      };
      return `
        <tr class="${i === 0 ? 'first' : ''}${diff.added[`${date}|${i}`] ? ' chg-row' : ''}">
          ${dateCell}
          <td class="${rc(firstChg(k('jobNo'), k('workshop'))).trim()}"${rt(firstChg(k('jobNo'), k('workshop')))}>${editable
            ? `<label class="check"><input type="checkbox" data-ef="workshop" ${at}${j.workshop ? ' checked' : ''}> Workshop</label>${j.workshop ? '' : `<input class="cell" data-ef="jobNo" ${at} value="${esc(j.jobNo)}" aria-label="Job number">`}`
            : (j.workshop ? 'Workshop' : esc(j.jobNo))}${wasTag(firstChg(k('workshop'), k('jobNo')))}${tools}</td>
          ${cell('customer', editable ? (j.workshop ? '–' : `<input class="cell" data-ef="customer" ${at} value="${esc(j.customer)}" aria-label="Customer">`) : esc(j.customer))}
          <td class="timecell">${editable
            ? `<div class="tbox${rc(k('from'))}"${rt(k('from'))}><span class="tlabel">From</span>${timeIn('from')}${wasTag(k('from'))}</div><div class="tbox${rc(k('to'))}"${rt(k('to'))}><span class="tlabel">To</span>${timeIn('to')}${wasTag(k('to'))}</div>`
            : `<span class="${rc(k('from')).trim()}"${rt(k('from'))}>${esc(j.from)}</span>${j.from || j.to ? ' – ' : ''}<span class="${rc(k('to')).trim()}"${rt(k('to'))}>${esc(j.to)}</span>${wasTag(k('from'))}${wasTag(k('to'))}`}</td>
          <td class="num"><b>${has ? fmtH(jobHours(j)) : ''}</b></td>
          <td class="${rc(ca).trim()}"${rt(ca)}>${editable ? assignedAdminControl(j, date, i) : esc(assignerName(j))}${wasTag(ca)}</td>
          <td class="chk${rc(k('callOut'))}"${rt(k('callOut'))}>${editable ? `<input type="checkbox" data-ef="callOut" ${at}${j.callOut ? ' checked' : ''} aria-label="Call out">` : (j.callOut ? '✓' : '')}${wasTag(k('callOut'))}</td>
          <td class="chk${rc(k('noDinner'))}"${rt(k('noDinner'))}>${editable ? `<input type="checkbox" data-ef="noDinner" ${at}${j.noDinner ? ' checked' : ''} aria-label="No dinner">` : (j.noDinner ? '✓' : '')}${wasTag(k('noDinner'))}</td>
          ${dayCells}
          <td class="chk">${has ? `<input type="checkbox" data-approve="1" ${at}${j.approved ? ' checked' : ''} aria-label="Approve this job">` : ''}</td>
        </tr>`;
    }).join('');
    const rem = removed.map(r => `<tr class="chg-row"><td colspan="11" class="chg">Removed: ${esc(jobSummary(r.job))} (${dayName(date)})</td></tr>`).join('');
    return rows + rem;
  };
  $('reviewRows').innerHTML = weekDates(c.weekStart).map(dayRows).join('');
  $('reviewTotal').textContent = fmtH(sheetHours(c.days)) + ' h';
  $('approveAll').disabled = !((c.status === 'in_review' || c.status === 'draft') && adminJobs(c.days).length);
  $('saveBtn').disabled = !editable;
  $('reviewLogBox').innerHTML = logTable(c.log);
  $('reviewLogCard').hidden = !(c.log.length || c.original);
}

async function tsAdminSave(before, entry) {
  const c = ADM.cur;
  const hadOriginal = !!c.original;
  const upd = { days: c.days, adminSaved: null, reviewedBy: ADM.s.user.uid, reviewedAt: TS(), lastEditedAt: TS() };
  c.adminSaved = null;
  if (!hadOriginal) { c.original = before; upd.original = before; }   // keep what the employee submitted
  const log = {
    sheetId: c.id, userId: c.userId, employeeId: c.person.id, employeeName: c.person.displayName, weekStart: c.weekStart,
    adminId: ADM.s.user.uid, adminName: adminName(), atISO: new Date().toISOString(), at: TS(), ...entry
  };
  try {
    const b = db.batch();
    b.update(db.collection('timesheets').doc(c.id), upd);
    b.set(db.collection('timesheetLog').doc(), log);
    await b.commit();
    c.log.push(log);
    say('reviewMsg', 'Change saved and logged.', 'ok');
    return true;
  } catch (err) {
    c.days = before;
    if (!hadOriginal) c.original = null;
    say('reviewMsg', 'Could not save the change: ' + (err.code || err.message), 'error');
    reportError(err, 'Editing a timesheet');
    return false;
  }
}

async function onReviewChange(ev) {
  const c = ADM.cur;
  if (!c) return;
  const ap = ev.target.closest('input[data-approve]');
  if (ap) {
    c.days[ap.dataset.day].jobs[Number(ap.dataset.j)].approved = ap.checked;
    await tsSaveReview();
    return;
  }
  const el = ev.target.closest('[data-ef]');
  if (!el || c.status !== 'in_review' || !ADM.canEdit) return;
  const date = el.dataset.day, f = el.dataset.ef;
  const isDay = f === 'vanReg' || f === 'comments';
  const jIdx = isDay ? null : Number(el.dataset.j);
  const target = isDay ? c.days[date] : c.days[date].jobs[jIdx];
  const oldV = target[f];
  let newV = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.part) {   // hour + minute drop-downs: 15-minute steps only
    const box = el.closest('.tbox');
    const h = box.querySelector('[data-part="h"]').value, m = box.querySelector('[data-part="m"]').value;
    newV = h === '' ? '' : `${h}:${m || '00'}`;
  }
  if (typeof newV === 'string') newV = newV.trim();
  if (newV === oldV) return;
  if (f === 'from' || f === 'to') {
    const test = { from: f === 'from' ? newV : target.from, to: f === 'to' ? newV : target.to };
    if (endsBeforeStart(test)) {
      renderReview();
      say('reviewMsg', 'To cannot be before From. For a job past midnight, finish it at 00:00 and add a second row on the next day.', 'error');
      return;
    }
  }
  const before = clone(c.days);
  target[f] = newV;
  if (!isDay) target.approved = false;   // an edited job needs approving again
  const ok = await tsAdminSave(before, {
    action: 'edit', date, job: isDay ? null : jIdx + 1, field: f, label: FIELD_LABELS[f],
    oldValue: fieldText(oldV), newValue: fieldText(newV)
  });
  renderReview();
}

async function tsAdminAddJob(date) {
  const c = ADM.cur;
  if (!c || c.status !== 'in_review' || !ADM.canEdit) return;
  const before = clone(c.days);
  c.days[date].jobs.push(blankJob());
  await tsAdminSave(before, { action: 'add_job', date, job: c.days[date].jobs.length, label: 'Job row added', oldValue: '', newValue: '' });
  renderReview();
}

async function tsAdminDelJob(date, index) {
  const c = ADM.cur;
  if (!c || c.status !== 'in_review' || !ADM.canEdit) return;
  const job = c.days[date].jobs[index];
  if (jobHasData(job) && !confirm('Remove this job row? The employee will still be able to see the original.')) return;
  const before = clone(c.days);
  c.days[date].jobs.splice(index, 1);
  if (!c.days[date].jobs.length) c.days[date].jobs.push(blankJob());
  await tsAdminSave(before, { action: 'remove_job', date, job: index + 1, label: 'Job row removed', oldValue: jobSummary(job), newValue: '' });
  renderReview();
}

function tsApproveAll() {
  if (!ADM.cur || (ADM.cur.status !== 'in_review' && ADM.cur.status !== 'draft')) return;
  adminJobs(ADM.cur.days).forEach(j => { j.approved = true; });
  tsSaveReview();
}

async function tsSaveReview() {
  const c = ADM.cur;
  const jobs = adminJobs(c.days);
  const status = jobs.length && jobs.every(j => j.approved) ? 'approved' : 'in_review';
  try {
    await db.collection('timesheets').doc(c.id).update({ days: c.days, status, reviewedBy: ADM.s.user.uid, reviewedAt: TS() });
    c.status = status;
    renderReview();
    say('reviewMsg', status === 'approved' ? 'All jobs approved. This timesheet is now Approved.' : 'Saved. Still in review.', 'ok');
  } catch (err) { say('reviewMsg', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Approving'); }
}

// The employee has not submitted: an admin takes the sheet over (employee locked out), then edits and approves it.
// What was there before is kept as the "original", so everything the admin adds shows in red and is logged.
async function tsTakeOver() {
  const c = ADM.cur;
  if (!c || !ADM.canEdit || !(c.status === 'draft' || c.status === 'none')) return;
  if (!confirm(`Take over ${c.person.displayName}'s timesheet? They will not be able to change it until you send it back. Anything they have typed but not yet saved could be lost.`)) return;
  const before = clone(c.days);
  const info = weekInfo(c.weekStart, ADM.ts);
  const wasNew = c.status === 'none';
  const log = { sheetId: c.id, userId: c.userId, employeeId: c.person.id, employeeName: c.person.displayName, weekStart: c.weekStart,
    adminId: ADM.s.user.uid, adminName: adminName(), atISO: new Date().toISOString(), at: TS(), action: 'take_over',
    label: wasNew ? 'Started the timesheet for the employee' : 'Took over the unsubmitted timesheet' };
  const upd = { userId: c.userId, employeeId: c.person.id, employeeName: c.person.displayName, weekStart: c.weekStart, weekNo: info.weekNo, taxYear: info.label,
    days: c.days, status: 'in_review', original: before, adminSaved: null, editedAfterSubmit: false, reviewedBy: ADM.s.user.uid, reviewedAt: TS(), updatedAt: TS() };
  if (wasNew) upd.createdAt = TS();
  try {
    const b = db.batch();
    b.set(db.collection('timesheets').doc(c.id), upd, { merge: true });
    b.set(db.collection('timesheetLog').doc(), log);
    await b.commit();
    c.status = 'in_review'; c.original = before; c.log.push(log);
    renderReview();
    say('reviewMsg', 'You can now edit this timesheet. Changes are saved straight away.', 'ok');
  } catch (err) { say('reviewMsg', 'Could not take over: ' + (err.code || err.message), 'error'); reportError(err, 'Taking over a timesheet'); }
}

// An approved timesheet is locked; unlocking clears the ticks so it can be edited and approved again
async function tsUnlock() {
  const c = ADM.cur;
  if (!c || c.status !== 'approved' || !ADM.canEdit || !confirm('Remove the approval so this timesheet can be edited? You will need to approve it again.')) return;
  Object.values(c.days).forEach(d => d.jobs.forEach(j => { j.approved = false; }));
  const log = { sheetId: c.id, userId: c.userId, employeeId: c.person.id, employeeName: c.person.displayName, weekStart: c.weekStart,
    adminId: ADM.s.user.uid, adminName: adminName(), atISO: new Date().toISOString(), at: TS(), action: 'unlock', label: 'Unlocked' };
  try {
    const b = db.batch();
    b.update(db.collection('timesheets').doc(c.id), { days: c.days, status: 'in_review', reviewedBy: ADM.s.user.uid, reviewedAt: TS() });
    b.set(db.collection('timesheetLog').doc(), log);
    await b.commit();
    c.status = 'in_review'; c.log.push(log);
    renderReview();
  } catch (err) { say('reviewMsg', 'Could not unlock: ' + (err.code || err.message), 'error'); }
}

// Save changes: the edits are already saved as they are made. This sends the timesheet back to the employee (to check
// and submit again). The original stays, so the changes keep showing in red for everyone.
async function tsSaveChanges() {
  const c = ADM.cur;
  if (!c || !ADM.canEdit || c.status !== 'in_review') return;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // fires the change for a box still being typed in
  await sleep(500);
  if (!confirm(`Save your changes and send this timesheet back to ${c.person.displayName}? They will see what you changed in red, and can check it and submit it again.`)) return;
  const name = c.person.displayName;
  Object.values(c.days).forEach(d => d.jobs.forEach(j => { j.approved = false; }));
  const log = { sheetId: c.id, userId: c.userId, employeeId: c.person.id, employeeName: name, weekStart: c.weekStart,
    adminId: ADM.s.user.uid, adminName: adminName(), atISO: new Date().toISOString(), at: TS(), action: 'send_back', label: 'Saved and sent back to the employee', snapshot: clone(c.days) };
  try {
    const b = db.batch();
    b.update(db.collection('timesheets').doc(c.id), { days: c.days, status: 'draft', adminSaved: clone(c.days), reviewedBy: ADM.s.user.uid, reviewedAt: TS() });
    b.set(db.collection('timesheetLog').doc(), log);
    await b.commit();
    await renderAdminWeek();
    say('listMsg', `Changes saved. ${name}'s timesheet has been sent back to them; the changes show in red on it.`, 'ok');
  } catch (err) { say('reviewMsg', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving changes'); }
}

function tsBackToList() { renderAdminWeek(); }


/* ---- drop-down options and week numbering (admin page) ---- */

function fillOptionsForm() {
  $('optAssigned').value = ADM.ts.assignedBy.join('\n');
  $('optVans').value = ADM.ts.vanRegs.join('\n');
  const info = weekInfo(WK.weekStart, ADM.ts);
  $('w1label').textContent = `Week 1 of the ${info.label} tax year starts on`;
  $('w1date').value = (ADM.ts.week1 && ADM.ts.week1[info.taxYear]) || '';
  $('w1hint').textContent = `Leave blank to use the week containing 1 April (${dateGB(mondayOf(`${info.taxYear}-04-01`))}).`;
}

async function tsSaveOptions() {
  const lines = id => [...new Set($(id).value.split('\n').map(x => x.trim()).filter(Boolean))];
  const info = weekInfo(WK.weekStart, ADM.ts);
  const week1 = { ...ADM.ts.week1, [info.taxYear]: $('w1date').value };
  try {
    await db.doc('settings/timesheet').set({ assignedBy: lines('optAssigned'), vanRegs: lines('optVans'), week1, updatedAt: TS() }, { merge: true });
    ADM.ts = await getTsSettings(true);
    say('optNote', 'Saved. Employees will see the new options straight away.', 'ok');
    await renderAdminWeek();
  } catch (err) { say('optNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving options'); }
}

/* ==========================================================================
   Admin: choose who is expected to fill in timesheets
   ========================================================================== */

let PEOPLE = [];

async function initTsPeople() {
  const s = await guard({ admin: true });
  if (!s) return;
  $('peopleRows').addEventListener('change', async ev => {
    const el = ev.target.closest('input[type=checkbox][data-id]');
    if (!el) return;
    try {
      await db.collection('employees').doc(el.dataset.id).update({ timesheetRequired: el.checked });
      const p = PEOPLE.find(x => x.id === el.dataset.id);
      if (p) p.timesheetRequired = el.checked;
      updatePeopleCount('Saved.');
    } catch (err) { el.checked = !el.checked; say('peopleNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Timesheet list'); }
  });
  await renderPeople();
}

// Used by the Permissions page (Admin Tools project)
function bindEditorRows() {
  $('editorRows').addEventListener('change', async ev => {
    const el = ev.target.closest('input[type=checkbox][data-admin]');
    if (!el) return;
    if (!el.checked && EDITORS.filter(a => a.can).length <= 1) {
      el.checked = true;
      return say('editorNote', 'At least one administrator must be able to edit timesheets.', 'error');
    }
    try {
      await db.collection('profiles').doc(el.dataset.admin).update({ timesheetEdit: el.checked });
      const a = EDITORS.find(x => x.id === el.dataset.admin);
      if (a) a.can = el.checked;
      say('editorNote', 'Saved.', 'ok');
    } catch (err) { el.checked = !el.checked; say('editorNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Editing permission'); }
  });
}

// Which administrators may edit timesheets during review (everyone can view and approve)
let EDITORS = [];

async function renderEditors() {
  try {
    const ps = await db.collection('profiles').where('role', '==', 'admin').get();
    EDITORS = ps.docs.map(d => ({ id: d.id, name: d.data().displayName || d.id, can: d.data().timesheetEdit !== false }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    $('editorRows').innerHTML = `<tr><td colspan="2" class="note--error">Could not load administrators: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Administrators');
    return;
  }
  $('editorRows').innerHTML = EDITORS.map(a => `
    <tr>
      <td data-label="Administrator"><b>${esc(a.name)}</b></td>
      <td class="chk" data-label="Can edit timesheets"><input type="checkbox" data-admin="${esc(a.id)}"${a.can ? ' checked' : ''} aria-label="${esc(a.name)} can edit timesheets"></td>
    </tr>`).join('') || '<tr><td colspan="2" class="empty">No administrators found.</td></tr>';
}

// People who are not administrators but may review and edit timesheets
let GUESTS = [], NONADMIN = [];

async function renderGuests() {
  try {
    const ps = await db.collection('profiles').where('role', '==', 'employee').get();
    const all = ps.docs.map(d => ({ id: d.id, name: d.data().displayName || d.id, editor: d.data().timesheetEditor === true }))
      .sort((a, b) => a.name.localeCompare(b.name));
    GUESTS = all.filter(x => x.editor);
    NONADMIN = all.filter(x => !x.editor);
  } catch (err) {
    $('guestRows').innerHTML = `<tr><td colspan="2" class="note--error">Could not load people: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Timesheet editors');
    return;
  }
  $('guestPick').innerHTML = '<option value="">Choose a person…</option>' + NONADMIN.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  $('guestRows').innerHTML = GUESTS.map(x => `
    <tr>
      <td data-label="Name"><b>${esc(x.name)}</b></td>
      <td class="chk" data-label=""><button type="button" class="small ghost" data-action="ts-editor-remove" data-id="${esc(x.id)}">Remove</button></td>
    </tr>`).join('') || '<tr><td colspan="2" class="empty">Nobody has been given this permission yet.</td></tr>';
}

async function setGuest(id, on) {
  try {
    await db.collection('profiles').doc(id).update({ timesheetEditor: on });
    say('guestNote', on ? 'Permission given. They will see "Review timesheets" the next time they open the Timesheet Log.' : 'Permission removed.', 'ok');
    await renderGuests();
  } catch (err) { say('guestNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Timesheet editors'); }
}
function tsAddEditor() { const id = $('guestPick').value; if (!id) return say('guestNote', 'Choose a person first.', 'error'); setGuest(id, true); }
function tsRemoveEditor(id) { setGuest(id, false); }

function updatePeopleCount(msg) {
  const n = PEOPLE.filter(p => p.timesheetRequired).length;
  $('peopleCount').textContent = `${n} of ${PEOPLE.length} employees will fill in timesheets`;
  if (msg) say('peopleNote', msg, 'ok');
}

async function renderPeople() {
  try {
    const es = await db.collection('employees').get();
    PEOPLE = es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName).sort(byName);
  } catch (err) {
    $('peopleRows').innerHTML = `<tr><td colspan="4" class="note--error">Could not load employees: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Employees');
    return;
  }
  $('peopleRows').innerHTML = PEOPLE.map(p => `
    <tr>
      <td><b>${esc(p.displayName)}</b></td>
      <td>${esc(p.team)}</td>
      <td>${esc(p.department)}</td>
      <td class="chk"><input type="checkbox" data-id="${esc(p.id)}"${p.timesheetRequired ? ' checked' : ''} aria-label="Timesheet expected from ${esc(p.displayName)}"></td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">No employees found.</td></tr>';
  updatePeopleCount('');
}

async function tsSetAll(on) {
  try {
    for (let i = 0; i < PEOPLE.length; i += 400) {
      const batch = db.batch();
      PEOPLE.slice(i, i + 400).forEach(p => batch.update(db.collection('employees').doc(p.id), { timesheetRequired: on }));
      await batch.commit();
    }
    await renderPeople();
    updatePeopleCount(on ? 'Everyone is now expected to fill in a timesheet.' : 'Nobody is expected to fill in a timesheet.');
  } catch (err) { say('peopleNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Timesheet list'); }
}

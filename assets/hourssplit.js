/* ==========================================================================
   Hours split (version 46) - administrators and people given the Hours split permission (version 47).
   After a timesheet is approved, each job's hours are split into 1x, 1.5x and 2x time.
   The rules suggest the split, the admin can change any box, then marks the week ready.
   Ready weeks are what "Export for FileMaker" sends.

   Stored in hoursSplit/{userId_weekStart}: { userId, employeeId, employeeName, weekStart, status, lines }
   status: 'draft' | 'ready' | 'exported'
   lines:  { "<date>_<jobIndex>": { jobNo, hours, single, half, double } }  (only lines that were saved)
   Loads after timesheet.js and reuses its helpers.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'hours-split.html': 'ts-split' });

/* ---------- the pay rules (change them here) ---------- */
/*  - Inside the team's standard hours for that day: 1x
    - Outside standard hours, before midnight: 1.5x
    - Any time after midnight on a shift that runs over midnight: 2x
    - Saturday: 1.5x all day.  Sunday: 2x all day.  Bank holiday: 2x all day.
    - A day the team is not rostered to work (Team 1 / Team 2 off days) has no standard hours, so it is 1.5x.
    - A call out adds a 100 pound fee. That is only shown on this page, it is not exported.            */
const HS_CALLOUT_FEE = 100;
const HS_WK = (start, end) => ({ start, end });
const HS_FIVE = { 1: HS_WK('07:00', '16:00'), 2: HS_WK('07:00', '16:00'), 3: HS_WK('07:00', '16:00'), 4: HS_WK('07:00', '16:00'), 5: HS_WK('07:00', '14:30') };
const HS_FOUR = { 1: HS_WK('07:00', '17:30'), 2: HS_WK('07:00', '17:30'), 3: HS_WK('07:00', '17:30'), 4: HS_WK('07:00', '17:30'), 5: HS_WK('07:00', '17:30') };
const HS_OFFICE = { 1: HS_WK('08:00', '16:30'), 2: HS_WK('08:00', '16:30'), 3: HS_WK('08:00', '16:30'), 4: HS_WK('08:00', '16:30'), 5: HS_WK('08:00', '14:30') };
const HS_BUILTIN = { '5-Day Week': HS_FIVE, 'Team 1': HS_FOUR, 'Team 2': HS_FOUR, 'Office Staff': HS_OFFICE, 'Design Team': HS_FIVE };
const HS_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const HS = { over: {}, people: [], sheets: {}, splits: {}, rota: {}, model: {}, ws: '', timers: {} };

const hsKey = (date, i) => `${date}_${i}`;
const hsR = n => Math.round(n * 100) / 100;
const hsNum = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? hsR(n) : 0; };

// The team's standard hours on one date: [startMinute, endMinute] or null when there are none
function hsWindow(team, date) {
  const r = HS.rota[date] || {};
  if (r.bankHoliday) return null;
  if ((team === 'Team 1' && r.team1Off) || (team === 'Team 2' && r.team2Off)) return null;
  const days = (HS.over[team] && HS.over[team].days) || HS_BUILTIN[team] || HS_FIVE;
  const w = days[parseDate(date).getDay()];
  return w && w.start && w.end ? [toMin(w.start), toMin(w.end)] : null;
}

// The suggested split for one job, in hours: { single, half, double }
function hsSuggest(job, date, team) {
  const a = toMin(job.from), b0 = toMin(job.to);
  const out = { single: 0, half: 0, double: 0 };
  if (a === null || b0 === null || a === b0) return out;
  const b = b0 < a ? b0 + 1440 : b0;
  const first = Math.min(b, 1440) - a;                       // minutes on the day the shift starts
  const after = Math.max(0, b - 1440);                       // minutes after midnight
  const dow = parseDate(date).getDay();
  const r = HS.rota[date] || {};
  let one = 0, half = 0, dbl = after;
  if (r.bankHoliday || dow === 0) dbl += first;
  else if (dow === 6) half += first;
  else {
    const w = hsWindow(team, date);
    const inside = w ? Math.max(0, Math.min(a + first, w[1]) - Math.max(a, w[0])) : 0;
    one += inside; half += first - inside;
  }
  out.single = hsR(one / 60); out.half = hsR(half / 60); out.double = hsR(dbl / 60);
  return out;
}

async function hsLoadTeams() {
  try {
    const s = await db.doc('settings/clockTeams').get();
    HS.over = s.exists && s.data().teams ? s.data().teams : {};
  } catch (err) { console.warn('Team hours not loaded, using the defaults:', err.message); }
}

/* ---------- loading a week ---------- */

async function initSplit() {
  const s = await guard({ hoursSplit: true });
  if (!s) return;
  await hsLoadTeams();
  try {
    const es = await db.collection('employees').get();
    HS.people = es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName).sort(byName);
  } catch (err) { say('hsMsg', 'Could not load the employees: ' + (err.code || err.message), 'error'); reportError(err, 'Hours split'); return; }
  $('hsRows').addEventListener('change', hsOnChange);
  WK.onWeek = hsLoadWeek;
  hsRulesCard();
  await hsLoadWeek();
}

async function hsLoadWeek() {
  const ws = HS.ws = WK.weekStart;
  const info = weekInfo(ws, await getTsSettings());
  $('weekTitle').textContent = `Week ${info.weekNo} · ${dateGB(ws)} – ${dateGB(addDays(ws, 6))}`;
  $('weekSub').textContent = `Tax year ${info.label}`;
  say('hsMsg', '');
  try {
    const [ts, sp] = await Promise.all([
      db.collection('timesheets').where('weekStart', '==', ws).get(),
      db.collection('hoursSplit').where('weekStart', '==', ws).get()
    ]);
    HS.sheets = Object.fromEntries(ts.docs.map(d => [d.data().userId, { id: d.id, ...d.data() }]));
    HS.splits = Object.fromEntries(sp.docs.map(d => [d.data().userId, { id: d.id, ...d.data() }]));
    try { HS.rota = await getRota(ws, addDays(ws, 7)); } catch (_) { HS.rota = {}; }
  } catch (err) { say('hsMsg', 'Could not load this week: ' + (err.code || err.message), 'error'); reportError(err, 'Hours split'); return; }
  hsBuildModel();
  hsPaint();
}

// One model per approved timesheet: its jobs with the saved or suggested split
function hsBuildModel() {
  HS.model = {};
  HS.people.forEach(p => {
    const sh = HS.sheets[p.userId];
    if (!sh || sh.status !== 'approved') return;
    const days = normDays(sh.days, sh.weekStart);
    const doc = HS.splits[p.userId] || null;
    const lines = [], left = [];
    Object.keys(days).sort().forEach(date => days[date].jobs.forEach((j, i) => {
      if (!jobHasData(j)) return;
      if (j.workshop || !j.jobNo || !j.from || !j.to) {
        left.push({ date, job: j, why: j.workshop ? 'Workshop has no job number' : !j.jobNo ? 'No job number' : 'Start or finish time missing' });
        return;
      }
      const key = hsKey(date, i), hours = hsR(jobHours(j));
      const sug = hsSuggest(j, date, p.team);
      const sv = doc && doc.lines ? doc.lines[key] : null;
      const valid = sv && String(sv.jobNo) === String(j.jobNo) && Math.abs(sv.hours - hours) < 0.005;
      lines.push({
        key, date, job: j, hours, sug,
        saved: !!valid, stale: !!(sv && !valid),
        single: valid ? sv.single : sug.single, half: valid ? sv.half : sug.half, double: valid ? sv.double : sug.double
      });
    }));
    HS.model[p.userId] = { p, sheet: sh, lines, left, status: doc ? doc.status : 'draft' };
  });
}

const hsLeft = l => hsR(l.hours - (l.single + l.half + l.double));
const hsBalanced = l => Math.abs(hsLeft(l)) < 0.011;
const hsDiffers = l => l.single !== l.sug.single || l.half !== l.sug.half || l.double !== l.sug.double;

function hsPill(m) {
  const saved = m.lines.filter(l => l.saved).length;
  if (m.status === 'exported') return '<span class="pill approved">Exported</span>';
  if (m.status === 'ready') return '<span class="pill approved">Ready for export</span>';
  if (!m.lines.length) return '<span class="pill none">Nothing to split</span>';
  if (!saved) return '<span class="pill partial">Suggested, not saved</span>';
  return `<span class="pill partial">${saved} of ${m.lines.length} jobs saved</span>`;
}

/* ---------- painting ---------- */

function hsRulesCard() {
  const names = Object.keys(HS_BUILTIN);
  const rows = names.map(n => {
    const days = (HS.over[n] && HS.over[n].days) || HS_BUILTIN[n];
    const txt = [1, 2, 3, 4, 5].filter(d => days[d]).map(d => `${HS_DOW[d]} ${days[d].start}–${days[d].end}`).join(', ');
    return `<tr><td data-label="Team"><b>${esc(n)}</b></td><td data-label="Standard hours (1x)">${esc(txt || 'None')}</td></tr>`;
  }).join('');
  $('hsRules').innerHTML = `
    <ul class="hs-rules">
      <li><b>1x</b>: time inside the team's standard hours (below).</li>
      <li><b>1.5x</b>: time outside standard hours, before midnight. All of Saturday. Days a rota team is off.</li>
      <li><b>2x</b>: time after midnight on a shift that runs over midnight. All of Sunday and bank holidays.</li>
      <li><b>Call out</b>: adds a £${HS_CALLOUT_FEE} fee. It is shown here but not exported yet.</li>
    </ul>
    <div class="table-wrap"><table class="stack"><thead><tr><th>Team</th><th>Standard hours (1x)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const hsBox = (l, f, dis) => `<input type="number" class="hs-box" min="0" step="0.25" inputmode="decimal" data-uid="__U__" data-key="${esc(l.key)}" data-f="${f}" value="${l[f] ? l[f] : ''}" ${dis ? 'disabled' : ''} aria-label="${f === 'single' ? '1x' : f === 'half' ? '1.5x' : '2x'} hours, job ${esc(l.job.jobNo)}, ${esc(dateGB(l.date))}">`;

function hsEmployeeHtml(m) {
  const uid = m.p.userId, locked = m.status === 'exported';
  const callOuts = m.lines.filter(l => l.job.callOut).length;
  const tot = { hours: 0, single: 0, half: 0, double: 0 };
  m.lines.forEach(l => { tot.hours += l.hours; tot.single += l.single; tot.half += l.half; tot.double += l.double; });
  const body = m.lines.map(l => {
    const left = hsLeft(l), okRow = hsBalanced(l);
    const flag = okRow ? '<span class="ok">OK</span>' : `<span class="bad">${left > 0 ? fmtH(left) + ' left' : fmtH(-left) + ' over'}</span>`;
    return `<tr class="${hsDiffers(l) ? 'hs-changed' : ''}">
      <td data-label="Date">${esc(dayName(l.date).slice(0, 3))} ${esc(dateGB(l.date).replace(/ \d{4}$/, ''))}</td>
      <td data-label="Job">${esc(l.job.jobNo)}${l.job.callOut ? ' <span class="pill changed" title="Call out: adds a £' + HS_CALLOUT_FEE + ' fee">Call out</span>' : ''}</td>
      <td data-label="Time">${esc(l.job.from)}–${esc(l.job.to)}</td>
      <td class="num" data-label="Hours">${fmtH(l.hours)}</td>
      <td data-label="1x">${hsBox(l, 'single', locked).replace('__U__', esc(uid))}</td>
      <td data-label="1.5x">${hsBox(l, 'half', locked).replace('__U__', esc(uid))}</td>
      <td data-label="2x">${hsBox(l, 'double', locked).replace('__U__', esc(uid))}</td>
      <td data-label="Check">${flag}${l.stale ? '<br><small>Timesheet changed since saved</small>' : ''}${!l.saved && m.status !== 'ready' ? '<br><small>suggested</small>' : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" class="empty">No jobs on this timesheet can be exported.</td></tr>';
  const left = m.left.length ? `<p class="lead hs-left">Not exported: ${m.left.map(x => `${esc(dayName(x.date).slice(0, 3))} ${esc(x.job.workshop ? 'Workshop' : x.job.jobNo || 'no job no.')} (${esc(x.why)})`).join('; ')}.</p>` : '';
  return `
    <section class="card hs-emp" data-uid="${esc(uid)}">
      <div class="card-head">
        <h2>${esc(m.p.displayName)} <small>${esc(m.p.team)}</small></h2>
        <span>${hsPill(m)}</span>
      </div>
      <div class="table-wrap">
        <table class="sheet hs-table">
          <thead><tr><th>Date</th><th>Job</th><th>Time</th><th class="num">Hours</th><th>1x</th><th>1.5x</th><th>2x</th><th>Check</th></tr></thead>
          <tbody>${body}</tbody>
          <tfoot><tr><td colspan="3"><b>Week total</b></td><td class="num"><b>${fmtH(tot.hours)}</b></td><td><b>${fmtH(tot.single)}</b></td><td><b>${fmtH(tot.half)}</b></td><td><b>${fmtH(tot.double)}</b></td><td></td></tr></tfoot>
        </table>
      </div>
      ${callOuts ? `<p class="lead">Call outs: ${callOuts} (£${callOuts * HS_CALLOUT_FEE} in call out fees, not exported).</p>` : ''}
      ${left}
      <div class="toolbar">
        ${m.status === 'ready' || m.status === 'exported'
          ? `<button type="button" class="ghost" data-action="hs-reopen" data-uid="${esc(uid)}">Reopen to edit</button>`
          : `<button type="button" data-action="hs-ready" data-uid="${esc(uid)}"${m.lines.length ? '' : ' disabled'}>Mark ready for export</button>
             <button type="button" class="ghost" data-action="hs-rules" data-uid="${esc(uid)}">Apply rules again</button>`}
      </div>
      <p id="hsn-${esc(uid)}" class="note" role="status" aria-live="polite"></p>
    </section>`;
}

function hsPaint() {
  const ms = HS.people.map(p => HS.model[p.userId]).filter(Boolean);
  const pend = HS.people.filter(p => p.timesheetRequired && !HS.model[p.userId]).map(p => {
    const sh = HS.sheets[p.userId];
    return `${p.displayName} (${sh ? sheetState(sh) === 'in_review' ? 'in review' : sheetState(sh) === 'filled' ? 'submitted' : 'not finished' : 'no timesheet'})`;
  });
  const ready = ms.filter(m => m.status === 'ready' || m.status === 'exported').length;
  $('hsSummary').innerHTML = ms.length
    ? `<span>${ms.length} approved timesheet${ms.length === 1 ? '' : 's'}</span> <span>${ready} ready or exported</span> <span>${ms.length - ready} still to do</span>`
    : '<span>No approved timesheets for this week yet.</span>';
  $('hsPending').textContent = pend.length ? `Not approved yet, so not shown: ${pend.join(', ')}.` : '';
  $('hsAllBar').hidden = !ms.length;
  $('hsRows').innerHTML = ms.map(hsEmployeeHtml).join('');
}

/* ---------- editing and saving ---------- */

function hsDoc(m, status) {
  const lines = {};
  m.lines.forEach(l => { if (l.saved || status === 'ready') lines[l.key] = { jobNo: String(l.job.jobNo), hours: l.hours, single: l.single, half: l.half, double: l.double }; });
  return { userId: m.p.userId, employeeId: m.p.id, employeeName: m.p.displayName, weekStart: HS.ws, status, lines, updatedAt: TS() };
}

async function hsSave(m, status) {
  const doc = hsDoc(m, status);
  await db.collection('hoursSplit').doc(`${m.p.userId}_${HS.ws}`).set(doc);
  m.status = status;
  HS.splits[m.p.userId] = { id: `${m.p.userId}_${HS.ws}`, ...doc };
}

function hsOnChange(ev) {
  const el = ev.target.closest('.hs-box');
  if (!el) return;
  const m = HS.model[el.dataset.uid];
  const l = m && m.lines.find(x => x.key === el.dataset.key);
  if (!l) return;
  l[el.dataset.f] = hsNum(el.value);
  l.saved = true;
  const wasReady = m.status;
  m.status = 'draft';
  hsPaint();
  hsSave(m, 'draft').catch(err => { say('hsn-' + m.p.userId, 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Hours split'); m.status = wasReady; });
}

function hsApplyRules(m) {
  m.lines.forEach(l => { l.single = l.sug.single; l.half = l.sug.half; l.double = l.sug.double; l.saved = false; l.stale = false; });
}

async function hsRulesOne(uid) {
  const m = HS.model[uid];
  if (!m || m.status === 'exported') return;
  hsApplyRules(m); m.status = 'draft';
  try { await db.collection('hoursSplit').doc(`${uid}_${HS.ws}`).delete(); delete HS.splits[uid]; } catch (_) { /* nothing saved yet */ }
  hsPaint();
  say('hsn-' + uid, 'The rules have been applied again. Nothing is saved until you change a box or mark the week ready.', 'ok');
}

async function hsReadyOne(uid) {
  const m = HS.model[uid];
  if (!m) return false;
  const bad = m.lines.filter(l => !hsBalanced(l));
  if (bad.length) { say('hsn-' + uid, `${bad.length} job${bad.length === 1 ? ' does' : 's do'} not add up to its hours: ${bad.map(l => l.job.jobNo + ' on ' + dateGB(l.date)).join(', ')}.`, 'error'); return false; }
  try { await hsSave(m, 'ready'); m.lines.forEach(l => { l.saved = true; }); hsPaint(); say('hsn-' + uid, 'Marked ready for export.', 'ok'); return true; }
  catch (err) { say('hsn-' + uid, 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Hours split'); return false; }
}

async function hsReopen(uid) {
  const m = HS.model[uid];
  if (!m) return;
  try { await hsSave(m, 'draft'); hsPaint(); say('hsn-' + uid, 'Reopened. Change the boxes, then mark it ready again.', 'ok'); }
  catch (err) { say('hsn-' + uid, 'Could not save: ' + (err.code || err.message), 'error'); }
}

async function hsAllRules() {
  const todo = Object.values(HS.model).filter(m => m.status !== 'ready' && m.status !== 'exported');
  for (const m of todo) { hsApplyRules(m); try { await db.collection('hoursSplit').doc(`${m.p.userId}_${HS.ws}`).delete(); delete HS.splits[m.p.userId]; } catch (_) { /* none saved */ } }
  hsPaint();
  say('hsMsg', `The rules were applied to ${todo.length} timesheet${todo.length === 1 ? '' : 's'}. Check them, then mark them ready.`, 'ok');
}

async function hsAllReady() {
  const todo = Object.values(HS.model).filter(m => m.status !== 'ready' && m.status !== 'exported' && m.lines.length);
  let done = 0, skip = [];
  for (const m of todo) { if (await hsReadyOne(m.p.userId)) done++; else skip.push(m.p.displayName); }
  say('hsMsg', `${done} marked ready.${skip.length ? ' Not ready (check the boxes): ' + skip.join(', ') + '.' : ''}`, skip.length ? 'error' : 'ok');
}

Object.assign(INIT, { 'ts-split': initSplit });
Object.assign(ACTIONS, {
  'hs-ready': el => hsReadyOne(el.dataset.uid),
  'hs-reopen': el => hsReopen(el.dataset.uid),
  'hs-rules': el => hsRulesOne(el.dataset.uid),
  'hs-all-rules': hsAllRules,
  'hs-all-ready': hsAllReady
});

/* ==========================================================================
   Weekly Planner – loads after app.js and reuses its helpers
   (db, guard, say, esc, iso, normEmp, byName, ACTIONS, INIT, date helpers …)
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'planner.html': 'pl-view', 'planner-people.html': 'pl-people' });
Object.assign(INIT, { 'pl-view': initPlanner, 'pl-people': initPlannerPeople });
Object.assign(ACTIONS, {
  'pl-prev': () => plGoWeek(addDays(PL.weekStart, -7)),
  'pl-next': () => plGoWeek(addDays(PL.weekStart, 7)),
  'pl-now': () => plGoWeek(mondayOf(iso(new Date()))),
  'pl-import': plImport,
  'pl-pop-close': plClosePop,
  'pl-note-save': plSaveNote,
  'pl-note-remove': () => plSaveNote(true),
  'pl-grant-view': plGrantView,
  'pl-all-on': () => plSetAllListed(true),
  'pl-all-off': () => plSetAllListed(false)
});

/* ---------- conditional formatting copied from the Excel planner ----------
   1. A row turns dark red (C00000) when Monday to Friday Site Name are all filled in ("busy all week").
   2. A cell that says Off Shift is dark red with white text, College is amber (FFC000),
      Holiday is green (00B050). These win over the red row. Matching ignores capitals and spaces.
   The colours themselves are in style.css (.busy, .v-off, .v-college, .v-holiday). */

const PL_VALUE_CLASSES = [
  { value: 'off shift', cls: 'v-off' },
  { value: 'college', cls: 'v-college' },
  { value: 'holiday', cls: 'v-holiday' }
];
const plValueClass = v => { const t = String(v || '').trim().toLowerCase(); const r = PL_VALUE_CLASSES.find(x => x.value === t); return r ? r.cls : ''; };

const PL = {
  weekStart: mondayOf(iso(new Date())), s: null, canEdit: false, set: null,
  people: [], rows: {}, holidays: [], rota: {}, saves: new Map(), timer: null,
  jobs: {}, pop: null   // job descriptions by job key (null = looked up, none written); the open pop-up
};

/* ---------- job descriptions (one per job number, shown wherever that job appears) ----------
   Stored in plannerJobs/{JOB_NUMBER}. Everyone with planner access can read them; admins and people with
   Edit access write them. A job with a description gets a small blue corner on its Job No cell. */
const plJobKey = v => {
  const t = String(v || '').trim();
  if (!t || t.length > 100 || plValueClass(t)) return '';
  return t.toUpperCase().replace(/[\/\s]+/g, '_');
};

async function plEnsureJobs(keys, force) {
  const want = [...new Set(keys.filter(Boolean))].filter(k => force || !(k in PL.jobs));
  if (!want.length) return;
  await Promise.all(want.map(async k => {
    try { const r = await db.collection('plannerJobs').doc(k).get(); PL.jobs[k] = r.exists ? r.data() : null; }
    catch (err) { PL.jobs[k] = null; console.warn('Job description not loaded:', err.message); }
  }));
}

// With no job number yet, the description belongs to the cell (person + day) until a number is entered
const plCellKey = (emp, date) => `CELL_${PL.weekStart}_${emp}_${date}`;
const plNote = key => (key && PL.jobs[key] && PL.jobs[key].description) || '';

// The corner lives on the Site Name cell. Editors always see one (grey = no description, coloured = has one);
// everyone else sees it when the job has a description.
function plMark(td, jobValue) {
  const key = plJobKey(jobValue) || plCellKey(td.dataset.emp, td.dataset.date);
  const note = plNote(key);
  td.dataset.note = key;
  td.dataset.jobv = String(jobValue || '').trim();
  td.classList.toggle('has-note', !!note);
  if (PL.canEdit) {
    let b = td.querySelector('.pl-note');
    if (!b) { td.insertAdjacentHTML('beforeend', '<button type="button" class="pl-note" tabindex="-1"></button>'); b = td.querySelector('.pl-note'); }
    b.setAttribute('aria-label', note ? 'Job description' : 'Add a job description');
    b.title = note ? 'Job description' : 'Add a job description';
  } else {
    td.title = note ? (note.length > 90 ? note.slice(0, 90) + '…' : note) : '';
    if (note) { td.tabIndex = 0; td.setAttribute('role', 'button'); } else { td.removeAttribute('tabindex'); td.removeAttribute('role'); }
  }
}

const plVal = (emp, date, f) => ((PL.rows[emp] && PL.rows[emp][date] && PL.rows[emp][date][f]) || '');
const plRotaWeek = ws => {
  const ref = mondayOf((PL.set && PL.set.rotationRef) || '2027-01-04');
  const n = Math.round((parseDate(ws) - parseDate(ref)) / (7 * DAY_MS));
  return ((n % 2) + 2) % 2 === 0 ? 'W1' : 'W2';
};

/* ==========================================================================
   Planner page
   ========================================================================== */

async function initPlanner() {
  const s = await guard();
  if (!s) return;
  const level = s.p.role === 'admin' ? 'edit' : (s.p.plannerAccess || 'none');
  if (level !== 'view' && level !== 'edit') { location.href = 'home.html'; return; }
  PL.s = s;
  PL.canEdit = level === 'edit';
  PL.set = await getSettings();
  $('modeNote').textContent = PL.canEdit ? 'You can edit this planner. Every change is saved as you type.' : 'View only.';
  $('plBody').addEventListener('click', plOnNoteClick);
  $('plBody').addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('td.pl-site.has-note')) { ev.preventDefault(); plOpenPop(ev.target); } });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') plClosePop(); });
  document.addEventListener('mousedown', ev => { if (PL.pop && !ev.target.closest('#plPop, td.pl-site')) plClosePop(); });
  window.addEventListener('resize', plClosePop);
  $('plBody').addEventListener('input', plOnEdit);
  $('plBody').addEventListener('change', plOnEdit);
  $('plJump').onchange = () => { if ($('plJump').value) plGoWeek(mondayOf($('plJump').value)); };
  window.addEventListener('pagehide', () => { plFlush(); });
  await plLoad();
  // Other people's changes arrive through a live listener on the week's rows (plListen), which costs nothing while nothing changes.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - PL.loadedAt > 15 * 60 * 1000) plPoll(); });
}

async function plGoWeek(ws) {
  await plFlush();
  PL.weekStart = ws;
  await plLoad();
}

async function plPoll() {
  const active = document.activeElement;
  if (PL.saves.size || (active && active.matches && active.matches('#plBody input'))) return;
  plLoad();
}

// Live changes to this week's rows. The first snapshot is what plLoad already showed, so it is skipped.
function plListen() {
  if (PL.unsub) { try { PL.unsub(); } catch (_) { /* already closed */ } PL.unsub = null; }
  let first = true;
  const ws = PL.weekStart;
  PL.unsub = db.collection('plannerRows').where('weekStart', '==', ws).onSnapshot(snap => {
    if (first) { first = false; return; }
    if (ws !== PL.weekStart || (snap.metadata && snap.metadata.hasPendingWrites)) return;
    plApplyRows(snap, 0);
  }, err => console.warn('Planner live updates stopped:', err.message));
}

function plApplyRows(snap, tries) {
  const active = document.activeElement;
  if (PL.saves.size || (active && active.matches && active.matches('#plBody input'))) {
    if (tries < 20) setTimeout(() => plApplyRows(snap, tries + 1), 3000);   // wait until this person has stopped typing
    return;
  }
  PL.rows = {};
  snap.docs.forEach(d => { const x = d.data(); PL.rows[x.employeeId] = x.days || {}; });
  plRender();
}

async function plLoad() {
  const ws = PL.weekStart, end = addDays(ws, 6);
  $('plJump').value = ws;
  $('weekTitle').textContent = `Week commencing ${dayName(ws)} ${dateGB(ws)}`;
  $('weekSub').textContent = `Rota week ${plRotaWeek(ws)}`;
  try {
    const [roster, rows, cal, rota] = await Promise.all([
      db.doc('settings/planner').get(),
      db.collection('plannerRows').where('weekStart', '==', ws).get(),
      db.collection('calendarEntries').where('startDate', '>=', addDays(ws, -90)).where('startDate', '<=', end).get(),
      getRota(ws, end).catch(() => ({}))
    ]);
    PL.people = (roster.exists && Array.isArray(roster.data().rows) ? roster.data().rows : [])
      .slice().sort((a, b) => (a.order - b.order) || String(a.name).localeCompare(String(b.name)));
    PL.rows = {};
    rows.docs.forEach(d => { const x = d.data(); PL.rows[x.employeeId] = x.days || {}; });
    PL.holidays = cal.docs.map(d => d.data()).filter(x => x.endDate >= ws);
    PL.rota = rota;
    if (window.ocLoad) await window.ocLoad(ws, end);   // who is on call this week (assets/oncall.js)
    await plEnsureJobs(Object.values(PL.rows).flatMap(days => Object.values(days).map(c => plJobKey(c && c.job))), true);
    // Descriptions written before a job number existed belong to a cell of this week
    Object.keys(PL.jobs).filter(k => k.startsWith('CELL_')).forEach(k => delete PL.jobs[k]);
    try { (await db.collection('plannerJobs').where('weekStart', '==', ws).get()).docs.forEach(d => { PL.jobs[d.id] = d.data(); }); }
    catch (err) { console.warn('Cell descriptions not loaded:', err.message); }
  } catch (err) {
    $('plBody').innerHTML = `<tr><td colspan="15" class="note--error">Could not load the planner: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Weekly planner');
    return;
  }
  PL.loadedAt = Date.now();
  plRender();
  plListen();
}

// Holiday or rest day that applies to a person on a date (shown even when the cell is empty)
function plOverlay(person, date) {
  // Days the whole company is off come first: they apply to everyone
  if (!isWeekend(date)) {
    const day = PL.rota[date];
    if (day && day.bankHoliday) return { kind: 'bank', label: 'Bank Holiday' };
    if (PL.set && inShutdown(date, PL.set)) return { kind: 'shutdown', label: 'Shutdown' };
  }
  const hol = PL.holidays.filter(h => h.employeeId === person.id && h.startDate <= date && h.endDate >= date);
  const approved = hol.find(h => h.status === 'approved');
  if (approved) return { kind: 'holiday', label: !approved.session || approved.session === 'FULL' ? 'Holiday' : 'Holiday ' + approved.session };
  if (hol.find(h => h.status === 'pending')) return { kind: 'pending', label: 'Holiday (pending)' };
  const r = PL.rota[date];
  if (r && !isWeekend(date) && !r.bankHoliday && ((person.team === 'Team 1' && r.team1Off) || (person.team === 'Team 2' && r.team2Off))) return { kind: 'rest', label: 'Off Shift' };
  return null;
}

// "Bank holiday" or "Shutdown" under the date, for a weekday the whole company is off
function plDayTag(d) {
  if (isWeekend(d)) return '';
  const r = PL.rota[d];
  if (r && r.bankHoliday) return '<span class="pl-daytag bank">Bank holiday</span>';
  if (PL.set && inShutdown(d, PL.set)) return '<span class="pl-daytag shut">Shutdown</span>';
  return '';
}

// A small tag after the name: T1, T2 or 5D (the full team name shows when you hover over it)
function plTeamTag(team) {
  const t = String(team || '');
  const short = t === 'Team 1' ? 'T1' : t === 'Team 2' ? 'T2' : /^(\d)-day/i.test(t) ? t.match(/^(\d)/)[1] + 'D' : '';
  return short ? ` <span class="pl-team pl-team-${short.toLowerCase()}" title="${esc(t)}" aria-label="${esc(t)}">${short}</span>` : '';
}

function plRender() {
  const dates = weekDates(PL.weekStart);
  // Column widths: a Job No is only 5 digits, so it is narrow and the Site Name gets the room
  // The Name column grows to fit the longest name plus its team tag and on-call star (never cut off)
  const longest = PL.people.reduce((m, p) => Math.max(m, String(p.name || '').length), 0);
  const nameW = Math.min(280, Math.max(150, Math.round(longest * 8.2 + 64)));
  $('plCols').innerHTML = `<col class="c-name"${window.innerWidth > 640 ? ` style="width:${nameW}px"` : ''}>` + dates.map(d => `<col class="c-job${isWeekend(d) ? ' weekend' : ''}"><col class="c-site${isWeekend(d) ? ' weekend' : ''}">`).join('');
  $('plHead').innerHTML = `
    <tr>
      <th rowspan="2" class="pl-name">Name</th>
      ${dates.map(d => `<th colspan="2" class="pl-day${isWeekend(d) ? ' weekend' : ''}">${dayName(d)}<br><small>${shortDate(d)}</small>${plDayTag(d)}</th>`).join('')}
    </tr>
    <tr>${dates.map(d => `<th class="pl-sub${isWeekend(d) ? ' weekend' : ''}">Job No</th><th class="pl-sub${isWeekend(d) ? ' weekend' : ''}">Site Name</th>`).join('')}</tr>`;

  $('plBody').innerHTML = PL.people.map(p => `
    <tr data-emp="${esc(p.id)}">
      <td class="pl-name">${esc(p.name)}<span class="pl-marks">${plTeamTag(p.team)}${window.ocIsOn && window.ocIsOn(p.id, p.name, PL.weekStart) ? ' <span class="oc-star" title="On call this week (Monday 7am to next Monday 7am)" aria-label="on call this week">*</span>' : ''}</span></td>
      ${dates.map(d => {
        const wk = isWeekend(d) ? ' weekend' : '';
        const ov = plOverlay(p, d);
        const base = `data-emp="${esc(p.id)}" data-date="${d}"`;
        if (PL.canEdit) {
          return `<td class="pl-job${wk}" ${base}><input ${base} data-f="job" value="${esc(plVal(p.id, d, 'job'))}" aria-label="${esc(p.name)} ${dayName(d)} job number"></td>
                  <td class="pl-site${wk}" ${base}><input ${base} data-f="site" value="${esc(plVal(p.id, d, 'site'))}" placeholder="${ov ? esc(ov.label) : ''}" aria-label="${esc(p.name)} ${dayName(d)} site name"></td>`;
        }
        return `<td class="pl-job${wk}" ${base}>${esc(plVal(p.id, d, 'job'))}</td>
                <td class="pl-site${wk}" ${base}>${esc(plVal(p.id, d, 'site') || (ov ? ov.label : ''))}</td>`;
      }).join('')}
    </tr>`).join('') || '<tr><td colspan="15" class="empty">Nobody is on the planner yet. An administrator can choose the rows on the Planner setup page.</td></tr>';

  document.querySelectorAll('#plBody tr[data-emp]').forEach(plPaint);
}

// Applies the conditional formatting to one row, using what is typed plus holiday / rest-day information
function plPaint(tr) {
  const emp = tr.dataset.emp;
  const person = PL.people.find(p => p.id === emp);
  if (!person) return;
  let filled = 0;
  weekDates(PL.weekStart).forEach((d, i) => {
    const job = tr.querySelector(`td.pl-job[data-date="${d}"]`);
    const site = tr.querySelector(`td.pl-site[data-date="${d}"]`);
    const typedJob = plVal(emp, d, 'job'), typedSite = plVal(emp, d, 'site');
    const ov = plOverlay(person, d);
    const siteValue = typedSite.trim() || (ov && ov.kind !== 'pending' ? ov.label : '');
    if (i < 5 && siteValue) filled++;

    PL_VALUE_CLASSES.forEach(r => { job.classList.remove(r.cls); site.classList.remove(r.cls); });
    ['v-bank', 'v-shut'].forEach(c => { job.classList.remove(c); site.classList.remove(c); });
    if (ov && (ov.kind === 'bank' || ov.kind === 'shutdown')) job.classList.add(ov.kind === 'bank' ? 'v-bank' : 'v-shut');
    ['v-pending', 'clash'].forEach(c => site.classList.remove(c));
    site.removeAttribute('title');

    plMark(site, typedJob);
    const jobClass = plValueClass(typedJob);
    if (jobClass) job.classList.add(jobClass);
    let siteClass = plValueClass(typedSite);
    if (!typedSite.trim() && ov) siteClass = ov.kind === 'holiday' ? 'v-holiday' : ov.kind === 'rest' ? 'v-off' : ov.kind === 'bank' ? 'v-bank' : ov.kind === 'shutdown' ? 'v-shut' : '';
    if (siteClass) site.classList.add(siteClass);
    if (!typedSite.trim() && ov && ov.kind === 'pending') { site.classList.add('v-pending'); site.title = 'Holiday request waiting for approval'; }
    // Something is booked on a day the person is on approved holiday
    if (typedSite.trim() && ov && ov.kind === 'holiday' && plValueClass(typedSite) !== 'v-holiday') {
      site.classList.add('clash');
      site.title = `${person.name} is on approved holiday this day`;
    }
  });
  tr.classList.toggle('busy', filled === 5);   // busy all week
}

/* ---- editing ---- */

function plOnEdit(ev) {
  const el = ev.target.closest('input[data-f]');
  if (!el || !PL.canEdit) return;
  const { emp, date, f } = el.dataset;
  PL.rows[emp] = PL.rows[emp] || {};
  PL.rows[emp][date] = PL.rows[emp][date] || { job: '', site: '' };
  PL.rows[emp][date][f] = el.value;
  plPaint(el.closest('tr'));
  if (f === 'job' && ev.type === 'change') plEnsureJobs([plJobKey(el.value)]).then(() => plAdoptCellNote(emp, date, el.value)).then(() => { if (PL.rows[emp] && el.isConnected) plPaint(el.closest('tr')); });
  plQueueSave(emp, date, ev.type === 'change');
}

function plQueueSave(emp, date, now) {
  const key = `${PL.weekStart}|${emp}|${date}`;
  const entry = PL.saves.get(key) || { ws: PL.weekStart, emp, date };
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => plSave(key), now ? 0 : 600);
  PL.saves.set(key, entry);
  say('saveInd', 'Saving…');
}

async function plSave(key) {
  const entry = PL.saves.get(key);
  if (!entry) return;
  PL.saves.delete(key);
  const person = PL.people.find(p => p.id === entry.emp);
  const cell = (PL.rows[entry.emp] && PL.rows[entry.emp][entry.date]) || { job: '', site: '' };
  try {
    await db.collection('plannerRows').doc(`${entry.ws}_${entry.emp}`).set({
      weekStart: entry.ws, employeeId: entry.emp, userId: (person && person.userId) || '',
      days: { [entry.date]: { job: cell.job || '', site: cell.site || '' } }, updatedAt: TS()
    }, { merge: true });
    say('saveInd', 'All changes saved at ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + '.', 'ok');
  } catch (err) {
    PL.saves.set(key, entry);
    say('saveInd', 'Not saved yet: ' + (err.code || err.message), 'error');
  }
}

async function plFlush() {
  const keys = [...PL.saves.keys()];
  keys.forEach(k => clearTimeout(PL.saves.get(k).timer));
  await Promise.all(keys.map(plSave));
}

// A job number was typed on a cell that had its own description: the description moves to the job
// (unless that job already has one), so it shows everywhere the job appears
async function plAdoptCellNote(emp, date, value) {
  const jk = plJobKey(value), ck = plCellKey(emp, date);
  const note = PL.jobs[ck];
  if (!PL.canEdit || !jk || !note || !note.description) return;
  try {
    if (!plNote(jk)) {
      const rec = { job: String(value).trim(), description: note.description, updatedBy: PL.s.user.uid, updatedByName: note.updatedByName || '', updatedAt: TS() };
      await db.collection('plannerJobs').doc(jk).set(rec);
      PL.jobs[jk] = { ...rec, updatedAt: null };
    }
    await db.collection('plannerJobs').doc(ck).delete();
    PL.jobs[ck] = null;
  } catch (err) { console.warn('Could not move the description to the job:', err.message); }
}

/* ---- the job description pop-up ---- */

function plOnNoteClick(ev) {
  const td = ev.target.closest('td.pl-site');
  if (!td) return;
  if (PL.canEdit) { if (ev.target.closest('.pl-note')) plOpenPop(td); return; }
  if (td.classList.contains('has-note')) plOpenPop(td);
}

function plStamp(t) {
  const d = t && typeof t.toDate === 'function' ? t.toDate() : null;
  return d ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}

function plOpenPop(td) {
  const key = td.dataset.note;
  const job = PL.jobs[key];
  const typed = td.dataset.jobv || '';
  const site = (td.querySelector('input') ? td.querySelector('input').value : td.textContent).trim();
  PL.pop = { key, td, typed };
  $('plPopT').textContent = typed ? (site ? `${typed} · ${site}` : typed) : (site ? `No job number yet · ${site}` : 'No job number yet');
  const meta = job && job.updatedByName ? `Last edited by ${esc(job.updatedByName)}${plStamp(job.updatedAt) ? ', ' + esc(plStamp(job.updatedAt)) : ''}` : '';
  const forWhat = typed ? `shown wherever job ${esc(typed)} appears` : 'for this cell only; it moves to the job when you type a job number';
  $('plPopBody').innerHTML = PL.canEdit
    ? `<label for="plPopText">Job description <small>(${forWhat})</small></label>
       <textarea id="plPopText" rows="5" maxlength="1000" placeholder="What is the job? Site contact, access, parts to take…">${esc(plNote(key))}</textarea>
       <div class="plpop-actions"><button type="button" data-action="pl-note-save">Save</button>${plNote(key) ? '<button type="button" class="ghost" data-action="pl-note-remove">Remove</button>' : ''}</div>
       <p id="plPopMsg" class="note" role="status" aria-live="polite"></p>${meta ? `<small class="muted">${meta}</small>` : ''}`
    : `<div class="plpop-text">${esc(plNote(key))}</div>${meta ? `<small class="muted">${meta}</small>` : ''}`;
  const pop = $('plPop');
  pop.hidden = false;
  const r = td.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  pop.style.top = (r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  if ($('plPopText')) $('plPopText').focus();
}

function plClosePop() {
  PL.pop = null;
  const pop = $('plPop');
  if (pop) pop.hidden = true;
}

async function plSaveNote(remove) {
  const pop = PL.pop;
  if (!pop || !PL.canEdit) return;
  const text = remove === true ? '' : $('plPopText').value.trim();
  const ref = db.collection('plannerJobs').doc(pop.key);
  try {
    if (text) {
      const cellNote = pop.key.startsWith('CELL_');
      const rec = { job: pop.typed, description: text, ...(cellNote ? { weekStart: PL.weekStart, employeeId: pop.td.dataset.emp, date: pop.td.dataset.date } : {}), updatedBy: PL.s.user.uid, updatedByName: (PL.s.emp && PL.s.emp.displayName) || PL.s.p.displayName || '', updatedAt: TS() };
      await ref.set(rec);
      PL.jobs[pop.key] = { ...rec, updatedAt: null };
    } else {
      await ref.delete();
      PL.jobs[pop.key] = null;
    }
    document.querySelectorAll('#plBody tr[data-emp]').forEach(plPaint);
    plClosePop();
    say('saveInd', text ? 'Job description saved.' : 'Job description removed.', 'ok');
  } catch (err) {
    say('plPopMsg', 'Could not save: ' + (err.code || err.message), 'error');
  }
}

/* ==========================================================================
   Planner setup (admin): who is on the planner, who can see or edit it, Excel import
   ========================================================================== */

let PLP = { people: [], profiles: {} };

async function initPlannerPeople() {
  const s = await guard({ admin: true });
  if (!s) return;
  $('plpRows').addEventListener('change', plpOnChange);
  await plpRender();
}

async function plpRender() {
  try {
    const [es, ps] = await Promise.all([db.collection('employees').get(), db.collection('profiles').get()]);
    PLP.people = es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName)
      .sort((a, b) => (a.plannerOrder - b.plannerOrder) || a.displayName.localeCompare(b.displayName));
    PLP.profiles = Object.fromEntries(ps.docs.map(d => [d.id, d.data()]));
  } catch (err) {
    $('plpRows').innerHTML = `<tr><td colspan="5" class="note--error">Could not load employees: ${esc(err.message)}</td></tr>`;
    reportError(err, 'Planner setup');
    return;
  }
  $('plpRows').innerHTML = PLP.people.map(p => {
    const access = (PLP.profiles[p.userId] && PLP.profiles[p.userId].plannerAccess) || 'none';
    const admin = PLP.profiles[p.userId] && PLP.profiles[p.userId].role === 'admin';
    return `
    <tr data-id="${esc(p.id)}">
      <td><b>${esc(p.displayName)}</b>${admin ? ' <span class="pill admin">admin</span>' : ''}</td>
      <td>${esc(p.team)}</td>
      <td class="chk"><input type="checkbox" data-pl="listed"${p.plannerListed ? ' checked' : ''} aria-label="${esc(p.displayName)} is a row on the planner"></td>
      <td class="chk"><input class="cell num" type="number" min="1" step="1" data-pl="order" value="${p.plannerListed && p.plannerOrder < 9999 ? p.plannerOrder : ''}" aria-label="Row order"></td>
      <td>
        <select class="cell" data-pl="access" aria-label="Planner access for ${esc(p.displayName)}"${p.userId && !admin ? '' : ' disabled'}>
          <option value="none"${access === 'none' ? ' selected' : ''}>No access</option>
          <option value="view"${access === 'view' ? ' selected' : ''}>View</option>
          <option value="edit"${access === 'edit' ? ' selected' : ''}>View and edit</option>
        </select>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">No employees found.</td></tr>';
  const n = PLP.people.filter(p => p.plannerListed).length;
  $('plpCount').textContent = `${n} of ${PLP.people.length} employees are rows on the planner`;
}

// The planner's row list lives in settings/planner so people who can view the planner can read it
async function plSaveRoster() {
  const rows = PLP.people.filter(p => p.plannerListed)
    .map(p => ({ id: p.id, name: p.displayName, team: p.team, userId: p.userId || '', order: p.plannerOrder }))
    .sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name));
  await db.doc('settings/planner').set({ rows, updatedAt: TS() });
}

async function plpOnChange(ev) {
  const el = ev.target.closest('[data-pl]');
  const tr = ev.target.closest('tr[data-id]');
  if (!el || !tr) return;
  const p = PLP.people.find(x => x.id === tr.dataset.id);
  try {
    if (el.dataset.pl === 'listed') {
      p.plannerListed = el.checked;
      await db.collection('employees').doc(p.id).update({ plannerListed: el.checked });
      await plSaveRoster();
    } else if (el.dataset.pl === 'order') {
      p.plannerOrder = el.value === '' ? 9999 : Math.max(1, Math.round(Number(el.value)));
      await db.collection('employees').doc(p.id).update({ plannerOrder: p.plannerOrder });
      await plSaveRoster();
    } else if (el.dataset.pl === 'access') {
      await db.collection('profiles').doc(p.userId).update({ plannerAccess: el.value });
      PLP.profiles[p.userId] = { ...(PLP.profiles[p.userId] || {}), plannerAccess: el.value };
    }
    say('plpNote', 'Saved.', 'ok');
    const n = PLP.people.filter(x => x.plannerListed).length;
    $('plpCount').textContent = `${n} of ${PLP.people.length} employees are rows on the planner`;
  } catch (err) { say('plpNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Planner setup'); }
}

async function plSetAllListed(on) {
  try {
    for (let i = 0; i < PLP.people.length; i += 400) {
      const batch = db.batch();
      PLP.people.slice(i, i + 400).forEach(p => { p.plannerListed = on; batch.update(db.collection('employees').doc(p.id), { plannerListed: on }); });
      await batch.commit();
    }
    await plSaveRoster();
    await plpRender();
    say('plpNote', on ? 'Everyone is now a row on the planner.' : 'The planner has no rows now.', 'ok');
  } catch (err) { say('plpNote', 'Could not save: ' + (err.code || err.message), 'error'); }
}

async function plGrantView() {
  const targets = PLP.people.filter(p => p.plannerListed && p.userId && !(PLP.profiles[p.userId] && PLP.profiles[p.userId].role === 'admin')
    && !['view', 'edit'].includes((PLP.profiles[p.userId] || {}).plannerAccess));
  if (!targets.length) return say('plpNote', 'Everyone on the planner already has access.', 'ok');
  if (!confirm(`Give ${targets.length} people on the planner View access?`)) return;
  try {
    const batch = db.batch();
    targets.forEach(p => batch.update(db.collection('profiles').doc(p.userId), { plannerAccess: 'view' }));
    await batch.commit();
    await plpRender();
    say('plpNote', `${targets.length} people can now view the planner.`, 'ok');
  } catch (err) { say('plpNote', 'Could not save: ' + (err.code || err.message), 'error'); }
}

/* ---- import from the Excel planner ---- */

const PL_ALIASES = { 'tom sweller': 'tom sewell', 'dan watts': 'daniel watt', 'dan watt': 'daniel watt' };
const plKey = n => { const k = String(n).replace(/\s+/g, ' ').trim().toLowerCase(); return PL_ALIASES[k] || k; };

function plLoadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('Could not load ' + src + ' – upload it next to app.js.'));
    document.head.appendChild(el);
  });
}

async function plImport() {
  const btn = document.querySelector('[data-action="pl-import"]');
  const from = $('importFrom').value;
  if (!confirm('Import the weekly planner from the Excel file?\n\nThis fills in the planner weeks from the chosen date and makes the people on the latest Excel sheet rows on the planner. Cells you have already typed on the site for those weeks are overwritten by the Excel values.')) return;
  btn.disabled = true;
  $('plImportLog').innerHTML = '';
  const log = (t, cls) => { const li = document.createElement('li'); li.textContent = t; if (cls) li.className = cls; $('plImportLog').appendChild(li); };
  try {
    log('Loading the Excel data…');
    if (!window.PLANNER_SEED) await plLoadScript('assets/planner-seed.js?v=' + APP_VERSION);
    const seed = window.PLANNER_SEED;

    const es = await db.collection('employees').get();
    const byKey = {};
    es.docs.map(d => normEmp(d.id, d.data())).filter(x => x.hasName).forEach(e => { byKey[plKey(e.displayName)] = e; });

    // 1. Rows on the planner, in the order of the latest sheet
    const listed = []; const missing = [];
    seed.order.forEach((name, i) => { const e = byKey[plKey(name)]; if (e) listed.push({ e, order: i + 1 }); else missing.push(name); });
    const b0 = db.batch();
    listed.forEach(x => b0.update(db.collection('employees').doc(x.e.id), { plannerListed: true, plannerOrder: x.order }));
    await b0.commit();
    log(`✓ ${listed.length} people set as rows on the planner` + (missing.length ? ` (not found in the employee list: ${missing.join(', ')})` : ''));

    // 2. Weeks
    const weeks = Object.keys(seed.weeks).filter(w => from === 'all' || w >= from);
    let writes = 0, skippedNames = new Set(), batch = db.batch(), inBatch = 0;
    for (const ws of weeks) {
      for (const [name, cells] of Object.entries(seed.weeks[ws])) {
        const e = byKey[plKey(name)];
        if (!e) { skippedNames.add(name); continue; }
        const days = {};
        weekDates(ws).forEach((d, i) => { const job = cells[i * 2], site = cells[i * 2 + 1]; if (job || site) days[d] = { job, site }; });
        if (!Object.keys(days).length) continue;
        batch.set(db.collection('plannerRows').doc(`${ws}_${e.id}`), { weekStart: ws, employeeId: e.id, userId: e.userId || '', days, updatedAt: TS() }, { merge: true });
        writes++; inBatch++;
        if (inBatch >= 400) { await batch.commit(); batch = db.batch(); inBatch = 0; log(`… ${writes} rows written`); }
      }
    }
    if (inBatch) await batch.commit();
    log(`✓ ${weeks.length} weeks imported (${writes} rows)`);
    if (skippedNames.size) log(`Skipped rows for people who are not in the employee list: ${[...skippedNames].join(', ')}`, 'skip');

    // 3. Row list for people who can view the planner
    await plpRender();
    await plSaveRoster();
    log('✓ Planner row list saved. Now choose who can view or edit the planner in the table above.', 'done');
  } catch (err) {
    log('✗ ' + (err.code || '') + ' ' + err.message, 'err');
    reportError(err, 'Planner import');
  } finally { btn.disabled = false; }
}

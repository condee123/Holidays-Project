/* ==========================================================================
   Check hours (version 47)
   For the chosen week, compares each person's clock card with their timesheet.
   Clock cards decide pay, timesheets decide job costs in FileMaker, so the two should agree.
   Both are raw times (no lunch taken off), so they can be compared directly.
   Shown to administrators and to people given "Can check hours" on the Permissions page. Read only.
   Loads after timesheet.js and reuses its helpers.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'hours-check.html': 'ts-check', 'clock-check.html': 'ck-check' });

const HC_TOLERANCE = 0.25;     // hours: differences up to this are treated as the same
const HC = { ws: '', rows: [], onlyDiff: false };

// "0702", "702", "7:02", "7.02", "7" all mean 07:02 / 07:00 (the same reading as the clock cards). Minutes, or null.
function hcParse(v) {
  if (v === null || v === undefined) return null;
  let s = String(v).trim();
  if (!s) return null;
  let h, m;
  if (/[:.]/.test(s)) { const [a, b = '0'] = s.split(/[:.]/); h = parseInt(a, 10); m = parseInt(b, 10); }
  else {
    s = s.replace(/\D/g, '');
    if (!s) return null;
    if (s.length <= 2) { h = parseInt(s, 10); m = 0; } else { h = parseInt(s.slice(0, s.length - 2), 10); m = parseInt(s.slice(-2), 10); }
  }
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? h * 60 + m : null;
}
const hcR = n => Math.round(n * 100) / 100;

// Raw hours on a clock card for each date: { 'yyyy-mm-dd': hours }
function hcClockDays(card) {
  const out = {};
  Object.keys(card.days || {}).forEach(date => {
    let mins = 0;
    ((card.days[date] && card.days[date].p) || []).forEach(x => {
      const a = hcParse(Array.isArray(x) ? x[0] : x && x.i), b = hcParse(Array.isArray(x) ? x[1] : x && x.o);
      if (a === null || b === null) return;
      mins += b > a ? b - a : b + 1440 - a;
    });
    if (mins) out[date] = mins / 60;
  });
  return out;
}

// Hours on a timesheet for each date (every job, workshop included)
function hcSheetDays(sheet) {
  const out = {};
  const days = normDays(sheet.days, sheet.weekStart);
  Object.keys(days).forEach(date => {
    const h = days[date].jobs.filter(jobHasData).reduce((t, j) => t + jobHours(j), 0);
    if (h) out[date] = h;
  });
  return out;
}

// The comparison for one person. card / sheet may be null.
function hcCompare(card, sheet) {
  const c = card ? hcClockDays(card) : {}, t = sheet ? hcSheetDays(sheet) : {};
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const clock = hcR(sum(c)), jobs = hcR(sum(t));
  const diff = hcR(jobs - clock);
  const dates = Array.from(new Set([...Object.keys(c), ...Object.keys(t)])).sort();
  const days = dates.map(d => ({ date: d, clock: hcR(c[d] || 0), jobs: hcR(t[d] || 0) })).filter(x => Math.abs(x.jobs - x.clock) > HC_TOLERANCE);
  let status, kind;
  const submitted = sheet && ['submitted', 'in_review', 'approved'].includes(sheet.status);
  if (!card && !sheet) { status = 'Nothing entered yet'; kind = 'bad'; }
  else if (!card) { status = 'No clock card yet'; kind = 'bad'; }
  else if (!sheet || !jobs) { status = 'No timesheet yet'; kind = 'bad'; }
  else if (Math.abs(diff) <= HC_TOLERANCE && !days.length) { status = submitted ? 'Matches' : 'Matches (timesheet not submitted yet)'; kind = submitted ? 'ok' : 'warn'; }
  else if (Math.abs(diff) <= HC_TOLERANCE) { status = 'Matches over the week, but some days differ'; kind = 'warn'; }
  else if (diff < 0) { status = `${hcR(-diff)} h on jobs is missing`; kind = 'bad'; }
  else { status = `${hcR(diff)} h more on jobs than clocked`; kind = 'bad'; }
  return { clock, jobs, diff, days, status, kind, submitted };
}

async function initHoursCheck() {
  const s = await guard({ hoursCheck: true });
  if (!s) return;
  WK.onWeek = hcLoadWeek;
  $('hcOnly').onchange = () => { HC.onlyDiff = $('hcOnly').checked; hcPaint(); };
  await hcLoadWeek();
}

async function hcLoadWeek() {
  const ws = HC.ws = WK.weekStart;
  const info = weekInfo(ws, await getTsSettings());
  $('weekTitle').textContent = `Week ${info.weekNo} · ${dateGB(ws)} – ${dateGB(addDays(ws, 6))}`;
  $('weekSub').textContent = `Tax year ${info.label}`;
  say('hcMsg', '');
  try {
    const [es, ts, cs] = await Promise.all([
      db.collection('employees').get(),
      db.collection('timesheets').where('weekStart', '==', ws).get(),
      db.collection('clockCards').where('weekStart', '==', ws).get()
    ]);
    const sheets = Object.fromEntries(ts.docs.map(d => [d.data().userId, d.data()]));
    const cards = Object.fromEntries(cs.docs.map(d => [d.data().employeeId, d.data()]));
    HC.rows = es.docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName && e.timesheetRequired).sort(byName)
      .map(e => ({ e, card: cards[e.id] || null, sheet: sheets[e.userId] || null, ...hcCompare(cards[e.id] || null, sheets[e.userId] || null) }));
  } catch (err) { say('hcMsg', 'Could not load this week: ' + (err.code || err.message), 'error'); reportError(err, 'Check hours'); return; }
  hcPaint();
}

function hcPaint() {
  const rows = HC.rows.filter(r => !HC.onlyDiff || r.kind !== 'ok');
  const bad = HC.rows.filter(r => r.kind === 'bad').length, warn = HC.rows.filter(r => r.kind === 'warn').length, ok = HC.rows.filter(r => r.kind === 'ok').length;
  $('hcSummary').innerHTML = `<span>${ok} match</span> <span>${warn} to look at</span> <span>${bad} need attention</span>`;
  $('hcRows').innerHTML = rows.map(r => `
    <tr class="hc-${r.kind}">
      <td data-label="Name"><b>${esc(r.e.displayName)}</b><br><small>${esc(r.e.team)}</small></td>
      <td class="num" data-label="Clock card">${r.card ? fmtH(r.clock) + ' h' : '–'}${r.card ? `<br><small>${esc(r.card.status || '')}</small>` : ''}</td>
      <td class="num" data-label="Timesheet">${r.sheet ? fmtH(r.jobs) + ' h' : '–'}${r.sheet ? `<br><small>${esc(({ submitted: 'submitted', in_review: 'in review', approved: 'approved', draft: 'not submitted' })[r.sheet.status] || r.sheet.status || '')}</small>` : ''}</td>
      <td class="num" data-label="Difference">${r.card && r.sheet ? (r.diff > 0 ? '+' : '') + fmtH(r.diff) + ' h' : '–'}</td>
      <td data-label="Check"><span class="hc-flag hc-flag--${r.kind}">${esc(r.status)}</span></td>
      <td data-label="Days that differ">${r.days.length ? r.days.map(d => `${esc(dayName(d.date).slice(0, 3))} ${esc(dateGB(d.date).replace(/ \d{4}$/, ''))}: clock ${fmtH(d.clock)} h, jobs ${fmtH(d.jobs)} h`).join('<br>') : '<small>–</small>'}</td>
    </tr>`).join('') || `<tr><td colspan="6" class="empty">${HC.rows.length ? 'Everything matches this week.' : 'Nobody is set to fill in a timesheet.'}</td></tr>`;
}

Object.assign(INIT, { 'ts-check': initHoursCheck, 'ck-check': initHoursCheck });

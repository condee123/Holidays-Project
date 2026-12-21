/* ==========================================================================
   Export for FileMaker (version 45)

   Turns timesheets into a file that FileMaker can import into the job book time table: one line per
   job on each day. Used by the "Export for FileMaker" card on Review timesheets and by the sample-data
   test page (timesheet-export-test.html), so both go through exactly the same code.

   An entry is { employee, weekStart, days } where days is the timesheet's days object.
   Loads after timesheet.js and reuses its helpers.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'timesheet-export-test.html': 'ts-export-test', 'filemaker-export.html': 'ts-fm' });

// The columns FileMaker's Time Log table needs. The three rates are typed at the top of the export page and repeated on every line,
// because FileMaker does not keep them. Everything else (Total Hours, costs) is calculated inside FileMaker.
const TSX_COLUMNS = [
  ['Employee', r => r.employee],
  ['Job Number', r => r.jobNo],
  ['Date', r => r.date],
  ['Single Time Hours', r => r.single],
  ['Time & Half Hours', r => r.half],
  ['Double Time Hours', r => r.double],
  ['1x Rate', r => r.rate1],
  ['1.5x Rate', r => r.rate15],
  ['2x Rate', r => r.rate2]
];

const tsxDate = d => { const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y}`; };   // 23/12/2026, the same as the FileMaker export
const tsxNum = n => (n > 0 ? String(Math.round(n * 100) / 100) : '');

// Lines for the export. Returns { rows, skipped: [text], timesheets }.
// onlyApproved: leave out jobs that have not been ticked as approved.
function tsxBuild(entries, onlyApproved, rates) {
  const items = [];
  const skipped = [];
  entries.forEach(en => {
    const sp = en.split;
    if (!sp || (sp.status !== 'ready' && sp.status !== 'exported')) {
      if (Object.values(normDays(en.days, en.weekStart)).some(d => d.jobs.some(jobHasData))) skipped.push(`${en.employee}, week of ${tsxDate(en.weekStart)}: hours not split and marked ready yet`);
      return;
    }
    const days = normDays(en.days, en.weekStart);
    Object.keys(days).sort().forEach(date => {
      days[date].jobs.forEach((j, i) => {
        if (!jobHasData(j)) return;
        const label = `${en.employee}, ${tsxDate(date)}${j.jobNo ? ', job ' + j.jobNo : j.workshop ? ', workshop' : ''}`;
        if (onlyApproved && !j.approved) { skipped.push(`${label}: not approved yet`); return; }
        if (j.workshop || !j.jobNo) { skipped.push(`${label}: no job number`); return; }
        if (!j.from || !j.to) { skipped.push(`${label}: start or finish time missing`); return; }
        const l = sp.lines && sp.lines[date + '_' + i];
        if (!l || String(l.jobNo) !== String(j.jobNo) || Math.abs(l.hours - jobHours(j)) > 0.005) { skipped.push(`${label}: timesheet changed after the hours were split`); return; }
        items.push({ employee: en.employee, date, jobNo: j.jobNo, single: l.single, half: l.half, double: l.double, uid: en.userId, week: en.weekStart });
      });
    });
  });
  return tsxFinish(items, skipped, entries.length, rates);
}

// items: { employee, date (yyyy-mm-dd), jobNo, single, half, double }. rates: { r1, r15, r2 } as text, from tsxRates().
function tsxFinish(items, skipped, timesheets, rates) {
  const rt = rates || {};
  const rows = items.map(i => ({ rate1: rt.r1 || '', rate15: rt.r15 || '', rate2: rt.r2 || '',
    employee: i.employee, jobNo: String(i.jobNo).trim(), date: tsxDate(i.date),
    single: tsxNum(i.single), half: tsxNum(i.half), double: tsxNum(i.double), _uid: i.uid, _week: i.week, _sort: i.date + '|' + i.employee + '|' + i.jobNo
  }));
  rows.sort((a, b) => a._sort.localeCompare(b._sort));
  return { rows, skipped, timesheets };
}

// The text of the file. format 'csv' (comma separated) or 'tab' (tab separated, like the FileMaker export you sent).
function tsxText(rows, format) {
  const tab = format === 'tab';
  const cell = v => {
    v = String(v == null ? '' : v);
    if (tab) return v.replace(/[\t\r\n]+/g, ' ');
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const sep = tab ? '\t' : ',';
  const lines = [TSX_COLUMNS.map(c => cell(c[0])).join(sep)].concat(rows.map(r => TSX_COLUMNS.map(c => cell(c[1](r))).join(sep)));
  return lines.join('\r\n') + '\r\n';
}

function tsxDownload(text, format, name) {
  const ext = format === 'tab' ? 'txt' : 'csv';
  const blob = new Blob(['\uFEFF', text], { type: format === 'tab' ? 'text/plain;charset=utf-8' : 'text/csv;charset=utf-8' });   // the BOM makes Excel and FileMaker read accents and £ correctly
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.${ext}`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

const tsxSkipText = skipped => skipped.length
  ? `${skipped.length} line${skipped.length === 1 ? ' was' : 's were'} left out: ${skipped.slice(0, 6).map(esc).join('; ')}${skipped.length > 6 ? '; and ' + (skipped.length - 6) + ' more' : ''}.`
  : '';

/* ---------- The rates (1x, 1.5x, 2x) typed at the top of both export pages ---------- */

const TSX_RATE_KEY = 'fmRate1x';
const tsxMoney = n => (Number.isFinite(n) && n > 0 ? (Math.round(n * 100) / 100).toFixed(2) : '');

// The three rates as text for the file, or null if the 1x rate is missing
function tsxRates() {
  const r = id => $(id) ? $(id).value.trim() : '';
  const r1 = parseFloat(r('fmRate1')), r15 = parseFloat(r('fmRate15')), r2 = parseFloat(r('fmRate2'));
  if (!(r1 > 0)) return null;
  return { r1: tsxMoney(r1), r15: tsxMoney(r15 > 0 ? r15 : r1 * 1.5), r2: tsxMoney(r2 > 0 ? r2 : r1 * 2) };
}

// 1.5x and 2x fill in from the 1x rate whenever it changes; they can still be typed over afterwards.
function tsxWireRates(onChange) {
  if (!$('fmRate1')) return;
  try { const saved = localStorage.getItem(TSX_RATE_KEY); if (saved && !$('fmRate1').value) { $('fmRate1').value = saved; $('fmRate15').value = tsxMoney(parseFloat(saved) * 1.5); $('fmRate2').value = tsxMoney(parseFloat(saved) * 2); } } catch (_) { /* storage not available */ }
  $('fmRate1').addEventListener('input', () => {
    const v = parseFloat($('fmRate1').value);
    $('fmRate15').value = v > 0 ? tsxMoney(v * 1.5) : '';
    $('fmRate2').value = v > 0 ? tsxMoney(v * 2) : '';
    try { if (v > 0) localStorage.setItem(TSX_RATE_KEY, String(v)); } catch (_) { /* ignore */ }
    onChange();
  });
  $('fmRate15').addEventListener('input', onChange);
  $('fmRate2').addEventListener('input', onChange);
}

/* ---------- The Export to FileMaker page ---------- */

const FM = { out: null, entries: [], from: '', to: '' };

async function initFmExport() {
  const s = await guard({ tsEditor: true });
  if (!s) return;
  $('fmFrom').value = WK.weekStart;
  $('fmTo').value = addDays(WK.weekStart, 6);
  tsxWireRates(fmPaint);
  ['fmFrom', 'fmTo', 'fmApproved'].forEach(id => { $(id).onchange = fmLoad; });
  $('fmFormat').onchange = fmPaint;
  await fmLoad();
}

async function fmLoad() {
  const from = $('fmFrom').value ? mondayOf($('fmFrom').value) : '', to = $('fmTo').value;
  if (!from || !to || to < from) { say('fmNote', 'Choose a start date and an end date that is the same or later.', 'error'); return; }
  FM.from = from; FM.to = to;
  say('fmNote', 'Collecting the timesheets…');
  try {
    const [ts, es, sp] = await Promise.all([
      db.collection('timesheets').where('weekStart', '>=', from).where('weekStart', '<=', to).get(),
      db.collection('employees').get(),
      db.collection('hoursSplit').where('weekStart', '>=', from).where('weekStart', '<=', to).get()
    ]);
    const splits = {};
    sp.docs.forEach(d => { splits[d.id] = d.data(); });
    const names = {};
    es.docs.forEach(d => { const e = normEmp(d.id, d.data()); if (e.userId) names[e.userId] = e.displayName; });
    FM.entries = ts.docs.map(d => d.data()).map(t => ({ employee: names[t.userId] || 'Unknown', weekStart: t.weekStart, days: t.days, split: splits[t.userId + '_' + t.weekStart] || null, userId: t.userId }));
    fmPaint();
  } catch (err) { say('fmNote', 'Could not load the timesheets: ' + (err.code || err.message), 'error'); reportError(err, 'FileMaker export'); }
}

// Builds the lines exactly as they will be exported and shows them
function fmPaint() {
  const out = FM.out = tsxBuild(FM.entries, $('fmApproved').checked, tsxRates());
  $('fmHead').innerHTML = TSX_COLUMNS.map(c => `<th scope="col"${/Hours|Rate/.test(c[0]) ? ' class="num"' : ''}>${esc(c[0])}</th>`).join('');
  $('fmOut').innerHTML = out.rows.map(r => `<tr>${TSX_COLUMNS.map(c => `<td${/Hours|Rate/.test(c[0]) ? ' class="num"' : ''} data-label="${esc(c[0])}">${esc(c[1](r))}</td>`).join('')}</tr>`).join('')
    || `<tr><td colspan="${TSX_COLUMNS.length}" class="empty">Nothing to export for these dates yet. Weeks must be split and marked ready on the Hours split page.</td></tr>`;
  const tot = out.rows.reduce((t, r) => [t[0] + (parseFloat(r.single) || 0), t[1] + (parseFloat(r.half) || 0), t[2] + (parseFloat(r.double) || 0)], [0, 0, 0]);
  $('fmTotals').textContent = out.rows.length ? `${out.rows.length} line${out.rows.length === 1 ? '' : 's'} from ${new Set(out.rows.map(r => r._uid + r._week)).size} timesheet${new Set(out.rows.map(r => r._uid + r._week)).size === 1 ? '' : 's'}: ${hoursText(tot[0])} at 1x, ${hoursText(tot[1])} at 1.5x, ${hoursText(tot[2])} at 2x.` : '';
  say('fmNote', tsxSkipText(out.skipped), out.skipped.length ? 'error' : '');
}
const hoursText = n => (Math.round(n * 100) / 100) + ' h';

async function tsxExport() {
  if (!FM.out) return;
  const rates = tsxRates();
  if (!rates) return say('fmNote', 'Type the 1x rate at the top first. The rates are exported with every line.', 'error');
  const out = FM.out, fmt = $('fmFormat').value;
  if (!out.rows.length) return say('fmNote', `Nothing to export: ${out.timesheets} timesheet${out.timesheets === 1 ? '' : 's'} found for these dates but no lines qualify. ${tsxSkipText(out.skipped)}`, 'error');
  try {
    tsxDownload(tsxText(out.rows, fmt), fmt, `FileMaker export ${FM.from} to ${FM.to}`);
    let marked = 0;
    if ($('fmMark').checked) {
      const used = new Set(out.rows.map(r => r._uid + '_' + r._week));
      const batch = db.batch();
      FM.entries.forEach(en => { const id = en.userId + '_' + en.weekStart; if (used.has(id) && en.split && en.split.status === 'ready') { batch.update(db.collection('hoursSplit').doc(id), { status: 'exported', exportedAt: TS() }); marked++; } });
      if (marked) await batch.commit();
    }
    say('fmNote', `Downloaded ${out.rows.length} line${out.rows.length === 1 ? '' : 's'}.${marked ? ' ' + marked + ' week' + (marked === 1 ? '' : 's') + ' marked as exported.' : ''}`, 'ok');
    if (marked) await fmLoad();
  } catch (err) { say('fmNote', 'Could not export: ' + (err.code || err.message), 'error'); reportError(err, 'FileMaker export'); }
}

ACTIONS['tsx-export'] = tsxExport;
Object.assign(INIT, { 'ts-fm': initFmExport });

/* ---------- The test page: type the FileMaker columns directly ---------- */

const TSX = { rows: [], names: [] };
const tsxBlank = () => ({ employee: '', jobNo: '', date: '', single: '', half: '', double: '' });

function tsxExamples() {
  const mon = mondayOf(iso(new Date())), n = TSX.names;
  const a = n[0] || 'Sample Person One', b = n[1] || 'Sample Person Two';
  const R = o => ({ ...tsxBlank(), ...o });
  return [
    R({ employee: a, jobNo: '68039', date: mon, single: '8.5' }),
    R({ employee: a, jobNo: '67990', date: addDays(mon, 1), single: '7.5', half: '1' }),
    R({ employee: b, jobNo: '68102', date: addDays(mon, 2), single: '8', half: '2', double: '1.5' }),
    R({ employee: b, jobNo: '68102', date: addDays(mon, 5), double: '4' }),
    R({ employee: b, jobNo: '', date: addDays(mon, 4), single: '2' }),
    R({ employee: b, jobNo: '68150', date: addDays(mon, 4) })
  ];
}

function tsxRowHtml(r, i) {
  const t = (f, type, w, extra) => `<td data-label="${f}"><input type="${type || 'text'}" data-f="${f}" value="${esc(r[f])}" ${w ? `style="min-width:${w}"` : ''} ${extra || ''} aria-label="${f} line ${i + 1}"></td>`;
  return `<tr data-i="${i}">${t('employee', 'text', '10em', 'list="tsxNames"')}${t('jobNo', 'text', '6em')}${t('date', 'date')}${t('single', 'number', '6em', 'min="0" step="0.25"')}${t('half', 'number', '6em', 'min="0" step="0.25"')}${t('double', 'number', '6em', 'min="0" step="0.25"')}
    <td><button type="button" class="small red" data-action="tsx-del" data-i="${i}" aria-label="Remove line ${i + 1}">Remove</button></td></tr>`;
}

function tsxPaintRows() {
  $('tsxRows').innerHTML = TSX.rows.map(tsxRowHtml).join('') || '<tr><td colspan="7" class="empty">No lines. Add one, or fill with example data.</td></tr>';
  tsxPreview();
}

function tsxPreview() {
  const items = [], skipped = [];
  TSX.rows.forEach(r => {
    const label = `${r.employee || '(no name)'}, ${/^\d{4}-\d{2}-\d{2}$/.test(r.date) ? tsxDate(r.date) : 'no date'}${r.jobNo ? ', job ' + r.jobNo : ''}`;
    const n = f => Math.max(0, parseFloat(r[f]) || 0);
    if (!r.employee.trim()) return skipped.push(`${label}: no employee`);
    if (!String(r.jobNo).trim()) return skipped.push(`${label}: no job number`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return skipped.push(`${label}: no date`);
    if (!n('single') && !n('half') && !n('double')) return skipped.push(`${label}: no hours`);
    items.push({ employee: r.employee.trim(), date: r.date, jobNo: r.jobNo, single: n('single'), half: n('half'), double: n('double') });
  });
  const out = tsxFinish(items, skipped, TSX.rows.length, tsxRates());
  const fmt = $('tsxFormat').value;
  TSX.out = out; TSX.text = tsxText(out.rows, fmt);
  $('tsxHead').innerHTML = TSX_COLUMNS.map(c => `<th scope="col">${esc(c[0])}</th>`).join('');
  $('tsxOut').innerHTML = out.rows.map(r => `<tr>${TSX_COLUMNS.map(c => `<td>${esc(c[1](r))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${TSX_COLUMNS.length}" class="empty">No lines qualify yet.</td></tr>`;
  $('tsxRaw').textContent = TSX.text;
  say('tsxNote', out.rows.length ? `${out.rows.length} line${out.rows.length === 1 ? '' : 's'} would be exported. ${tsxSkipText(out.skipped)}` : tsxSkipText(out.skipped) || 'Add some lines above.', out.skipped.length ? '' : 'ok');
}

async function initTsxTest() {
  const s = await guard({ tsEditor: true });
  if (!s) return;
  try {
    const es = await db.collection('employees').get();
    TSX.names = es.docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName && e.timesheetRequired).sort(byName).map(e => e.displayName);
    $('tsxNames').innerHTML = TSX.names.map(n => `<option value="${esc(n)}">`).join('');
  } catch (_) { /* names are only a convenience for the drop-down */ }
  TSX.rows = tsxExamples();
  tsxPaintRows();
  const onEdit = ev => {
    const el = ev.target.closest('[data-f]');
    if (!el) return;
    TSX.rows[Number(el.closest('tr').dataset.i)][el.dataset.f] = el.value;
    tsxPreview();
  };
  $('tsxRows').addEventListener('input', onEdit);
  $('tsxRows').addEventListener('change', onEdit);
  $('tsxFormat').onchange = tsxPreview;
  tsxWireRates(tsxPreview);
}

Object.assign(INIT, { 'ts-export-test': initTsxTest });
Object.assign(ACTIONS, {
  'tsx-add': () => { const last = TSX.rows[TSX.rows.length - 1]; TSX.rows.push({ ...tsxBlank(), employee: last ? last.employee : '', date: last ? last.date : mondayOf(iso(new Date())) }); tsxPaintRows(); },
  'tsx-del': el => { TSX.rows.splice(Number(el.dataset.i), 1); tsxPaintRows(); },
  'tsx-examples': () => { TSX.rows = tsxExamples(); tsxPaintRows(); },
  'tsx-clear': () => { TSX.rows = []; tsxPaintRows(); },
  'tsx-download': () => {
    if (!TSX.out || !TSX.out.rows.length) return say('tsxNote', 'There is nothing to download yet.', 'error');
    tsxDownload(TSX.text, $('tsxFormat').value, 'FileMaker export test');
  }
});

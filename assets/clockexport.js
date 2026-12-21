/* ==========================================================================
   Export for Sage Payroll 50 (version 50)
   One line per employee for the chosen period: name and hours at 1x, 1.5x and 2x, added up from the APPROVED clock cards.
   A manual change made on a clock card (the red override) is the figure used. Loads after clock.js.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'clock-export.html': 'ck-export' });
Object.assign(INIT, { 'ck-export': initSageExport });

const SG = { rows: [], notApproved: [], cards: 0 };
const SG_COLUMNS = [['Employee', r => r.name], ['1x Hours', r => r.x1], ['1.5x Hours', r => r.x15], ['2x Hours', r => r.x2]];
const sgNum = n => String(Math.round((Number(n) || 0) * 100) / 100);

async function initSageExport() {
  const s = await guard({ payroll: true });
  if (!s) return;
  await ckTeams();
  // Payroll is run on the Wednesday after, so start with last week
  const last = addDays(mondayOf(iso(new Date())), -7);
  $('sgFrom').value = last;
  $('sgTo').value = addDays(last, 6);
  ['sgFrom', 'sgTo'].forEach(id => { $(id).onchange = sgLoad; });
  $('sgPay').onchange = sgPaint;
  $('sgFormat').onchange = sgPaint;
  await sgLoad();
}

async function sgLoad() {
  const from = $('sgFrom').value ? mondayOf($('sgFrom').value) : '', to = $('sgTo').value;
  if (!from || !to || to < from) return say('sgNote', 'Choose a start date and an end date that is the same or later.', 'error');
  say('sgNote', 'Collecting the clock cards…');
  try {
    const cs = await db.collection('clockCards').where('weekStart', '>=', from).where('weekStart', '<=', to).get();
    SG.cards = cs.docs.map(d => d.data());
    SG.from = from; SG.to = to;
    sgPaint();
  } catch (err) { say('sgNote', 'Could not load the clock cards: ' + (err.code || err.message), 'error'); reportError(err, 'Sage export'); }
}

// The hours that count for a card: a manual change wins over the calculated figure
const sgHours = (c, k) => { const o = c.override && c.override[k]; return o !== undefined && o !== null && o !== '' ? Number(o) || 0 : Number(c.calc && c.calc[k]) || 0; };

function sgPaint() {
  const pay = $('sgPay').value;
  const inGroup = c => pay === 'all' || teamOf(c.team).pay === pay;
  const approved = SG.cards.filter(c => c.status === 'approved' && inGroup(c));
  const waiting = SG.cards.filter(c => c.status !== 'approved' && inGroup(c) && c.calc);
  const by = {};
  approved.forEach(c => {
    const k = c.employeeId;
    const r = by[k] = by[k] || { name: c.employeeName || 'Unknown', x1: 0, x15: 0, x2: 0, weeks: 0 };
    r.x1 += sgHours(c, 'x1'); r.x15 += sgHours(c, 'x15'); r.x2 += sgHours(c, 'x2'); r.weeks++;
  });
  SG.rows = Object.values(by).map(r => ({ ...r, x1: sgNum(r.x1), x15: sgNum(r.x15), x2: sgNum(r.x2) })).sort((a, b) => a.name.localeCompare(b.name));
  SG.notApproved = waiting.map(c => `${c.employeeName || 'Unknown'}, week of ${dateGB(c.weekStart)}`);
  $('sgHead').innerHTML = SG_COLUMNS.map((c, i) => `<th scope="col"${i ? ' class="num"' : ''}>${esc(c[0])}</th>`).join('');
  $('sgOut').innerHTML = SG.rows.map(r => `<tr>${SG_COLUMNS.map((c, i) => `<td${i ? ' class="num"' : ''} data-label="${esc(c[0])}">${esc(c[1](r))}</td>`).join('')}</tr>`).join('')
    || `<tr><td colspan="4" class="empty">No approved clock cards for these dates yet.</td></tr>`;
  const tot = SG.rows.reduce((t, r) => [t[0] + Number(r.x1), t[1] + Number(r.x15), t[2] + Number(r.x2)], [0, 0, 0]);
  $('sgTotals').textContent = SG.rows.length ? `${SG.rows.length} employee${SG.rows.length === 1 ? '' : 's'} from ${approved.length} approved clock card${approved.length === 1 ? '' : 's'}: ${sgNum(tot[0])} h at 1x, ${sgNum(tot[1])} h at 1.5x, ${sgNum(tot[2])} h at 2x.` : '';
  say('sgNote', waiting.length ? `${waiting.length} clock card${waiting.length === 1 ? ' is' : 's are'} not approved yet and left out: ${waiting.slice(0, 8).map(c => esc((c.employeeName || 'Unknown') + ', ' + dateGB(c.weekStart))).join('; ')}${waiting.length > 8 ? '; and ' + (waiting.length - 8) + ' more' : ''}.` : '', waiting.length ? 'error' : '');
}

function sgText(format) {
  const tab = format === 'tab';
  const cell = v => { v = String(v == null ? '' : v); if (tab) return v.replace(/[\t\r\n]+/g, ' '); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const sep = tab ? '\t' : ',';
  return [SG_COLUMNS.map(c => cell(c[0])).join(sep)].concat(SG.rows.map(r => SG_COLUMNS.map(c => cell(c[1](r))).join(sep))).join('\r\n') + '\r\n';
}

function sgExport() {
  if (!SG.rows.length) return say('sgNote', 'There is nothing to export for these dates yet.', 'error');
  const fmt = $('sgFormat').value;
  const blob = new Blob(['\uFEFF', sgText(fmt)], { type: fmt === 'tab' ? 'text/plain;charset=utf-8' : 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Sage payroll hours ${SG.from} to ${SG.to}.${fmt === 'tab' ? 'txt' : 'csv'}`;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  say('sgNote', `Downloaded ${SG.rows.length} line${SG.rows.length === 1 ? '' : 's'}.` + (SG.notApproved.length ? ` ${SG.notApproved.length} clock card${SG.notApproved.length === 1 ? ' was' : 's were'} not approved and left out.` : ''), 'ok');
}

ACTIONS['sg-export'] = sgExport;

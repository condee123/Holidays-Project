/* ==========================================================================
   Tool Requests – loads after app.js and reuses its helpers
   (db, guard, say, esc, iso, addDays, dateGB, ACTIONS, INIT, TS, reportError …)
   Collection: toolRequests
     kind: 'tool' (or missing) | 'workwear'; for workwear: size, colour (optional) and the item name is stored in `tool`
     allowance (workwear only): £ without VAT that the company pays; set by an admin, lowers what the employee pays back
     userId, employeeId, employeeName, tool, productCode, url,
     cost (what the admin agreed; starts as the requested price), weeks (same),
     requestedCost, requestedWeeks (what the employee asked for),
     status: 'submitted' | 'ordered' | 'declined',
     purchaseDate, firstPaymentDate (set by an admin when ordering), createdAt, orderedAt
   Nothing is stored about progress: how many weeks are left is worked out from today's date,
   so the figures update by themselves each week.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'tools.html': 'tl-mine', 'tools-admin.html': 'tl-admin' });
Object.assign(INIT, { 'tl-mine': initToolsMine, 'tl-admin': initToolsAdmin });
Object.assign(ACTIONS, {
  'tl-withdraw': el => tlWithdraw(el.dataset.id),
  'tl-save': el => tlSave(el.dataset.id, false),
  'tl-order': el => tlSave(el.dataset.id, true),
  'tl-decline': el => tlDecline(el.dataset.id),
  'tl-filter': el => { TL.filter = el.dataset.f; tlAdminDraw(); },
  'tl-kind': el => tlSetKind(el.dataset.kind)
});

const TL = { rows: [], filter: 'action', kind: 'tool' };
const TL_ESTIMATE = '* This field is an estimate and subject to change if incorrect value is entered in the tools value';

const VAT_RATE = 0.2;   // UK VAT; every price is stored and paid back WITHOUT VAT
const exVat = gross => round2(gross / (1 + VAT_RATE));
const gbp = n => '£' + (Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const toolWeekly = (cost, weeks) => (Number(weeks) > 0 ? round2(Number(cost) / Number(weeks)) : 0);
const dayNo = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };

// Where a request stands today. Payments fall due on the first payment date and every 7 days after it.
function toolState(r, today = iso(new Date())) {
  const full = Number(r.cost) || 0, weeks = Number(r.weeks) || 1;
  const allowance = r.kind === 'workwear' ? Math.min(full, Math.max(0, Number(r.allowance) || 0)) : 0;
  const cost = round2(full - allowance);   // what the employee pays back
  const weekly = toolWeekly(cost, weeks);
  const base = { weekly, cost, full, allowance, weeks, made: 0, left: cost, weeksLeft: weeks, next: '' };
  if (r.status === 'declined') return { ...base, key: 'declined', label: 'Declined', left: 0, weeksLeft: 0 };
  if (r.status !== 'ordered') return { ...base, key: 'submitted', label: 'Submitted' };
  let made = 0;
  if (r.firstPaymentDate) {
    const d = dayNo(today) - dayNo(r.firstPaymentDate);
    made = d < 0 ? 0 : Math.min(weeks, Math.floor(d / 7) + 1);
  }
  const paid = made >= weeks ? cost : round2(weekly * made);   // the last payment absorbs any rounding
  const left = round2(cost - paid);
  const weeksLeft = weeks - made;
  const next = r.firstPaymentDate && weeksLeft > 0 ? addDays(r.firstPaymentDate, made * 7) : '';
  if (weeksLeft <= 0) return { ...base, key: 'paid', label: 'Paid', made, left: 0, weeksLeft: 0 };
  return { ...base, key: 'ordered', label: 'Ordered', made, left, weeksLeft, next };
}
// The wording shown to an employee once workwear has been approved with a company allowance
const allowanceMsg = (r, st) => st.allowance > 0 && (st.key === 'ordered' || st.key === 'paid')
  ? `<small class="tl-allow tl-sub">Workwear allowance: the company is paying ${gbp(st.allowance)} towards this item, so you only pay back ${gbp(st.cost)}.</small>` : '';
const toolPill = st => `<span class="pill tl-${st.key}">${esc(st.label)}</span>`;
const toolLink = r => {
  const u = String(r.url || '');
  const safe = /^https?:\/\//i.test(u) ? u : '';
  const ww = r.kind === 'workwear';
  return `<b>${esc(r.tool)}</b>${r.productCode ? ` <small>${esc(r.productCode)}</small>` : ''}` +
    (ww ? `<small class="tl-sub">Workwear · Size ${esc(r.size || '–')}${r.colour ? ' · ' + esc(r.colour) : ''}</small>` : '') +
    (safe ? `<br><a href="${esc(safe)}" target="_blank" rel="noopener noreferrer" class="tl-link">Website link</a>` : '');
};
// Order the table: still being paid first, then waiting for an order, then paid, then declined
const TL_RANK = { ordered: 0, submitted: 1, paid: 2, declined: 3 };
const tlSort = (a, b) => (TL_RANK[a.st.key] - TL_RANK[b.st.key]) || String(b.r.createdAtISO || '').localeCompare(String(a.r.createdAtISO || ''));
const tlLoad = async q => (await q.get()).docs.map(d => ({ id: d.id, ...d.data() }));

/* ---------- Employee page ---------- */

async function initToolsMine() {
  const s = await guard();
  if (!s) return;
  const name = (s.emp && s.emp.displayName) || s.p.displayName || '';
  $('tlName').value = name;
  tlSetKind('tool');
  $('tlCost').oninput = $('tlWeeks').onchange = $('tlVat').onchange = tlEstimate;
  $('tlForm').onsubmit = ev => tlSubmit(ev, s, name);
  tlEstimate();
  await tlMineLoad(s);
}

// The price as typed, turned into the price without VAT (the amount that is paid back)
function tlNet() {
  const typed = parseFloat($('tlCost').value);
  if (!(typed > 0)) return 0;
  return $('tlVat').checked ? exVat(typed) : round2(typed);
}

// Switch the form between a tool request and a workwear request
function tlSetKind(kind) {
  TL.kind = kind === 'workwear' ? 'workwear' : 'tool';
  const ww = TL.kind === 'workwear';
  document.querySelectorAll('[data-action="tl-kind"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === TL.kind)));
  document.querySelectorAll('[data-for]').forEach(el => { el.hidden = el.dataset.for !== TL.kind; });
  $('tlToolLabel').textContent = ww ? 'Item of workwear' : 'Tool';
  $('tlFormTitle').textContent = ww ? 'Request workwear' : 'Request a tool';
  $('tlNote').textContent = '';
  tlEstimate();
}

function tlEstimate() {
  const net = tlNet(), weeks = parseInt($('tlWeeks').value, 10);
  $('tlCostLabel').textContent = $('tlVat').checked ? 'Cost with VAT (£)' : 'Cost without tax (£)';
  $('tlNetLine').hidden = !($('tlVat').checked && net > 0);
  $('tlNetLine').textContent = `Without VAT: ${gbp(net)} (this is the amount you pay back)`;
  $('tlWeekly').textContent = net > 0 && weeks > 0 ? gbp(toolWeekly(net, weeks)) + ' *' : '–';
}

async function tlSubmit(ev, s, name) {
  ev.preventDefault();
  const ww = TL.kind === 'workwear';
  const tool = $('tlTool').value.trim();
  const size = $('tlSize').value.trim(), colour = $('tlColour').value.trim();
  let url = $('tlUrl').value.trim();
  const withVat = $('tlVat').checked, typed = round2(parseFloat($('tlCost').value));
  const cost = tlNet();
  const weeks = parseInt($('tlWeeks').value, 10);
  if (!tool) return say('tlNote', ww ? 'Please say which item of workwear you need.' : 'Please say which tool you need.', 'error');
  if (ww && !size) return say('tlNote', 'Please enter the size.', 'error');
  if (!url) return say('tlNote', ww ? 'Please add a website link to the item.' : 'Please add a website link to the tool.', 'error');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!(cost > 0)) return say('tlNote', 'Please enter the cost of the item.', 'error');
  if (!(weeks >= 1 && weeks <= 10)) return say('tlNote', 'Choose between 1 and 10 weeks.', 'error');
  $('tlSubmit').disabled = true;
  try {
    await db.collection('toolRequests').add({
      userId: s.user.uid, employeeId: (s.emp && s.emp.id) || '', employeeName: name,
      kind: ww ? 'workwear' : 'tool', tool, url,
      ...(ww ? { size, colour } : { productCode: $('tlCode').value.trim() }),
      cost, weeks, requestedCost: cost, requestedWeeks: weeks, enteredWithVat: withVat, enteredAmount: typed,
      status: 'submitted', createdAt: TS(), createdAtISO: new Date().toISOString()
    });
    ['tlTool', 'tlCode', 'tlSize', 'tlColour', 'tlUrl', 'tlCost'].forEach(id => { $(id).value = ''; });
    $('tlWeeks').value = '4'; $('tlVat').checked = false; tlEstimate();
    say('tlNote', (ww ? 'Workwear request sent. ' : 'Request sent. ') + 'An administrator will look at it and the table below will show how it is getting on.', 'ok');
    await tlMineLoad(s);
  } catch (err) {
    say('tlNote', 'Could not send the request: ' + (err.code === 'permission-denied' ? 'not allowed (the site rules may need updating).' : (err.code || err.message)), 'error');
    reportError(err, 'Sending a request');
  } finally { $('tlSubmit').disabled = false; }
}

async function tlMineLoad(s) {
  try {
    TL.rows = await tlLoad(db.collection('toolRequests').where('userId', '==', s.user.uid));
    TL.uid = s.user.uid; TL.s = s;
    tlMineDraw();
  } catch (err) {
    $('tlRows').innerHTML = `<tr><td colspan="9" class="note--error">Could not load your requests: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Tool requests');
  }
}

function tlMineDraw() {
  const items = TL.rows.map(r => ({ r, st: toolState(r) })).sort(tlSort);
  if (!items.length) {
    $('tlRows').innerHTML = '<tr><td colspan="9" class="empty">You have not requested any tools or workwear yet.</td></tr>';
    $('tlFoot').innerHTML = '';
    return;
  }
  $('tlRows').innerHTML = items.map(({ r, st }) => {
    const changed = (Number(r.requestedCost) !== Number(r.cost) || Number(r.requestedWeeks) !== Number(r.weeks))
      ? `<small class="tl-changed tl-sub">You asked for ${gbp(r.requestedCost)} over ${esc(r.requestedWeeks)} ${Number(r.requestedWeeks) === 1 ? 'week' : 'weeks'}</small>`
      : (r.enteredWithVat && Number(r.enteredAmount) > 0 ? `<small class="tl-sub">you entered ${gbp(r.enteredAmount)} with VAT</small>` : '');
    const active = st.key === 'ordered';
    return `<tr class="tl-${st.key}">
      <td data-label="Tool">${toolLink(r)}</td>
      <td data-label="Progress">${toolPill(st)}${st.key === 'submitted' ? `<br><button type="button" class="small ghost" data-action="tl-withdraw" data-id="${esc(r.id)}">Withdraw</button>` : ''}</td>
      <td class="num" data-label="You pay back (no tax)"><span class="nw">${gbp(st.cost)}</span>${st.allowance > 0 ? `<small class="tl-sub">Item price ${gbp(st.full)}</small>` : ''}${allowanceMsg(r, st)}${changed}</td>
      <td class="num" data-label="Weeks">${esc(r.weeks)}</td>
      <td class="num" data-label="Each week">${gbp(st.weekly)}</td>
      <td data-label="Purchased">${r.purchaseDate ? esc(dateGB(r.purchaseDate)) : '–'}</td>
      <td data-label="First payment">${r.firstPaymentDate ? esc(dateGB(r.firstPaymentDate)) : '–'}</td>
      <td class="num" data-label="Weeks left">${st.key === 'ordered' ? esc(st.weeksLeft) : st.key === 'paid' ? '0' : '–'}</td>
      <td class="num" data-label="Left to pay">${st.key === 'ordered' ? `<b class="nw">${gbp(st.left)}</b>` : st.key === 'paid' ? gbp(0) : '–'}${active && st.next ? `<small class="tl-sub">next ${esc(dateGB(st.next))}</small>` : ''}</td>
    </tr>`;
  }).join('');
  const act = items.filter(x => x.st.key === 'ordered');
  const owed = round2(act.reduce((n, x) => n + x.st.left, 0));
  const weekly = round2(act.reduce((n, x) => n + x.st.weekly, 0));
  $('tlFoot').innerHTML =
    `<tr><th scope="row" colspan="8">Total still to pay (${act.length} ${act.length === 1 ? 'item' : 'items'})</th><td class="num"><b>${gbp(owed)}</b></td></tr>` +
    `<tr class="tl-weeklytotal"><th scope="row" colspan="8">Taken from your wages each week${act.length > 1 ? ' (all items together)' : ''}</th><td class="num"><b>${gbp(weekly)}</b></td></tr>`;
}

async function tlWithdraw(id) {
  if (!confirm('Withdraw this request?')) return;
  try { await db.collection('toolRequests').doc(id).delete(); await tlMineLoad(TL.s); }
  catch (err) { say('tlNote', 'Could not withdraw it: ' + (err.code || err.message), 'error'); }
}

/* ---------- Admin page ---------- */

async function initToolsAdmin() {
  const s = await guard({ toolAdmin: true });
  if (!s) return;
  await tlAdminLoad();
}

async function tlAdminLoad() {
  try {
    TL.rows = await tlLoad(db.collection('toolRequests'));
    tlAdminDraw();
  } catch (err) {
    $('tlaRows').innerHTML = `<tr><td colspan="8" class="note--error">Could not load the requests: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Tool requests (admin)');
  }
}

function tlAdminDraw() {
  const all = TL.rows.map(r => ({ r, st: toolState(r) })).sort(tlSort);
  const count = k => all.filter(x => x.st.key === k).length;
  const tabs = [['action', `Needs action (${count('submitted')})`], ['ordered', `Being paid off (${count('ordered')})`], ['paid', `Paid (${count('paid')})`], ['all', `Everything (${all.length})`]];
  $('tlTabs').innerHTML = tabs.map(([f, t]) => `<button type="button" class="${TL.filter === f ? '' : 'ghost'} small" data-action="tl-filter" data-f="${f}">${t}</button>`).join(' ');
  const keep = { action: ['submitted'], ordered: ['ordered'], paid: ['paid', 'declined'], all: ['submitted', 'ordered', 'paid', 'declined'] }[TL.filter];
  const shown = all.filter(x => keep.includes(x.st.key));
  const today = iso(new Date());
  $('tlaRows').innerHTML = shown.map(({ r, st }) => {
    const editable = st.key === 'submitted' || st.key === 'ordered';
    const inp = (f, type, v, extra) => editable ? `<input class="cell" data-f="${f}" type="${type}" value="${esc(v ?? '')}" ${extra || ''}>` : esc(v ?? '–');
    const asked = (Number(r.requestedCost) !== Number(r.cost) || Number(r.requestedWeeks) !== Number(r.weeks))
      ? `<small class="tl-changed tl-sub">Asked for ${gbp(r.requestedCost)} / ${esc(r.requestedWeeks)} wks</small>` : '';
    return `<tr data-id="${esc(r.id)}" class="tl-${st.key}">
      <td data-label="Who and what"><b>${esc(r.employeeName)}</b><br>${toolLink(r)}</td>
      <td data-label="Progress">${toolPill(st)}${st.key === 'ordered' ? `<br><small>${esc(st.weeksLeft)} wks, ${gbp(st.left)} left</small>` : ''}</td>
      <td data-label="Price (no tax)">${editable ? `<input class="cell num" data-f="cost" type="number" min="0.01" step="0.01" value="${esc(r.cost)}" aria-label="Price"><label class="tl-vat"><input type="checkbox" data-f="vat"> typed with VAT</label>` : gbp(r.cost)}${asked}${r.kind === 'workwear' ? (editable
        ? `<label class="tl-vat">Company pays (£, no VAT) <input class="cell num" data-f="allowance" type="number" min="0" step="0.01" value="${esc(r.allowance || 0)}" aria-label="Workwear allowance paid by the company"></label>`
        : `<small class="tl-sub">Company paid ${gbp(st.allowance)}</small>`) + `<small class="tl-sub">Employee pays ${gbp(st.cost)}</small>` : ''}${r.enteredWithVat && Number(r.enteredAmount) > 0 && Number(r.cost) === Number(r.requestedCost) ? `<small class="tl-sub">they entered ${gbp(r.enteredAmount)} with VAT</small>` : ''}</td>
      <td data-label="Weeks">${editable ? `<select class="cell" data-f="weeks" aria-label="Weeks">${Array.from({ length: 10 }, (_, i) => `<option${Number(r.weeks) === i + 1 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select>` : esc(r.weeks)}<br><small data-weekly>${gbp(st.weekly)} a week</small></td>
      <td data-label="Purchase date">${inp('purchaseDate', 'date', r.purchaseDate, `max="${today}" aria-label="Purchase date"`)}</td>
      <td data-label="First payment">${inp('firstPaymentDate', 'date', r.firstPaymentDate, 'aria-label="First payment date"')}</td>
      <td data-label="Actions" class="tl-actions">${editable ? `
        ${st.key === 'submitted' ? `<button type="button" class="small" data-action="tl-order" data-id="${esc(r.id)}">Mark as ordered</button>` : ''}
        <button type="button" class="small ghost" data-action="tl-save" data-id="${esc(r.id)}">Save changes</button>
        ${st.key === 'submitted' ? `<button type="button" class="small red" data-action="tl-decline" data-id="${esc(r.id)}">Decline</button>` : ''}` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="empty">Nothing here.</td></tr>';

  // Who owes what at the moment
  const byPerson = {};
  all.filter(x => x.st.key === 'ordered').forEach(x => {
    const p = byPerson[x.r.userId] || (byPerson[x.r.userId] = { name: x.r.employeeName, n: 0, left: 0, weekly: 0 });
    p.n++; p.left = round2(p.left + x.st.left); p.weekly = round2(p.weekly + x.st.weekly);
  });
  const people = Object.values(byPerson).sort((a, b) => a.name.localeCompare(b.name));
  $('tlOwed').innerHTML = people.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.n}</td><td class="num">${gbp(p.weekly)}</td><td class="num"><b>${gbp(p.left)}</b></td></tr>`).join('')
    + (people.length ? `<tr><th scope="row">Everyone</th><td class="num">${people.reduce((n, p) => n + p.n, 0)}</td><td class="num">${gbp(people.reduce((n, p) => n + p.weekly, 0))}</td><td class="num"><b>${gbp(people.reduce((n, p) => n + p.left, 0))}</b></td></tr>` : '<tr><td colspan="4" class="empty">Nobody owes anything at the moment.</td></tr>');
}

function tlRowValues(id) {
  const row = document.querySelector(`#tlaRows tr[data-id="${id}"]`);
  const v = f => { const el = row.querySelector(`[data-f="${f}"]`); return el ? el.value : ''; };
  const typed = parseFloat(v('cost')), withVat = !!(row.querySelector('[data-f="vat"]') || {}).checked;
  return { allowance: round2(parseFloat(v('allowance')) || 0), cost: withVat ? exVat(typed) : round2(typed), weeks: parseInt(v('weeks'), 10), purchaseDate: v('purchaseDate') || null, firstPaymentDate: v('firstPaymentDate') || null };
}

async function tlSave(id, order) {
  const r = TL.rows.find(x => x.id === id);
  if (!r) return;
  const v = tlRowValues(id);
  if (!(v.cost > 0)) return say('tlaNote', 'The price must be more than 0.', 'error');
  if (!(v.weeks >= 1 && v.weeks <= 10)) return say('tlaNote', 'Weeks must be between 1 and 10.', 'error');
  if (r.kind === 'workwear' && (v.allowance < 0 || v.allowance > v.cost)) return say('tlaNote', 'The company allowance must be between £0 and the price of the item (without VAT).', 'error');
  if (order && (!v.purchaseDate || !v.firstPaymentDate)) return say('tlaNote', 'To mark it as ordered, enter the purchase date and the first payment date.', 'error');
  if (v.purchaseDate && v.firstPaymentDate && v.firstPaymentDate < v.purchaseDate) return say('tlaNote', 'The first payment cannot be before the purchase date.', 'error');
  if (order && !confirm(`Mark "${r.tool}" for ${r.employeeName} as ordered? ${r.kind === 'workwear' && v.allowance > 0 ? `${gbp(v.cost)} less a ${gbp(v.allowance)} company allowance = ${gbp(round2(v.cost - v.allowance))}` : gbp(v.cost)} over ${v.weeks} weeks starting ${dateGB(v.firstPaymentDate)}.`)) return;
  const upd = { cost: v.cost, weeks: v.weeks, purchaseDate: v.purchaseDate, firstPaymentDate: v.firstPaymentDate };
  if (r.kind === 'workwear') upd.allowance = v.allowance;
  if (order) { upd.status = 'ordered'; upd.orderedAt = TS(); }
  try {
    await db.collection('toolRequests').doc(id).update(upd);
    Object.assign(r, upd);
    say('tlaNote', order ? `Marked as ordered. ${r.employeeName} can now see it.` : `Saved. Price without VAT: ${gbp(v.cost)}${r.kind === 'workwear' ? `, company allowance ${gbp(v.allowance)}, employee pays ${gbp(round2(v.cost - v.allowance))}` : ''}.`, 'ok');
    tlAdminDraw();
  } catch (err) { say('tlaNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Saving a tool request'); }
}

async function tlDecline(id) {
  const r = TL.rows.find(x => x.id === id);
  if (!r || !confirm(`Decline "${r.tool}" for ${r.employeeName}? They will see it as declined.`)) return;
  try {
    await db.collection('toolRequests').doc(id).update({ status: 'declined' });
    r.status = 'declined';
    say('tlaNote', 'Declined.', 'ok');
    tlAdminDraw();
  } catch (err) { say('tlaNote', 'Could not decline: ' + (err.code || err.message), 'error'); }
}

/* ---------- Who can manage tool requests ---------- */

async function renderToolManagers() {
  try {
    const [es, ps] = await Promise.all([db.collection('employees').get(), db.collection('profiles').get()]);
    const prof = {}; ps.docs.forEach(d => { prof[d.id] = d.data(); });
    const people = es.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.userId && prof[e.userId] && !prof[e.userId].dataUid)
      .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
    $('tlpRows').innerHTML = people.map(e => {
      const isAdmin = prof[e.userId].role === 'admin';
      return `<tr><td><b>${esc(e.displayName)}</b></td><td>${esc(e.team || '')}</td>
        <td class="chk"><input type="checkbox" data-tooladmin="${esc(e.userId)}" ${isAdmin || prof[e.userId].toolAdmin ? 'checked' : ''} ${isAdmin ? 'disabled' : ''} aria-label="${esc(e.displayName)} can manage tool requests"></td>
        <td>${isAdmin ? '<small>Administrators can always manage them</small>' : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="4" class="empty">No employees found.</td></tr>';
    $('tlpRows').onchange = async ev => {
      const el = ev.target.closest('[data-tooladmin]');
      if (!el) return;
      try {
        await db.collection('profiles').doc(el.dataset.tooladmin).update({ toolAdmin: el.checked });
        say('tlpNote', 'Saved.', 'ok');
      } catch (err) { el.checked = !el.checked; say('tlpNote', 'Could not save: ' + (err.code || err.message), 'error'); }
    };
  } catch (err) {
    $('tlpRows').innerHTML = `<tr><td colspan="4" class="note--error">Could not load the list: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Tool admins');
  }
}

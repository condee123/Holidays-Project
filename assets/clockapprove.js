/* ==========================================================================
   Approve clock cards (version 52)
   Like Review timesheets: pick a week and see everyone's clock card, its status and its hours at 1x / 1.5x / 2x.
   Approvers can approve one card, the ticked cards, or every card that is waiting. A card with warnings is never approved
   in bulk: open it, look at it and approve it there. Loads after clock.js.
   ========================================================================== */

Object.assign(EXPECTED_PAGE, { 'clock-approve.html': 'ck-approve' });
Object.assign(INIT, { 'ck-approve': initClockApprove });

const CA = { ws: mondayOf(iso(new Date())), rows: [], canApprove: false, me: '', busy: false };

const CA_STATUS = { none: ['Not entered', 'none'], draft: ['Draft', 'none'], entered: ['Waiting for approval', 'pending'], approved: ['Approved', 'approved'] };
const caPill = k => `<span class="pill ${CA_STATUS[k][1]}">${CA_STATUS[k][0]}</span>`;
const caHours = (c, k) => { const o = c.override && c.override[k]; return o !== undefined && o !== null && o !== '' ? Number(o) || 0 : Number(c.calc && c.calc[k]) || 0; };

async function initClockApprove() {
  const s = await guard({ clock: 'any' });
  if (!s) return;
  CA.canApprove = s.p.role === 'admin' || s.p.clockApprove === true;
  CA.me = (s.emp && s.emp.displayName) || s.p.displayName || 'Someone';
  await ckTeams();
  $('caWeek').onchange = () => { if ($('caWeek').value) { CA.ws = mondayOf($('caWeek').value); caLoad(); } };
  $('caOnly').onchange = caPaint;
  $('caRows').addEventListener('change', ev => { if (ev.target.matches('[data-pick]')) caUpdateButtons(); });
  await caLoad();
}

async function caLoad() {
  $('caWeek').value = CA.ws;
  $('caTitle').textContent = `Week commencing ${dayName(CA.ws)} ${dateGB(CA.ws)}`;
  say('caNote', '');
  try {
    const [es, cs] = await Promise.all([db.collection('employees').get(), db.collection('clockCards').where('weekStart', '==', CA.ws).get()]);
    const cards = Object.fromEntries(cs.docs.map(d => [d.data().employeeId, { id: d.id, ...d.data() }]));
    CA.rows = es.docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName).sort(byName).map(e => {
      const c = cards[e.id] || null;
      let warn = [];
      if (c && c.days) { try { warn = computeWeek(teamOf(c.team || e.team), CA.ws, unpackDays(c.days), c.extraApproved === true).warnings || []; } catch (_) { warn = []; } }
      return { e, c, key: c ? (CA_STATUS[c.status] ? c.status : 'draft') : 'none', warn };
    });
  } catch (err) { say('caNote', 'Could not load the clock cards: ' + (err.code || err.message), 'error'); reportError(err, 'Approve clock cards'); return; }
  caPaint();
}

function caPaint() {
  const count = k => CA.rows.filter(r => r.key === k).length;
  $('caSummary').innerHTML = `<span>${count('approved')} approved</span> <span>${count('entered')} waiting for approval</span> <span>${count('draft')} draft</span> <span>${count('none')} not entered</span>`;
  const rows = CA.rows.filter(r => !$('caOnly').checked || r.key !== 'approved');
  $('caRows').innerHTML = rows.map(r => {
    const c = r.c, open = `<a class="button ghost small" href="clock-cards.html?emp=${encodeURIComponent(r.e.id)}&week=${CA.ws}">${r.key === 'none' ? 'Enter' : 'Open'}</a>`;
    const canPick = CA.canApprove && r.key === 'entered';
    return `<tr class="ca-${r.key}">
      <td class="chk" data-label="Tick">${canPick ? `<input type="checkbox" data-pick="${esc(c.id)}" aria-label="Tick ${esc(r.e.displayName)}"${r.warn.length ? ' disabled title="This card has warnings: open it to approve"' : ''}>` : ''}</td>
      <td data-label="Name"><b>${esc(r.e.displayName)}</b><br><small>${esc(r.e.team)}</small></td>
      <td data-label="Status">${caPill(r.key)}${c && c.approvedBy && r.key === 'approved' ? `<br><small>by ${esc(c.approvedBy)}</small>` : ''}</td>
      <td class="num" data-label="1x">${c && c.calc ? hh(caHours(c, 'x1')) : '–'}</td>
      <td class="num" data-label="1.5x">${c && c.calc ? hh(caHours(c, 'x15')) : '–'}</td>
      <td class="num" data-label="2x">${c && c.calc ? hh(caHours(c, 'x2')) : '–'}</td>
      <td data-label="Notes">${c && c.override && Object.keys(c.override).length ? '<small class="ck-red">Hours changed by hand</small><br>' : ''}${r.warn.length ? `<small class="note--error">${r.warn.map(esc).join('<br>')}</small>` : ''}</td>
      <td class="tl-actions">${open}${CA.canApprove && r.key === 'entered' && !r.warn.length ? ` <button type="button" class="small" data-action="ca-approve" data-id="${esc(c.id)}">Approve</button>` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" class="empty">Nobody to show.</td></tr>';
  caUpdateButtons();
}

function caUpdateButtons() {
  const picked = document.querySelectorAll('#caRows [data-pick]:checked').length;
  const ready = CA.rows.filter(r => r.key === 'entered' && !r.warn.length).length;
  const sel = $('caApproveSel'), all = $('caApproveAll');
  sel.hidden = all.hidden = !CA.canApprove;
  sel.disabled = !picked || CA.busy; sel.textContent = picked ? `Approve ${picked} ticked` : 'Approve ticked';
  all.disabled = !ready || CA.busy; all.textContent = ready ? `Approve all ${ready} waiting` : 'Approve all waiting';
}

async function caApproveIds(ids) {
  if (!ids.length || CA.busy) return;
  CA.busy = true; caUpdateButtons();
  say('caNote', 'Approving…');
  try {
    for (let i = 0; i < ids.length; i += 400) {
      const b = db.batch();
      ids.slice(i, i + 400).forEach(id => b.update(db.collection('clockCards').doc(id), { status: 'approved', approvedBy: CA.me, approvedAt: TS(), updatedAt: TS() }));
      await b.commit();
    }
    CA.busy = false;
    await caLoad();
    say('caNote', `${ids.length} clock card${ids.length === 1 ? '' : 's'} approved.`, 'ok');
  } catch (err) { CA.busy = false; caUpdateButtons(); say('caNote', 'Could not approve: ' + (err.code || err.message), 'error'); reportError(err, 'Approving clock cards'); }
}

Object.assign(ACTIONS, {
  'ca-prev': () => { CA.ws = addDays(CA.ws, -7); caLoad(); },
  'ca-next': () => { CA.ws = addDays(CA.ws, 7); caLoad(); },
  'ca-now': () => { CA.ws = mondayOf(iso(new Date())); caLoad(); },
  'ca-approve': el => { const r = CA.rows.find(x => x.c && x.c.id === el.dataset.id); if (r && confirm(`Approve ${r.e.displayName}'s clock card?`)) caApproveIds([el.dataset.id]); },
  'ca-approve-sel': () => { const ids = [...document.querySelectorAll('#caRows [data-pick]:checked')].map(x => x.dataset.pick); if (ids.length && confirm(`Approve ${ids.length} clock card${ids.length === 1 ? '' : 's'}?`)) caApproveIds(ids); },
  'ca-approve-all': () => { const ids = CA.rows.filter(r => r.key === 'entered' && !r.warn.length).map(r => r.c.id); if (ids.length && confirm(`Approve all ${ids.length} clock cards that are waiting? Cards with warnings are not included.`)) caApproveIds(ids); }
});

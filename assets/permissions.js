/* ==========================================================================
   Admin Tools project: the Permissions page (full administrators only).
   Reuses renderEditors / renderGuests (timesheet.js) and renderToolManagers (tools.js).
   ========================================================================== */

Object.assign(INIT, { 'ad-perms': initPermissions });

async function initPermissions() {
  const s = await guard({ admin: true });
  if (!s) return;
  window._me = s.user.uid;
  bindEditorRows();
  await Promise.all([renderAdmins(), renderEditors(), renderGuests(), renderToolManagers(), renderClockPeople('clockEntry', 'ckeRows', 'ckeNote', 'enter clock cards'), renderClockPeople('clockApprove', 'ckaRows', 'ckaNote', 'approve clock cards'), renderClockPeople('holidayApprover', 'hapRows', 'hapNote', 'approve holidays'), renderClockPeople('hoursSplit', 'hspRows', 'hspNote', 'use the Hours split page'), renderClockPeople('hoursCheck', 'hckRows', 'hckNote', 'check hours')]);
}

async function renderAdmins() {
  try {
    const [es, ps] = await Promise.all([db.collection('employees').get(), db.collection('profiles').get()]);
    const prof = {}; ps.docs.forEach(d => { prof[d.id] = d.data(); });
    const people = es.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.userId && prof[e.userId] && !prof[e.userId].dataUid && prof[e.userId].role !== 'display')
      .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
    const adminCount = people.filter(e => prof[e.userId].role === 'admin').length;
    $('admRows').innerHTML = people.map(e => {
      const isAdmin = prof[e.userId].role === 'admin';
      const self = e.userId === window._me;
      return `<tr><td data-label="Name"><b>${esc(e.displayName)}</b>${self ? ' <small>(you)</small>' : ''}</td><td data-label="Team">${esc(e.team || '')}</td>
        <td class="chk" data-label="Administrator"><input type="checkbox" data-adm="${esc(e.userId)}" data-name="${esc(e.displayName)}"${isAdmin ? ' checked' : ''}${self || (isAdmin && adminCount <= 1) ? ' disabled' : ''} aria-label="${esc(e.displayName)} is an administrator"></td></tr>`;
    }).join('') || '<tr><td colspan="3" class="empty">No employees found.</td></tr>';
    $('admRows').onchange = async ev => {
      const el = ev.target.closest('[data-adm]');
      if (!el) return;
      const role = el.checked ? 'admin' : 'employee';
      if (!confirm(el.checked ? `Make ${el.dataset.name} a full administrator? They will be able to open every project and give others permissions.` : `Remove administrator rights from ${el.dataset.name}?`)) { el.checked = !el.checked; return; }
      try {
        await db.collection('profiles').doc(el.dataset.adm).update({ role });
        say('admNote', `${el.dataset.name} is now ${role === 'admin' ? 'an administrator' : 'an employee'}.`, 'ok');
        await Promise.all([renderAdmins(), renderEditors(), renderGuests(), renderToolManagers(), renderClockPeople('clockEntry', 'ckeRows', 'ckeNote', 'enter clock cards'), renderClockPeople('clockApprove', 'ckaRows', 'ckaNote', 'approve clock cards'), renderClockPeople('holidayApprover', 'hapRows', 'hapNote', 'approve holidays'), renderClockPeople('hoursSplit', 'hspRows', 'hspNote', 'use the Hours split page'), renderClockPeople('hoursCheck', 'hckRows', 'hckNote', 'check hours')]);
      } catch (err) { el.checked = !el.checked; say('admNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Changing role'); }
    };
  } catch (err) {
    $('admRows').innerHTML = `<tr><td colspan="3" class="note--error">Could not load the list: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Administrators');
  }
}

// Clock cards: one tick per person for entering the times, and a separate one for approving them
async function renderClockPeople(flag, rowsId, noteId, what) {
  try {
    const [es, ps] = await Promise.all([db.collection('employees').get(), db.collection('profiles').get()]);
    const prof = {}; ps.docs.forEach(d => { prof[d.id] = d.data(); });
    const people = es.docs.map(d => ({ id: d.id, ...d.data() })).filter(e => e.userId && prof[e.userId] && !prof[e.userId].dataUid)
      .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
    $(rowsId).innerHTML = people.map(e => {
      const isAdmin = prof[e.userId].role === 'admin';
      return `<tr><td data-label="Name"><b>${esc(e.displayName)}</b></td><td data-label="Team">${esc(e.team || '')}</td>
        <td class="chk" data-label="Can ${esc(what)}"><input type="checkbox" data-flag="${flag}" data-uid="${esc(e.userId)}"${isAdmin || prof[e.userId][flag] ? ' checked' : ''}${isAdmin ? ' disabled' : ''} aria-label="${esc(e.displayName)} can ${esc(what)}"></td>
        <td data-label="">${isAdmin ? '<small>Administrators always can</small>' : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="4" class="empty">No employees found.</td></tr>';
    $(rowsId).onchange = async ev => {
      const el = ev.target.closest('[data-flag]');
      if (!el) return;
      try { await db.collection('profiles').doc(el.dataset.uid).update({ [el.dataset.flag]: el.checked }); say(noteId, 'Saved.', 'ok'); }
      catch (err) { el.checked = !el.checked; say(noteId, 'Could not save: ' + (err.code || err.message), 'error'); }
    };
  } catch (err) {
    $(rowsId).innerHTML = `<tr><td colspan="4" class="note--error">Could not load the list: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Clock card permissions');
  }
}

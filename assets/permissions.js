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
  await Promise.all([renderAdmins(), renderEditors(), renderGuests(), renderToolManagers()]);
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
        await Promise.all([renderAdmins(), renderEditors(), renderGuests(), renderToolManagers()]);
      } catch (err) { el.checked = !el.checked; say('admNote', 'Could not save: ' + (err.code || err.message), 'error'); reportError(err, 'Changing role'); }
    };
  } catch (err) {
    $('admRows').innerHTML = `<tr><td colspan="3" class="note--error">Could not load the list: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Administrators');
  }
}

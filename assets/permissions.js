/* ==========================================================================
   Admin Tools project: the Permissions page (full administrators only).
   One table: a row per person, a column per permission (version 47).
   ========================================================================== */

Object.assign(INIT, { 'ad-perms': initPermissions });

// The columns after "Administrator" and "Edit timesheets": each is a flag on the person's profile
const PERM_FLAGS = [
  ['timesheetEditor', 'Timesheet reviewer'],
  ['toolAdmin', 'Tool request manager'],
  ['clockEntry', 'Enter clock cards'],
  ['clockApprove', 'Approve clock cards'],
  ['holidayApprover', 'Approve holidays'],
  ['hoursSplit', 'Hours split'],
  ['hoursCheck', 'Check hours']
];

let PERM_PEOPLE = [];

async function initPermissions() {
  const s = await guard({ admin: true });
  if (!s) return;
  window._me = s.user.uid;
  $('permRows').addEventListener('change', permChanged);
  await renderPermissions();
}

async function renderPermissions() {
  try {
    const [es, ps] = await Promise.all([db.collection('employees').get(), db.collection('profiles').get()]);
    const prof = {}; ps.docs.forEach(d => { prof[d.id] = d.data(); });
    PERM_PEOPLE = es.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(e => e.userId && prof[e.userId] && !prof[e.userId].dataUid && prof[e.userId].role !== 'display')
      .map(e => ({ uid: e.userId, name: e.displayName || e.id, team: e.team || '', p: prof[e.userId] }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  } catch (err) {
    $('permRows').innerHTML = `<tr><td colspan="10" class="note--error">Could not load the list: ${esc(err.code || err.message)}</td></tr>`;
    reportError(err, 'Permissions');
    return;
  }
  paintPermissions();
}

function paintPermissions() {
  const admins = PERM_PEOPLE.filter(x => x.p.role === 'admin');
  const editors = admins.filter(x => x.p.timesheetEdit !== false);
  const box = (x, flag, on, disabled, label, title) =>
    `<td class="chk" data-label="${esc(label)}"><input type="checkbox" data-flag="${flag}" data-uid="${esc(x.uid)}" data-name="${esc(x.name)}"${on ? ' checked' : ''}${disabled ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''} aria-label="${esc(x.name)}: ${esc(label)}"></td>`;
  $('permRows').innerHTML = PERM_PEOPLE.map(x => {
    const isAdmin = x.p.role === 'admin', self = x.uid === window._me;
    const lastAdmin = isAdmin && admins.length <= 1;
    const lastEditor = isAdmin && x.p.timesheetEdit !== false && editors.length <= 1;
    return `<tr>
      <th scope="row" class="perm-name"><b>${esc(x.name)}</b>${self ? ' <small>(you)</small>' : ''}<br><small>${esc(x.team)}</small></th>
      ${box(x, 'role', isAdmin, self || lastAdmin, 'Administrator', self ? 'You cannot change your own administrator setting' : lastAdmin ? 'There must always be one administrator' : '')}
      ${isAdmin ? box(x, 'timesheetEdit', x.p.timesheetEdit !== false, lastEditor, 'Edit timesheets', lastEditor ? 'At least one administrator must be able to edit timesheets' : '') : '<td class="chk perm-na" data-label="Edit timesheets" aria-label="Not applicable">–</td>'}
      ${PERM_FLAGS.map(([flag, label]) => box(x, flag, isAdmin || x.p[flag] === true, isAdmin, label, isAdmin ? 'Administrators always can' : '')).join('')}
    </tr>`;
  }).join('') || '<tr><td colspan="10" class="empty">No employees found.</td></tr>';
}

async function permChanged(ev) {
  const el = ev.target.closest('input[data-flag]');
  if (!el) return;
  const { flag, uid, name } = el.dataset;
  const person = PERM_PEOPLE.find(x => x.uid === uid);
  let patch, text;
  if (flag === 'role') {
    if (!confirm(el.checked ? `Make ${name} a full administrator? They will be able to open every project and give others permissions.` : `Remove administrator rights from ${name}?`)) { el.checked = !el.checked; return; }
    patch = { role: el.checked ? 'admin' : 'employee' };
    text = `${name} is now ${el.checked ? 'an administrator' : 'an employee'}.`;
  } else {
    patch = { [flag]: el.checked };
    text = `Saved: ${name}.`;
  }
  try {
    await db.collection('profiles').doc(uid).update(patch);
    Object.assign(person.p, patch);
    say('permNote', text, 'ok');
    if (flag === 'role' || flag === 'timesheetEdit') paintPermissions();
  } catch (err) {
    el.checked = !el.checked;
    say('permNote', 'Could not save: ' + (err.code || err.message), 'error');
    reportError(err, 'Changing a permission');
  }
}

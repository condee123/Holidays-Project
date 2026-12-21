/* ==========================================================================
   Timesheet reminder banner (version 47)

   Shown at the top of every page to people who fill in a timesheet, until the timesheet is submitted:
   - from Friday, this week's timesheet is due (all timesheets must be in by 12:00 on Tuesday)
   - until 12:00 on Tuesday, last week's timesheet is still due
   - after that, last week's timesheet shows as overdue
   Submitted, in review and approved timesheets all count as submitted. Loads after oncall.js.
   ========================================================================== */

const TD_DEADLINE_DAY = 2;      // Tuesday
const TD_DEADLINE_HOUR = 12;    // 12:00

function tdHost() {
  let h = document.getElementById('tdBanners');
  if (!h) {
    h = document.createElement('div');
    h.id = 'tdBanners';
    h.className = 'oc-banners';
    h.setAttribute('aria-live', 'polite');
    const main = document.querySelector('main');
    if (main && main.parentNode) main.parentNode.insertBefore(h, main); else document.body.prepend(h);
  }
  return h;
}

// What needs saying for this person right now. now: a Date. submittedLast / submittedThis: true when that week's timesheet is in.
function tdMessages(now, submittedLast, submittedThis) {
  const out = [];
  const dow = now.getDay();                                   // 0 = Sunday ... 6 = Saturday
  const afterDeadline = (dow === TD_DEADLINE_DAY && now.getHours() >= TD_DEADLINE_HOUR) || dow > TD_DEADLINE_DAY || dow === 0;
  const lastWeekIsDue = dow === 1 || dow === TD_DEADLINE_DAY;  // Monday, or Tuesday before lunch
  if (!submittedLast) {
    if (lastWeekIsDue && !afterDeadline) out.push({ cls: 'warn', text: `Last week's timesheet is due by 12:00 ${dow === TD_DEADLINE_DAY ? 'today' : 'tomorrow (Tuesday)'}.`, week: 'last' });
    else out.push({ cls: 'warn', text: `Last week's timesheet is overdue. It was due by 12:00 on Tuesday.`, week: 'last' });
  }
  if (!submittedThis && (dow === 5 || dow === 6 || dow === 0)) out.push({ cls: '', text: `This week's timesheet is due. Please submit it by 12:00 on Tuesday.`, week: 'this' });
  return out;
}

async function tdBanner(s) {
  if (!s || s.viewing || !s.user || !s.p || s.p.role === 'display' || !s.emp || s.emp.timesheetRequired !== true) return;
  if (/(^|\/)(index|change-password)\.html$/.test(location.pathname)) return;
  const now = new Date();
  const ws = mondayOf(iso(now)), last = addDays(ws, -7);
  const isIn = d => !!d && ['submitted', 'in_review', 'approved'].includes(d.status);
  // A week that has been seen as submitted is remembered for this browser session, so it is not read again on every page.
  // This week's timesheet is only looked at from Friday, when it can be due.
  const dow = now.getDay(), needThis = dow === 5 || dow === 6 || dow === 0;
  const seen = id => { try { return sessionStorage.getItem('tsd:' + id) === '1'; } catch (_) { return false; } };
  const remember = id => { try { sessionStorage.setItem('tsd:' + id, '1'); } catch (_) { /* ignore */ } };
  const idLast = `${s.user.uid}_${last}`, idThis = `${s.user.uid}_${ws}`;
  const get = async id => (await db.collection('timesheets').doc(id).get());
  const a = seen(idLast) ? { exists: true, data: () => ({ status: 'submitted' }) } : await get(idLast);
  const b = !needThis ? { exists: true, data: () => ({ status: 'submitted' }) } : seen(idThis) ? { exists: true, data: () => ({ status: 'submitted' }) } : await get(idThis);
  if (a.exists && isIn(a.data())) remember(idLast);
  if (needThis && b.exists && isIn(b.data())) remember(idThis);
  // Nobody is chased for a week before they started
  const start = String(s.emp.startDate || '');
  const lastCounts = !start || start <= addDays(last, 6);
  const thisCounts = !start || start <= addDays(ws, 6);
  const msgs = tdMessages(now, !lastCounts || isIn(a.exists ? a.data() : null), !thisCounts || isIn(b.exists ? b.data() : null));
  const host = tdHost();
  host.innerHTML = msgs.map(m => `<div class="oc-banner ${m.cls}" role="${m.cls ? 'alert' : 'status'}"><div><b>Timesheet.</b> ${esc(m.text)}</div>${/timesheet\.html$/.test(location.pathname) ? '' : '<a class="btn" href="timesheet.html">Open my timesheet</a>'}</div>`).join('');
  host.hidden = !msgs.length;
}

{
  const prev = window.ONCALL_HOOK;
  window.ONCALL_HOOK = s => {
    if (prev) prev(s);
    tdBanner(s).catch(err => console.warn('Timesheet banner:', err.message));
  };
}

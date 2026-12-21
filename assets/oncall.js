/* ==========================================================================
   On-call rota (version 44)

   A small team takes it in turns to be on call outside working hours. One week runs from 7am Monday to
   7am the next Monday, and the people take it in order, round and round, from the week commencing
   Monday 4 January 2027.

   - settings/oncall            { start: 'YYYY-MM-DD' (a Monday), people: [{ id, name, initials, userId }] }  (written on Admin Tools)
   - onCallCover/{requestId_weekStart}
         Created when someone books a holiday that covers days of their own on-call week. It says who takes the
         week instead: status 'pending' (waiting for that person), 'accepted', 'declined', 'unassigned' (no cover
         chosen yet) or 'overridden' (an administrator or holiday approver decided). kind 'cover' is the on-call week
         being covered; kind 'swapback' is the week the holidaymaker takes in return (a swap).
   Everything the rest of the site needs (calendars, planner, banners, the booking form, the approval queue) is here.
   ========================================================================== */

const OC_START = '2027-01-04';
const OC_DEFAULT_NAMES = ['Mark Conroy', 'Tom Sewell', 'Luke Barnes', 'Jordan Webster', 'Nathan Shaw', 'Harvey Brambani'];

const OC = { cfg: null, covers: [], ranges: {}, session: null };

const ocDay = d => parseDate(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const ocShort = name => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0] || ''; };
const ocWeekText = w => `Mon ${shortDate(w)} 7am to Mon ${shortDate(addDays(w, 7))} 7am`;

/* ---------- the rota ---------- */

async function ocCfg(fresh) {
  if (OC.cfg && !fresh) return OC.cfg;
  let d = null;
  try { const snap = await db.doc('settings/oncall').get(); if (snap.exists) d = snap.data(); } catch (err) { console.warn('On-call rota not loaded:', err.message); }
  if (d && Array.isArray(d.people) && d.people.length) {
    OC.cfg = { start: mondayOf(d.start || OC_START), saved: true, people: d.people.map(p => ({ id: p.id || '', name: p.name || '', initials: p.initials || makeInitials(p.name || '?', new Set()), userId: p.userId || '' })) };
  } else {
    // not saved yet: the standard list is used so the calendars still show who is on call; swaps need it saved
    OC.cfg = { start: OC_START, saved: false, people: OC_DEFAULT_NAMES.map(n => ({ id: '', name: n, initials: makeInitials(n, new Set()), userId: '' })) };
  }
  return OC.cfg;
}

// The person whose turn it is (before any swap) for the on-call week starting on this Monday
function ocBaseWho(week) {
  const cfg = OC.cfg;
  if (!cfg || !cfg.people.length || week < cfg.start) return null;
  const idx = Math.round((parseDate(week) - parseDate(cfg.start)) / (7 * DAY_MS));
  const n = cfg.people.length;
  return cfg.people[((idx % n) + n) % n];
}

// Who really is on call that week: the person whose turn it is, unless a cover has been accepted or decided
function ocWho(week) {
  const base = ocBaseWho(week);
  if (!base) return null;
  const c = OC.covers.find(x => x.weekStart === week && (x.status === 'accepted' || x.status === 'overridden'));
  if (c) return { id: c.coverEmployeeId || '', name: c.coverName, initials: c.coverInitials || makeInitials(c.coverName || '?', new Set()), userId: c.coverUserId || '', covering: true, from: base };
  return { ...base, covering: false };
}
const ocIsMe = (who, emp) => !!who && (who.id ? who.id === emp.id : String(who.name).trim().toLowerCase() === String(emp.displayName || emp.name || '').trim().toLowerCase());

// Loads the rota settings and any covers that touch this date range (so calendars and the planner can use them)
async function ocLoad(fIso, lIso) {
  await ocCfg();
  const a = mondayOf(fIso), key = a + '|' + lIso;
  if (OC.ranges[key]) return;
  try {
    const snap = await db.collection('onCallCover').where('weekStart', '>=', a).where('weekStart', '<=', lIso).get();
    const fresh = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    OC.covers = OC.covers.filter(c => !(c.weekStart >= a && c.weekStart <= lIso)).concat(fresh);
    OC.ranges[key] = true;
  } catch (err) { console.warn('On-call swaps not loaded:', err.message); }
}

// Small tag for a calendar day: who is on call that day (the new person takes over at 7am on Monday)
function ocChip(date, compact) {
  const who = ocWho(mondayOf(date));
  if (!who) return '';
  const tip = `On call: ${who.name}${who.covering ? ` (covering for ${who.from.name})` : ''} · Mon 7am to Mon 7am`;
  return `<span class="oc${who.covering ? ' oc-cover' : ''}" title="${esc(tip)}" aria-label="${esc(tip)}"><i>On call: </i>${esc(compact ? who.initials : ocShort(who.name))}</span>`;
}

// For the planner: is this person on call in the week starting on this Monday?
function ocIsOn(empId, name, week) {
  const who = ocWho(week);
  return !!who && ocIsMe(who, { id: empId, displayName: name });
}

/* ---------- reading covers for the approval queue ---------- */

async function ocCoversFor(ids) {
  const want = new Set(ids), out = {};
  if (!want.size) return out;
  try {
    const snap = await db.collection('onCallCover').where('weekStart', '>=', addDays(iso(new Date()), -90)).get();
    snap.docs.forEach(d => { const x = { id: d.id, ...d.data() }; if (want.has(x.requestId)) (out[x.requestId] = out[x.requestId] || []).push(x); });
  } catch (err) { console.warn('On-call covers not loaded:', err.message); }
  return out;
}

function ocStateText(d) {
  const who = esc(d.coverName || '');
  if (d.status === 'accepted') return `cover is <b>${who}</b> (accepted)`;
  if (d.status === 'pending') return `waiting for <b>${who}</b> to accept`;
  if (d.status === 'declined') return `<b>${who}</b> declined`;
  if (d.status === 'overridden') return `cover is <b>${who}</b> (set by an administrator)`;
  return 'no cover has been arranged';
}

// What the approval queue shows for one request: the on-call line(s), whether Approve can be used, and the override buttons
function ocQueueExtra(x, list) {
  const mains = (list || []).filter(d => d.kind !== 'swapback').sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  if (!mains.length) return { html: '', ok: true };
  const ok = mains.every(d => d.status === 'accepted' || d.status === 'overridden');
  const people = (OC.cfg ? OC.cfg.people : []).filter(p => p.userId);
  const html = mains.map(d => {
    const swap = (list || []).find(s => s.kind === 'swapback' && s.pairOf === d.id);
    const opts = people.filter(p => p.id !== d.requesterEmployeeId).map(p => `<option value="${esc(p.id)}"${p.id === d.coverEmployeeId ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    return `<div class="oc-q ${d.status === 'accepted' || d.status === 'overridden' ? 'good' : 'bad'}">
        <b>On call</b> week commencing ${esc(ocDay(d.weekStart))}: ${ocStateText(d)}${swap ? `<br><small>Swap: they would take the week commencing ${esc(ocDay(swap.weekStart))} in return.</small>` : ''}
        ${opts ? `<span class="oc-assign"><label class="sr-only" for="ocs-${esc(d.id)}">Choose who covers</label><select id="ocs-${esc(d.id)}" data-ocsel="${esc(d.id)}"><option value="">Choose someone else…</option>${opts}</select>
        <button type="button" class="small ghost" data-action="oc-assign" data-doc="${esc(d.id)}">Assign</button></span>` : ''}
      </div>`;
  }).join('');
  return { html, ok };
}

async function ocAssign(docId) {
  const sel = document.querySelector(`[data-ocsel="${docId}"]`);
  if (!sel || !sel.value) { alert('Choose who will cover first.'); return; }
  const p = OC.cfg.people.find(x => x.id === sel.value);
  if (!p) return;
  try {
    const batch = db.batch();
    batch.update(db.collection('onCallCover').doc(docId), { coverEmployeeId: p.id, coverName: p.name, coverInitials: p.initials, coverUserId: p.userId, responderUserId: p.userId, status: 'overridden', ack: false, respondedAt: TS() });
    const sw = await db.collection('onCallCover').where('pairOf', '==', docId).get();
    sw.docs.forEach(d => batch.delete(d.ref));   // a swap offered to somebody else no longer applies
    await batch.commit();
  } catch (err) { say('note', 'Could not assign cover: ' + (err.code || err.message), 'error'); return; }
  OC.ranges = {};
  await loadQueue();
  ocBanners();
}

async function ocForce(reqId) {
  if (!confirm('Approve this holiday without the on-call cover being accepted?\n\nWhoever was asked to cover will be put on call for that week. If nobody has been chosen, the on-call week is left as it is.')) return;
  try {
    const list = (await ocCoversFor([reqId]))[reqId] || [];
    const batch = db.batch();
    list.filter(d => d.kind !== 'swapback').forEach(d => {
      if (d.coverEmployeeId && d.status !== 'declined' && d.status !== 'unassigned') {
        batch.update(db.collection('onCallCover').doc(d.id), { status: 'overridden', ack: false, respondedAt: TS() });
        list.filter(s => s.pairOf === d.id).forEach(s => batch.update(db.collection('onCallCover').doc(s.id), { status: 'overridden', ack: false, respondedAt: TS() }));
      } else {
        batch.delete(db.collection('onCallCover').doc(d.id));
        list.filter(s => s.pairOf === d.id).forEach(s => batch.delete(db.collection('onCallCover').doc(s.id)));
      }
    });
    await batch.commit();
  } catch (err) { say('note', 'Could not update the on-call cover: ' + (err.code || err.message), 'error'); return; }
  OC.ranges = {};
  await review(reqId, 'approved');
  ocBanners();
}

// A rejected holiday takes its on-call cover requests with it
async function ocDropFor(reqId, batch) {
  try { (await db.collection('onCallCover').where('requestId', '==', reqId).get()).docs.forEach(d => batch.delete(d.ref)); }
  catch (err) { console.warn('On-call covers not removed:', err.message); }
}

/* ---------- the booking form: warning, cover and swap ---------- */

async function ocMount(e, s, rota, set) {
  const box = $('ocPanel');
  if (!box) return null;
  box.hidden = true; box.innerHTML = ''; box._list = [];   // a fresh form starts with no panel
  const cfg = await ocCfg();
  let token = 0, plan = [], entries = null, entriesKey = '';

  const loadEntries = async (a, b) => {
    const key = a + '|' + b;
    if (entries && entriesKey === key) return entries;
    try {
      const snap = await db.collection('calendarEntries').where('startDate', '>=', addDays(a, -90)).where('startDate', '<=', addDays(b, 200)).get();
      entries = snap.docs.map(d => d.data()).filter(x => x.status !== 'rejected');
    } catch (_) { entries = []; }
    entriesKey = key;
    return entries;
  };
  // Is this colleague already on holiday during the week starting on this Monday?
  const away = (p, w) => (entries || []).some(x => x.employeeId === p.id && x.startDate <= addDays(w, 6) && x.endDate >= w);

  const weekHtml = w => {
    const cands = cfg.people.filter(p => p.userId && p.id !== e.id);
    const opts = cands.map(p => `<option value="${esc(p.id)}"${away(p, w.week) ? ' disabled' : ''}>${esc(p.name)}${away(p, w.week) ? ' (on holiday that week)' : ''}</option>`).join('');
    return `<fieldset class="oc-week" data-week="${esc(w.week)}">
      <legend>You are on call: week commencing ${esc(ocDay(w.week))}</legend>
      <p class="note warn"><b>Warning:</b> this holiday covers ${w.days.length} day${w.days.length === 1 ? '' : 's'} of your on-call week (${esc(ocWeekText(w.week))}). Please say who will cover it. They will be asked to accept, and the holiday cannot be approved until they have (an administrator can decide instead).</p>
      <label for="occ-${esc(w.week)}">Who is covering your on-call?</label>
      <select id="occ-${esc(w.week)}" data-role="cover">
        <option value="">Choose…</option>${opts}
        <option value="__none">Nobody yet: ask an administrator to arrange cover</option>
      </select>
      ${w.full ? `<div class="oc-swap" hidden>
        <label class="check"><input type="checkbox" data-role="swap"> Swap: I will take one of their on-call weeks in return</label>
        <div class="oc-swapweek" hidden><label for="ocw-${esc(w.week)}">Their week that I will take instead</label><select id="ocw-${esc(w.week)}" data-role="swapweek"></select></div>
      </div>` : ''}
      ${cands.length ? '' : '<p class="note">The on-call list has not been set up with logins yet, so cover cannot be asked for here. Tell an administrator.</p>'}
    </fieldset>`;
  };

  // Their upcoming turns (after the holiday) that the swap could use
  const swapOptions = (p, w, c) => {
    const out = [];
    for (let k = 1; k <= 40 && out.length < 6; k++) {
      const wk = addDays(w, 7 * k);
      const base = ocBaseWho(wk);
      if (!base || (base.id !== p.id)) continue;
      if (wk >= c.a && wk <= c.b) continue;
      if (away(e, wk) || OC.covers.some(x => x.weekStart === wk)) continue;
      out.push(wk);
    }
    return out;
  };

  let current = Promise.resolve(), shownKey = '';
  const run = async c => {
    const my = ++token;
    shownKey = `${c.a}|${c.b}|${c.k}`;
    plan = [];
    box._list = [];
    box.hidden = true; box.innerHTML = '';
    if (!c.a || !c.b || c.b < c.a || !c.days) return;
    await ocLoad(addDays(c.a, -7), addDays(c.b, 300));
    await loadEntries(c.a, c.b);
    if (my !== token) return;
    const weeks = new Map();
    for (let d = c.a; d <= c.b; d = addDays(d, 1)) {
      if (!isLeaveDay(d, e.team, rota, set)) continue;
      const w = mondayOf(d), who = ocWho(w);
      if (!who || !ocIsMe(who, e)) continue;
      if (!weeks.has(w)) weeks.set(w, { week: w, days: [], full: false });
      weeks.get(w).days.push(d);
    }
    if (!weeks.size) return;
    weeks.forEach(w => {
      const all = [];
      weekDates(w.week).forEach(d => { if (isLeaveDay(d, e.team, rota, set)) all.push(d); });
      w.full = c.k === 'FULL' && all.length > 0 && all.every(d => d >= c.a && d <= c.b);
    });
    const list = [...weeks.values()].sort((x, y) => x.week.localeCompare(y.week));
    box.innerHTML = `<div class="oc-panel-inner" role="alert"><h3>You are on call during this holiday</h3>${list.map(weekHtml).join('')}</div>`;
    box.hidden = false;
    box.onchange = ev => {
      const fs = ev.target.closest('fieldset.oc-week');
      if (!fs) return;
      const w = list.find(x => x.week === fs.dataset.week);
      const cover = fs.querySelector('[data-role="cover"]').value;
      const sw = fs.querySelector('.oc-swap');
      if (sw) {
        const person = cfg.people.find(p => p.id === cover);
        const opts = person ? swapOptions(person, w.week, c) : [];
        sw.hidden = !person || !opts.length;
        fs.querySelector('[data-role="swapweek"]').innerHTML = opts.map(x => `<option value="${esc(x)}">Week commencing ${esc(ocDay(x))}</option>`).join('');
        if (sw.hidden) fs.querySelector('[data-role="swap"]').checked = false;
        fs.querySelector('.oc-swapweek').hidden = !fs.querySelector('[data-role="swap"]').checked;
      }
    };
    box._list = list;
  };
  const update = c => { current = run(c); return current; };
  // Before sending: wait for the panel to match the dates now in the form, without wiping a choice already made
  const sync = async c => { if (shownKey !== `${c.a}|${c.b}|${c.k}`) await update(c); else await current; };

  // Called when the form is sent: every on-call week needs a choice. Returns an error text, or '' when fine.
  const validate = () => {
    plan = [];
    const list = box._list || [];
    if (box.hidden || !list.length) return '';
    for (const w of list) {
      const fs = box.querySelector(`fieldset[data-week="${w.week}"]`);
      const cover = fs.querySelector('[data-role="cover"]').value;
      if (!cover) return `Choose who will cover your on-call week commencing ${ocDay(w.week)}.`;
      const swapOn = !!(fs.querySelector('[data-role="swap"]') && fs.querySelector('[data-role="swap"]').checked);
      const swapWeek = swapOn ? fs.querySelector('[data-role="swapweek"]').value : '';
      if (swapOn && !swapWeek) return `Choose which of their on-call weeks you will take for the week commencing ${ocDay(w.week)}.`;
      plan.push({ week: w.week, cover: cover === '__none' ? null : cfg.people.find(p => p.id === cover), swapWeek });
    }
    return '';
  };

  // Adds the cover requests to the same batch as the holiday request
  const write = (batch, reqId, c) => {
    const base = { requestId: reqId, requesterUserId: s.user.uid, requesterEmployeeId: e.id, requesterName: e.displayName, holidayStart: c.a, holidayEnd: c.b, createdAt: TS() };
    const mine = { id: e.id, name: e.displayName, initials: e.initials };
    plan.forEach(it => {
      const mainId = `${reqId}_${it.week}`;
      const main = { ...base, kind: 'cover', weekStart: it.week, originalEmployeeId: mine.id, originalName: mine.name, originalInitials: mine.initials, ack: true };
      if (it.cover) Object.assign(main, { coverEmployeeId: it.cover.id, coverName: it.cover.name, coverInitials: it.cover.initials, coverUserId: it.cover.userId, responderUserId: it.cover.userId, status: 'pending' });
      else Object.assign(main, { coverEmployeeId: '', coverName: '', coverInitials: '', coverUserId: '', responderUserId: '', status: 'unassigned' });
      batch.set(db.collection('onCallCover').doc(mainId), main);
      if (it.cover && it.swapWeek) {
        batch.set(db.collection('onCallCover').doc(`${reqId}_${it.swapWeek}`), {
          ...base, kind: 'swapback', pairOf: mainId, weekStart: it.swapWeek,
          originalEmployeeId: it.cover.id, originalName: it.cover.name, originalInitials: it.cover.initials,
          coverEmployeeId: mine.id, coverName: mine.name, coverInitials: mine.initials, coverUserId: s.user.uid,
          responderUserId: it.cover.userId, status: 'pending', ack: true
        });
      }
    });
    return plan.map(it => it.week);
  };

  return { update, sync, validate, write };
}

/* ---------- banners at the top of every page ---------- */

function ocHost() {
  let h = $('ocBanners');
  if (!h) {
    h = document.createElement('div');
    h.id = 'ocBanners';
    h.className = 'oc-banners';
    h.setAttribute('aria-live', 'polite');
    const main = document.querySelector('main');
    if (main && main.parentNode) main.parentNode.insertBefore(h, main); else document.body.prepend(h);
  }
  return h;
}

async function ocBanners(session) {
  if (session) OC.session = session;
  const s = OC.session;
  if (!s || s.viewing || !s.user || s.p.role === 'display') return;
  const uid = s.user.uid, admin = s.p.role === 'admin', approver = admin || s.p.holidayApprover === true;
  const host = ocHost();
  // Moving between pages reuses the banners worked out in the last 3 minutes instead of reading them again.
  // Calls with no argument (after an action, or the timer) always read fresh.
  const cacheKey = 'ocb:' + uid;
  if (session) {
    try {
      const c = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
      if (c && Date.now() - c.t < 3 * 60 * 1000) { host.innerHTML = c.html; host.hidden = !c.html; return; }
    } catch (_) { /* no cache */ }
  }
  const cfg = await ocCfg();
  const today = iso(new Date());
  let out = '';
  let mineAsResp = [], mineAsReq = [];
  try {
    const [r1, r2] = await Promise.all([
      db.collection('onCallCover').where('responderUserId', '==', uid).get(),
      db.collection('onCallCover').where('requesterUserId', '==', uid).get()
    ]);
    mineAsResp = r1.docs.map(d => ({ id: d.id, ...d.data() }));
    mineAsReq = r2.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (err) { console.warn('On-call requests not loaded:', err.message); }

  // 1. somebody has asked me to cover (or swap)
  const askedBy = {};
  mineAsResp.filter(d => d.status === 'pending' && d.weekStart >= addDays(today, -7)).forEach(d => { (askedBy[d.requestId] = askedBy[d.requestId] || []).push(d); });
  Object.entries(askedBy).forEach(([req, list]) => {
    const main = list.find(d => d.kind !== 'swapback') || list[0], swap = list.find(d => d.kind === 'swapback');
    out += `<div class="oc-banner ask" role="alert"><div><b>On-call cover request.</b> ${esc(main.requesterName)} is on holiday and has asked you to take their on-call week commencing <b>${esc(ocDay(main.weekStart))}</b> (${esc(ocWeekText(main.weekStart))}).${swap ? ` In return they would take your on-call week commencing <b>${esc(ocDay(swap.weekStart))}</b>.` : ''}</div>
      <div class="oc-btns"><button type="button" class="small" data-action="oc-accept" data-req="${esc(req)}">Accept</button> <button type="button" class="small red" data-action="oc-decline" data-req="${esc(req)}">Decline</button></div></div>`;
  });
  // 2. an administrator put me on call
  mineAsResp.filter(d => d.status === 'overridden' && d.ack === false && d.weekStart >= addDays(today, -7)).forEach(d => {
    out += `<div class="oc-banner info" role="status"><div><b>You are on call.</b> An administrator has put you on call for the week commencing <b>${esc(ocDay(d.weekStart))}</b> (${esc(ocWeekText(d.weekStart))}), covering for ${esc(d.originalName)}.</div>
      <div class="oc-btns"><button type="button" class="small ghost" data-action="oc-ack" data-doc="${esc(d.id)}">OK</button></div></div>`;
  });
  // 3. my cover was declined: choose somebody else
  mineAsReq.filter(d => d.kind !== 'swapback' && d.status === 'declined' && d.weekStart >= addDays(today, -7)).forEach(d => {
    const opts = cfg.people.filter(p => p.userId && p.id !== d.requesterEmployeeId && p.id !== d.coverEmployeeId).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    out += `<div class="oc-banner warn" role="alert"><div><b>${esc(d.coverName)} declined</b> to cover your on-call week commencing <b>${esc(ocDay(d.weekStart))}</b>. Your holiday cannot be approved until someone accepts. Please choose somebody else.</div>
      <div class="oc-btns"><label class="sr-only" for="ocr-${esc(d.id)}">Ask someone else</label><select id="ocr-${esc(d.id)}" data-ocre="${esc(d.id)}"><option value="">Choose…</option>${opts}</select> <button type="button" class="small" data-action="oc-renominate" data-doc="${esc(d.id)}">Ask</button></div></div>`;
  });

  // 4. for administrators and holiday approvers: holiday requests that clash with an on-call week
  if (approver) {
    try {
      const pend = (await db.collection('holidayRequests').where('status', '==', 'pending').get()).docs.map(d => ({ id: d.id, ...d.data() })).filter(x => Array.isArray(x.onCallWeeks) && x.onCallWeeks.length);
      const covers = await ocCoversFor(pend.map(x => x.id));
      const rows = pend.map(x => {
        const bad = (covers[x.id] || []).filter(d => d.kind !== 'swapback' && d.status !== 'accepted' && d.status !== 'overridden');
        return { x, bad, all: covers[x.id] || [] };
      }).filter(r => r.bad.length || !r.all.length);
      if (rows.length) {
        out += `<div class="oc-banner warn" role="alert"><div><b>On-call clash.</b> ${rows.length === 1 ? 'A holiday request covers' : rows.length + ' holiday requests cover'} an on-call week and the cover is not confirmed yet:<ul>${rows.map(r => {
          const who = (r.all[0] && r.all[0].requesterName) || 'Someone';
          const what = r.bad.length ? r.bad.map(d => `week commencing ${esc(ocDay(d.weekStart))}: ${ocStateText(d)}`).join('; ') : 'cover details missing';
          return `<li><b>${esc(who)}</b>, ${esc(dateGB(r.x.startDate))}${r.x.endDate !== r.x.startDate ? ' to ' + esc(dateGB(r.x.endDate)) : ''}: ${what}</li>`;
        }).join('')}</ul></div><div class="oc-btns"><a class="btn small" href="admin.html">Open Approvals</a></div></div>`;
      }
    } catch (err) { console.warn('On-call clashes not loaded:', err.message); }
  }
  // 5. administrators: the rota has not been saved yet
  if (admin && !cfg.saved) {
    out += `<div class="oc-banner info" role="status"><div><b>On-call rota.</b> The on-call list has not been saved yet, so swaps and cover requests cannot be used. Open <a href="admin-tools.html#ocCard">Admin Tools</a> and press Save on the On-call rota card.</div></div>`;
  }
  host.innerHTML = out;
  host.hidden = !out;
  try { sessionStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), html: out })); } catch (_) { /* storage full or blocked */ }
}

// Accept or decline everything one person has been asked for on one holiday request (the week and any swap)
async function ocRespond(reqId, status) {
  try {
    const uid = OC.session.user.uid;
    const snap = await db.collection('onCallCover').where('responderUserId', '==', uid).get();
    const batch = db.batch();
    snap.docs.filter(d => d.data().requestId === reqId && d.data().status === 'pending').forEach(d => batch.update(d.ref, { status, respondedAt: TS() }));
    await batch.commit();
  } catch (err) { alert('Could not save your answer: ' + (err.code || err.message)); }
  OC.ranges = {};
  ocBanners();
}

async function ocRenominate(docId) {
  const sel = document.querySelector(`[data-ocre="${docId}"]`);
  if (!sel || !sel.value) { alert('Choose who to ask first.'); return; }
  const p = OC.cfg.people.find(x => x.id === sel.value);
  try {
    const old = (await db.collection('onCallCover').doc(docId).get()).data();
    // remove the declined request (and any swap offered to that person), then create the new one
    const gone = db.batch();
    (await db.collection('onCallCover').where('pairOf', '==', docId).get()).docs.forEach(d => gone.delete(d.ref));
    gone.delete(db.collection('onCallCover').doc(docId));
    await gone.commit();
    await db.collection('onCallCover').doc(docId).set({ ...old, coverEmployeeId: p.id, coverName: p.name, coverInitials: p.initials, coverUserId: p.userId, responderUserId: p.userId, status: 'pending', createdAt: TS() });
  } catch (err) { alert('Could not ask them: ' + (err.code || err.message)); }
  OC.ranges = {};
  ocBanners();
}

async function ocAck(docId) {
  try { await db.collection('onCallCover').doc(docId).update({ ack: true }); } catch (err) { console.warn(err.message); }
  ocBanners();
}

Object.assign(ACTIONS, {
  'oc-accept': el => ocRespond(el.dataset.req, 'accepted'),
  'oc-decline': el => ocRespond(el.dataset.req, 'declined'),
  'oc-renominate': el => ocRenominate(el.dataset.doc),
  'oc-ack': el => ocAck(el.dataset.doc),
  'oc-assign': el => ocAssign(el.dataset.doc),
  'oc-force': el => ocForce(el.dataset.id)
});

// guard() calls this once the person is signed in
window.ONCALL_HOOK = s => {
  ocBanners(s).catch(err => console.warn('On-call banners:', err.message));
  // Approvers' banners are re-read every 10 minutes, and only while the tab is on screen
  if (s && s.p && (s.p.role === 'admin' || s.p.holidayApprover === true)) setInterval(() => { if (!document.hidden) ocBanners().catch(() => {}); }, 10 * 60 * 1000);
};

/* ---------- Admin Tools: the on-call rota ---------- */

const OCA = { people: [], emps: [] };

function ocaRender() {
  const list = $('ocList');
  list.innerHTML = OCA.people.map((p, i) => `<li>
      <span class="oc-n">${i + 1}</span> <b>${esc(p.name)}</b>${p.userId ? '' : ' <small class="unpaid">(no login yet)</small>'}
      <span class="oc-ctl">
        <button type="button" class="small ghost" data-action="oca-up" data-i="${i}" aria-label="Move ${esc(p.name)} up"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="small ghost" data-action="oca-down" data-i="${i}" aria-label="Move ${esc(p.name)} down"${i === OCA.people.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" class="small red" data-action="oca-del" data-i="${i}" aria-label="Remove ${esc(p.name)}">Remove</button>
      </span></li>`).join('') || '<li class="empty">Nobody on the rota yet.</li>';
  const used = new Set(OCA.people.map(p => p.id));
  $('ocAdd').innerHTML = '<option value="">Add someone…</option>' + OCA.emps.filter(e => !used.has(e.id)).map(e => `<option value="${esc(e.id)}">${esc(e.displayName)}</option>`).join('');
  // the next few weeks, so the order can be checked at a glance
  const start = mondayOf($('ocStart').value || OC_START), n = OCA.people.length;
  $('ocPreview').innerHTML = n ? Array.from({ length: 8 }, (_, k) => `<tr><td>${esc(ocDay(addDays(start, 7 * k)))}</td><td>${esc(OCA.people[k % n].name)}</td></tr>`).join('') : '<tr><td colspan="2" class="empty">Add people to see the order.</td></tr>';
}

async function initOnCallCard() {
  if (!$('ocCard')) return;
  try {
    const es = await db.collection('employees').get();
    OCA.emps = es.docs.map(d => normEmp(d.id, d.data())).filter(e => e.hasName && e.userId).sort((a, b) => a.displayName.localeCompare(b.displayName));
    const byName = n => OCA.emps.find(e => e.displayName.trim().toLowerCase() === n.toLowerCase());
    const snap = await db.doc('settings/oncall').get();
    if (snap.exists && Array.isArray(snap.data().people) && snap.data().people.length) {
      $('ocStart').value = snap.data().start || OC_START;
      OCA.people = snap.data().people.map(p => { const e = OCA.emps.find(x => x.id === p.id); return { id: p.id, name: e ? e.displayName : p.name, initials: e ? e.initials : p.initials, userId: e ? e.userId : p.userId }; });
    } else {
      $('ocStart').value = OC_START;
      const missing = [];
      OCA.people = OC_DEFAULT_NAMES.map(n => { const e = byName(n); if (!e) missing.push(n); return e ? { id: e.id, name: e.displayName, initials: e.initials, userId: e.userId } : { id: '', name: n, initials: makeInitials(n, new Set()), userId: '' }; });
      say('ocNote', missing.length ? `Not saved yet. These names were not found among the employees: ${missing.join(', ')}. Check the spelling on the Employees page.` : 'Not saved yet. This is the standard list: press Save to start using it.');
    }
    ocaRender();
    $('ocStart').onchange = () => { $('ocStart').value = mondayOf($('ocStart').value || OC_START); ocaRender(); };
  } catch (err) { say('ocNote', 'Could not load the on-call rota: ' + (err.code || err.message), 'error'); }
}

Object.assign(ACTIONS, {
  'oca-up': el => { const i = Number(el.dataset.i); if (i > 0) { [OCA.people[i - 1], OCA.people[i]] = [OCA.people[i], OCA.people[i - 1]]; ocaRender(); } },
  'oca-down': el => { const i = Number(el.dataset.i); if (i < OCA.people.length - 1) { [OCA.people[i + 1], OCA.people[i]] = [OCA.people[i], OCA.people[i + 1]]; ocaRender(); } },
  'oca-del': el => { OCA.people.splice(Number(el.dataset.i), 1); ocaRender(); },
  'oca-add': () => {
    const e = OCA.emps.find(x => x.id === $('ocAdd').value);
    if (!e) return;
    OCA.people.push({ id: e.id, name: e.displayName, initials: e.initials, userId: e.userId });
    ocaRender();
  },
  'oca-save': async () => {
    const missing = OCA.people.filter(p => !p.id);
    if (missing.length) return say('ocNote', `Remove or replace these before saving (no employee record found): ${missing.map(p => p.name).join(', ')}.`, 'error');
    if (!OCA.people.length) return say('ocNote', 'Add at least one person.', 'error');
    try {
      await db.doc('settings/oncall').set({ start: mondayOf($('ocStart').value || OC_START), people: OCA.people.map(p => ({ id: p.id, name: p.name, initials: p.initials, userId: p.userId })), updatedAt: TS() });
      OC.cfg = null;
      say('ocNote', 'Saved. Calendars and the planner now use this order.', 'ok');
    } catch (err) { say('ocNote', 'Could not save: ' + (err.code || err.message), 'error'); }
  }
});

{ const prev = INIT['ad-tools']; INIT['ad-tools'] = async () => { await prev(); await initOnCallCard(); }; }

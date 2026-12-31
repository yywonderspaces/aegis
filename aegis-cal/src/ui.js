// The Aegis Cal window. Everything that touches Apple Calendar goes through `bridge` (mac/main.swift).
(() => {
  const DAY = 86400000, LOOK_AHEAD = 42;
  const native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.cal;
  const bridge = window.demoBridge || (async (method, args = {}) => {
    const r = await native.postMessage({ method, args: JSON.stringify(args) });
    return r === null || r === undefined ? null : JSON.parse(r);
  });

  /* ---- Aegis (read only) ---- */
  let session = null;
  async function auth(grant, body) {
    const res = await fetch(`${Aegis.SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST', headers: { apikey: Aegis.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(out.error_description || out.msg || 'Sign-in failed.'); e.auth = res.status === 400 || res.status === 401 || res.status === 403; throw e; }
    session = { access: out.access_token, refresh: out.refresh_token, until: Date.now() + (out.expires_in || 3600) * 1000 };
    await bridge('saveSession', { value: session.refresh });
  }
  async function loadAegis() {
    if (window.demoAegis) return window.demoAegis();
    if (!session) {
      const refresh = await bridge('loadSession');
      if (!refresh) { const e = new Error('Sign in to Aegis.'); e.auth = true; throw e; }
      await auth('refresh_token', { refresh_token: refresh });
    } else if (Date.now() > session.until - 60000) await auth('refresh_token', { refresh_token: session.refresh });
    const res = await fetch(`${Aegis.SUPABASE_URL}/rest/v1/aegis_data?id=eq.${Aegis.SUPABASE_ROW_ID}&select=data`, {
      headers: { apikey: Aegis.SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access}` } });
    if (res.status === 401) { session.until = 0; throw new Error('Aegis sign-in expired. Sync again.'); }
    if (!res.ok) throw new Error(`Aegis could not be read (${res.status}).`);
    const rows = await res.json();
    if (!rows[0]) throw new Error('Aegis returned no data, so nothing was changed.');
    return rows[0].data || {};
  }

  /* ---- state ---- */
  const S = { tab: 'appointments', access: null, signedIn: null, busy: false, error: '', message: '', clients: [], settings: { ...Aegis.DEFAULT_SETTINGS },
    calendars: [], events: [], own: [], items: [], follow: [], kept: [], apptKept: [], selected: null, showAll: false, lastSync: null };
  let P = { calendars: null, followOn: false, reviews: false, birthdays: false, auto: false, events: {}, follow: {}, appts: {}, lastProducts: {} };
  const savePrefs = () => bridge('saveState', { value: JSON.stringify(P) });
  const pref = (key) => (P.events[key] = P.events[key] || {});

  function planAppts() {
    const existing = S.own.filter(o => o.tag.startsWith('appt/')).map(o => ({ ...o, id: o.tag.slice(5) }));
    const others = S.events.map(e => {
      const p = P.events[e.key] || {}, m = Core.matchClient(e, S.clients);
      return { start: e.start, clientId: p.clientId || (m.client && m.client.id) };
    });
    const plan = Core.planAppointments(Core.collectAppointments(S.clients), existing, P.appts, others, S.clients.length > 0, Date.now());
    S.apptKept = plan.kept;
    return plan;
  }
  // Appointments scheduled in Aegis live in the Aegis Cal calendar, shown where they really are now.
  function apptEvents() {
    const skip = new Set(planAppts().kept.filter(k => k.why !== 'moved').map(k => k.id));
    return Core.collectAppointments(S.clients).filter(a => a.end >= Date.now() && !skip.has(a.id)).map(a => {
      const o = S.own.find(x => x.tag === `appt/${a.id}`);
      const now = o && P.appts[a.id] === a.sig ? { start: o.start, end: o.end } : {};
      return { key: `appt/${a.id}`, own: true, exists: !!o, sig: a.sig, id: a.id, client: a.client, kind: a.kind, title: a.title, start: a.start, end: a.end, location: a.location, notes: o ? o.notes : '',
        allDay: false, attendees: [], hasInvitees: false, hasAlert: true, writable: true, calendar: 'Aegis Cal', ...now };
    });
  }

  function buildItems() {
    S.items = [...S.events, ...apptEvents()].sort((a, b) => a.start - b.start).map(event => {
      const p = P.events[event.key] || {};
      const m = event.own ? { client: event.client, options: [] } : Core.matchClient(event, S.clients);
      const chosen = !event.own && p.clientId && p.clientId !== 'none' ? S.clients.find(c => c.id === p.clientId) : null;
      const client = p.clientId === 'none' && !event.own ? null : chosen || m.client;
      const choice = p.choice || Core.defaultChoice(event, client, S.settings);
      const wanted = client ? Core.buildBlock(client, S.settings, choice) : '';
      const separate = event.hasInvitees || !event.writable;
      const prep = S.own.find(o => o.tag === `prep/${event.key}`);
      const seen = separate ? (prep ? prep.notes : '') : event.notes;
      const state = client ? Core.noteState(seen, wanted, p.written) : 'none';
      // Someone was invited after the note was written: they may be able to read it.
      const exposed = event.hasInvitees && !!Core.readNotes(event.notes).block;
      return { key: event.key, event, client, maybe: !client && p.clientId !== 'none' ? m.options : [], choice, wanted, separate, prep, state, exposed, written: p.written };
    });
    if (S.selected && !S.items.some(i => i.key === S.selected)) S.selected = null;
  }

  async function writeItem(item) {
    const e = item.event;
    if (e.own) {
      await bridge('saveOwn', { tag: e.key, title: e.title, start: e.start, end: e.end, location: e.location, busy: true, alerts: [-86400, -3600], notes: Core.writeNotes(e.notes, item.wanted) });
      P.appts[e.id] = e.sig;
    } else if (item.separate) await bridge('saveOwn', { tag: `prep/${item.key}`, title: `Prep: ${e.title}`, start: e.start, end: e.end, notes: item.wanted });
    else await bridge('writeNotes', { eventId: e.eventId, start: e.start, expected: e.notes, notes: Core.writeNotes(e.notes, item.wanted) });
    Object.assign(pref(item.key), { clientId: item.client.id, choice: item.choice, written: item.wanted });
    await savePrefs();
  }
  async function clearItem(item) {
    const e = item.event;
    if (e.own) await bridge('saveOwn', { tag: e.key, title: e.title, start: e.start, end: e.end, location: e.location, busy: true, notes: Core.readNotes(e.notes).own });
    else if (Core.readNotes(e.notes).block && e.writable) await bridge('writeNotes', { eventId: e.eventId, start: e.start, expected: e.notes, notes: Core.readNotes(e.notes).own });
    if (item.prep && !item.exposed) await bridge('deleteOwn', { tag: item.prep.tag });
    delete pref(item.key).written;
    await savePrefs();
  }

  async function applyAppts() {
    const plan = planAppts();
    for (const w of [...plan.create, ...plan.update]) {
      const key = `appt/${w.id}`, p = pref(key), o = S.own.find(x => x.tag === key), notes = o ? o.notes : '';
      // A different type of appointment needs a fresh agenda and gaps.
      if (!p.choice || p.choice.kind !== w.kind) p.choice = { ...Core.defaultChoice(w, w.client, S.settings), products: (p.choice || {}).products || {}, extra: (p.choice || {}).extra || '' };
      const block = Core.buildBlock(w.client, S.settings, p.choice);
      const mine = !o || (p.written && Core.noteState(notes, block, p.written) !== 'edited'); // leave notes changed by hand alone
      await bridge('saveOwn', { tag: key, title: w.title, start: w.start, end: w.end, location: w.location, busy: true, alerts: [-86400, -3600], notes: mine ? Core.writeNotes(notes, block) : notes });
      if (mine) p.written = block;
      P.appts[w.id] = w.sig;
      await savePrefs();
    }
    for (const e of plan.remove) { await bridge('deleteOwn', { tag: e.tag, eventId: e.eventId }); delete P.appts[e.id]; delete P.events[e.tag]; }
    if (plan.remove.length) await savePrefs();
    return plan.create.length + plan.update.length + plan.remove.length;
  }

  function planFollow() {
    const wanted = Core.collectFollowUps(S.clients, S.settings, { reviews: P.reviews, birthdays: P.birthdays });
    const existing = S.own.filter(o => o.tag.startsWith('follow/')).map(o => ({ ...o, id: o.tag.slice(7) }));
    S.follow = wanted;
    const plan = Core.planFollowUps(wanted, existing, P.follow, S.clients.length > 0);
    S.kept = plan.kept;
    return plan;
  }
  async function applyFollow(plan) {
    for (const w of [...plan.create, ...plan.update]) {
      await bridge('saveOwn', { tag: `follow/${w.id}`, title: w.title, date: w.date, notes: w.notes });
      P.follow[w.id] = { due: w.due, date: w.date };
    }
    for (const e of plan.remove) { await bridge('deleteOwn', { tag: e.tag, eventId: e.eventId }); if (!S.follow.some(w => w.id === e.id)) delete P.follow[e.id]; }
    await savePrefs();
    return plan.create.length + plan.update.length + plan.remove.length;
  }

  async function read() {
    const data = await loadAegis();
    S.signedIn = true;
    S.clients = Array.isArray(data.clients) ? data.clients.filter(c => c && c.id) : [];
    S.settings = { ...Aegis.DEFAULT_SETTINGS, ...(data.settings || {}) };
    S.calendars = await bridge('calendars');
    if (!P.calendars) return;
    const from = new Date(); from.setHours(0, 0, 0, 0);
    S.events = await bridge('events', { start: +from, end: +from + LOOK_AHEAD * DAY, calendars: P.calendars });
    S.own = await bridge('ownEvents');
    S.window = [+from, +from + LOOK_AHEAD * DAY];
    buildItems();
  }

  let again = false;
  async function sync(write) {
    if (S.busy) { again = true; return; }
    S.busy = true; S.error = ''; render();
    try {
      await read();
      if (write && P.calendars) {
        let n = await applyAppts();
        if (n) { S.own = await bridge('ownEvents'); buildItems(); }
        const problems = [];
        for (const item of S.items) {
          const moved = item.prep && item.separate && (item.prep.start !== item.event.start || item.prep.end !== item.event.end);
          if (item.written && item.client && (item.state === 'changed' || (moved && item.state === 'same'))) {
            try { await writeItem(item); n++; } catch (e) { problems.push(`${item.event.title}: ${e.message || e}`); }
          }
        }
        for (const o of S.own) { // the appointment was cancelled, so its prep entry goes too
          if (o.tag.startsWith('prep/') && o.start >= S.window[0] && o.end <= S.window[1] && !S.events.some(e => `prep/${e.key}` === o.tag) && P.events[o.tag.slice(5)]) { await bridge('deleteOwn', { tag: o.tag }); n++; }
        }
        const plan = planFollow();
        if (P.followOn) n += await applyFollow(plan);
        S.message = n ? `${n} calendar ${n === 1 ? 'entry' : 'entries'} updated` : 'Everything is up to date';
        await read();
        if (problems.length) S.error = `Could not update ${problems.join('; ')}`;
      }
      planFollow();
      S.lastSync = new Date();
    } catch (e) {
      if (e.auth) S.signedIn = false; else S.error = String(e.message || e);
    }
    S.busy = false; render(true);
    if (again) { again = false; setTimeout(() => sync(P.auto), 1500); }
  }
  async function act(fn, message) {
    if (S.busy) return;
    S.busy = true; S.error = ''; S.message = ''; render();
    try { await fn(); S.message = message; } catch (e) { S.error = String(e.message || e); }
    try { await read(); planFollow(); } catch (e) { S.error = S.error || String(e.message || e); }
    S.busy = false; render();
  }

  /* ---- drawing: text only ever goes in through textContent ---- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false).map(k => k instanceof Node ? k : String(k)));
    return el;
  }
  const dayName = (ms) => new Date(ms).toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = (ms) => new Date(ms).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' });
  const STATE = { new: ['No notes yet', 'todo'], same: ['Notes in calendar', 'ok'], changed: ['Notes need updating', 'warn'], edited: ['Edited in Calendar', 'warn'], none: ['Who is this with?', 'todo'] };

  function render(background) {
    const root = document.getElementById('app'), at = document.activeElement;
    if (background && at && /INPUT|TEXTAREA|SELECT/.test(at.tagName) && at.type !== 'checkbox') return; // never pull a field away mid-typing
    const old = root.querySelector('.list'), oldDetail = root.querySelector('.detail'), top = old ? old.scrollTop : 0, dTop = oldDetail ? oldDetail.scrollTop : 0;
    root.replaceChildren(...view());
    const list = root.querySelector('.list'); if (list) list.scrollTop = top;
    const detail = root.querySelector('.detail'); if (detail && !S.fresh) detail.scrollTop = dTop;
    S.fresh = false;
  }

  function view() {
    if (S.access !== 'full') return [welcome('Connect Apple Calendar', 'Aegis Cal reads your appointments and adds notes to them. Your calendar stays in Apple Calendar.',
      S.access === 'denied' ? h('p', { className: 'error' }, 'Calendar access is off. Turn on full access for Aegis Cal in System Settings, Privacy & Security, Calendars. Then reopen Aegis Cal.')
        : h('button', { className: 'primary', onclick: async () => { S.access = await bridge('requestAccess'); if (S.access === 'full') sync(false); render(); } }, 'Allow calendar access'))];
    if (S.signedIn === false) return [signIn()];
    if (S.signedIn === null) return [welcome('Aegis Cal', S.error || 'Reading Aegis and your calendar…', S.error && h('button', { className: 'primary', onclick: () => sync(false) }, 'Try again'))];
    if (!P.calendars) return [welcome('Which calendars hold client appointments?', 'Notes are only added to appointments in the calendars you tick. Leave out any calendar you share, because other people on it can read the notes.', calendarPicker(true))];
    const tab = (id, label, n) => h('button', { className: S.tab === id ? 'tab on' : 'tab', onclick: () => { S.tab = id; render(); } }, label, n ? h('span', { className: 'count' }, n) : null);
    const KEPT = { moved: 'You moved this in Apple Calendar. Change it in Aegis too.', deleted: 'You deleted this in Apple Calendar. Cancel it in Aegis too.' };
    const tips = [...S.apptKept.filter(k => KEPT[k.why]).map(k => ({ title: k.title, start: k.start, text: KEPT[k.why] })), ...Core.calendarTips(S.items)];
    return [
      h('header', {}, h('h1', {}, 'Aegis Cal'),
        h('nav', {}, tab('appointments', 'Appointments', S.items.filter(i => i.client && i.state !== 'same').length), tab('follow', 'Follow-ups', S.follow.length), tab('tips', 'Suggestions', tips.length), tab('settings', 'Settings')),
        h('span', { className: 'status' }, S.busy ? 'Syncing…' : S.message || (S.lastSync ? `Synced ${time(+S.lastSync)}` : '')),
        h('button', { className: 'primary', disabled: S.busy, onclick: () => sync(true) }, 'Sync now')),
      S.error ? h('p', { className: 'error bar' }, S.error) : '',
      { appointments, follow, tips: () => tipsView(tips), settings }[S.tab](),
    ];
  }
  const welcome = (title, text, ...kids) => h('main', { className: 'welcome' }, h('h1', {}, title), h('p', {}, text), ...kids);

  function signIn() {
    const email = h('input', { type: 'email', placeholder: 'Email', autocomplete: 'username' }), pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
    const problem = h('p', { className: 'error' });
    return welcome('Sign in to Aegis', 'Use the same email and password as Aegis. Your password is not saved.', h('form', { onsubmit: async (ev) => {
      ev.preventDefault(); problem.textContent = '';
      try { await auth('password', { email: email.value.trim(), password: pass.value }); S.signedIn = null; sync(false); } catch (e) { problem.textContent = e.message; }
    } }, email, pass, h('button', { className: 'primary' }, 'Sign in'), problem));
  }

  function calendarPicker(first) {
    const picked = new Set(P.calendars || []);
    return h('div', { className: 'calendars' }, S.calendars.map(c => h('label', {}, h('input', { type: 'checkbox', checked: picked.has(c.id), onchange: (e) => { e.target.checked ? picked.add(c.id) : picked.delete(c.id); if (!first) { P.calendars = [...picked]; savePrefs(); } } }),
      h('i', { style: `background:${/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#888'}` }), c.title, h('small', {}, c.source, c.writable ? '' : ', read only'))),
      first ? h('button', { className: 'primary', onclick: () => { if (!picked.size) return; P.calendars = [...picked]; savePrefs(); sync(false); } }, 'Continue') : null);
  }

  function appointments() {
    const shown = S.items.filter(i => S.showAll || i.client || i.maybe.length), hidden = S.items.length - S.items.filter(i => i.client || i.maybe.length).length;
    const list = h('div', { className: 'list' });
    let day = '';
    for (const i of shown) {
      const d = dayName(i.event.start);
      if (d !== day) { list.append(h('h3', {}, d)); day = d; }
      const [label, tone] = i.exposed ? ['Invitees may see notes', 'bad'] : STATE[i.state];
      list.append(h('button', { className: S.selected === i.key ? 'row on' : 'row', onclick: () => { S.selected = i.key; S.fresh = true; render(); } },
        h('span', { className: 'when' }, i.event.allDay ? 'All day' : time(i.event.start)), h('span', { className: 'what' }, h('b', {}, i.event.title || 'Untitled'), h('small', {}, i.client ? `${i.client.name} · ${i.choice.kind}` : 'No client chosen')),
        h('span', { className: `pill ${tone}` }, label)));
    }
    if (!shown.length) list.append(h('p', { className: 'empty' }, `No client appointments in the next ${LOOK_AHEAD / 7} weeks. Schedule one from the client's page in Aegis, or put the client's name in the title in Apple Calendar.`));
    if (hidden) list.append(h('button', { className: 'link', onclick: () => { S.showAll = !S.showAll; render(); } }, S.showAll ? 'Hide other events' : `Show ${hidden} other ${hidden === 1 ? 'event' : 'events'}`));
    const item = S.items.find(i => i.key === S.selected);
    return h('main', { className: 'split' }, list, item ? detail(item) : h('div', { className: 'detail' }, h('p', { className: 'empty' }, 'Choose an appointment to prepare for it.')));
  }

  function detail(item) {
    const e = item.event, c = item.client;
    const change = (patch, redraw = true) => {
      const p = pref(item.key);
      p.choice = { ...item.choice, ...patch }; if (c && !item.event.own) p.clientId = c.id;
      savePrefs(); buildItems();
      item = S.items.find(i => i.key === item.key);
      if (redraw) render(); else { preview.textContent = item.wanted; }
    };
    const setClient = (id) => { const p = pref(item.key); p.clientId = id; delete p.choice; savePrefs(); buildItems(); render(); };
    const names = [...S.clients].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const who = h('select', { onchange: (ev) => setClient(ev.target.value) }, !c && (P.events[item.key] || {}).clientId !== 'none' ? h('option', { value: '' }, 'Choose a client') : null, h('option', { value: 'none' }, 'Not a client appointment'), names.map(n => h('option', { value: n.id, selected: c && n.id === c.id }, n.name)));
    if (!c) who.value = (P.events[item.key] || {}).clientId === 'none' ? 'none' : '';
    const box = h('div', { className: 'detail' }, h('h2', {}, e.title || 'Untitled'),
      h('p', { className: 'muted' }, dayName(e.start), e.allDay ? '' : `, ${time(e.start)} to ${time(e.end)}`, e.location ? ` · ${e.location}` : '', ` · ${e.calendar}`),
      h('div', { className: 'pair' }, e.own ? h('div', { className: 'field' }, 'Client', h('span', {}, `${c.name}, scheduled in Aegis`)) : h('label', { className: 'field' }, 'Client', who),
        c ? h('label', { className: 'field' }, 'Type of appointment', h('select', { onchange: (ev) => { const kind = ev.target.value; change({ kind, gapIds: Core.defaultGapIds(kind, Core.usableGaps(c, S.settings)) }); } }, Core.KINDS.map(k => h('option', { selected: k === item.choice.kind }, k)))) : null));
    if (!c) {
      if (item.maybe.length) box.append(h('p', {}, 'Could be with:'), h('div', { className: 'choices' }, item.maybe.slice(0, 6).map(m => h('button', { onclick: () => setClient(m.id) }, m.name))));
      return box;
    }
    const gaps = Core.usableGaps(c, S.settings);
    box.append(h('h3', {}, 'Gaps to close'), gaps.length ? '' : h('p', { className: 'muted' }, 'Aegis shows no open gaps.'));
    const options = h('datalist', { id: 'products' }, Core.productNames().map(n => h('option', { value: n })));
    box.append(options);
    for (const g of gaps) {
      const on = item.choice.gapIds.includes(g.id), last = P.lastProducts[g.id], current = item.choice.products[g.id] || '';
      const field = on ? h('input', { type: 'text', value: current, 'aria-label': `Solution for ${g.label}`, placeholder: Core.ACTIONS[g.id] || 'Choose the product or solution', oninput: (ev) => change({ products: { ...item.choice.products, [g.id]: ev.target.value } }, false),
        onchange: (ev) => { const v = ev.target.value.trim(); if (v) { P.lastProducts[g.id] = v; savePrefs(); } } }) : null;
      if (field) field.setAttribute('list', 'products');
      box.append(h('div', { className: 'gap' }, h('label', {}, h('input', { type: 'checkbox', checked: on, onchange: (ev) => change({ gapIds: ev.target.checked ? [...item.choice.gapIds, g.id] : item.choice.gapIds.filter(x => x !== g.id) }) }), h('span', {}, g.label, h('small', {}, g.reason))),
        field, on && !current && last ? h('button', { className: 'link', onclick: () => change({ products: { ...item.choice.products, [g.id]: last } }) }, `Use ${last}, your last choice`) : null));
    }
    box.append(h('label', { className: 'field' }, 'Anything else for this appointment', h('textarea', { rows: 2, value: item.choice.extra || '', oninput: (ev) => change({ extra: ev.target.value }, false) })));
    const preview = h('pre', {}, item.wanted);
    box.append(h('h3', {}, item.separate ? 'Goes into a separate private entry' : 'Goes into the appointment notes'));
    if (item.exposed) box.append(h('p', { className: 'error' }, 'Someone is invited to this appointment and may be able to read the notes already in it. Remove them now.'));
    else if (e.hasInvitees) box.append(h('p', { className: 'muted' }, 'Other people are invited, and invitees can read an appointment\'s notes. Aegis Cal keeps these in your own Aegis Cal calendar at the same time.'));
    else if (!e.writable) box.append(h('p', { className: 'muted' }, 'This calendar is read only, so the notes go into your Aegis Cal calendar at the same time.'));
    if (item.state === 'edited' && !item.exposed) box.append(h('p', { className: 'warn' }, 'These notes were changed in Apple Calendar, so syncing leaves them alone. Updating here replaces that change. Your own notes outside the Aegis Cal section stay.'));
    box.append(preview, h('div', { className: 'actions' },
      item.exposed ? h('button', { className: 'primary', disabled: S.busy, onclick: () => act(() => clearItem(item), 'Notes removed') }, 'Remove notes from the invitation')
        : h('button', { className: 'primary', disabled: S.busy, onclick: () => act(() => writeItem(S.items.find(i => i.key === item.key)), 'Notes added to your calendar') }, item.state === 'new' ? 'Add to calendar' : 'Update calendar'),
      !item.exposed && item.state !== 'new' ? h('button', { disabled: S.busy, onclick: () => act(() => clearItem(item), 'Notes removed') }, 'Remove notes') : null));
    const brief = Core.briefFor(c, S.settings);
    box.append(h('h3', {}, 'Good to know'), h('p', { className: 'muted' }, 'Only shown here, not added to your calendar.'), h('dl', {}, brief.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
    return box;
  }

  function follow() {
    const kept = Object.fromEntries(S.kept.map(k => [k.id, k]));
    return h('main', { className: 'page' }, h('h2', {}, 'Follow-ups from Aegis'),
      h('p', { className: 'muted' }, P.followOn ? 'These are all-day entries in your Aegis Cal calendar with a 9 am alert. They change when Aegis changes.' : 'Follow-up dates from Referrals and Projects. Turn this on to put them in a new calendar named Aegis Cal, with a 9 am alert.'),
      h('div', { className: 'actions' }, h('button', { className: P.followOn ? '' : 'primary', disabled: S.busy, onclick: () => { P.followOn = !P.followOn; savePrefs(); P.followOn ? sync(true) : render(); } }, P.followOn ? 'Stop updating' : 'Add to my calendar'),
        h('label', { className: 'inline' }, h('input', { type: 'checkbox', checked: P.reviews, onchange: (e) => { P.reviews = e.target.checked; savePrefs(); planFollow(); render(); } }), 'Also reviews due in the next two months'),
        h('label', { className: 'inline' }, h('input', { type: 'checkbox', checked: P.birthdays, onchange: (e) => { P.birthdays = e.target.checked; savePrefs(); planFollow(); render(); } }), 'Also birthdays in the next two months')),
      S.follow.length ? S.follow.map(f => h('div', { className: 'card' }, h('b', {}, f.title), h('small', {}, Aegis.fmtDate(f.date), kept[f.id] ? (kept[f.id].why === 'moved' ? ` · You moved this to ${Aegis.fmtDate(kept[f.id].movedTo)}. Change it in Aegis too.` : ' · You deleted this from your calendar.') : ''), h('p', {}, f.notes)))
        : h('p', { className: 'empty' }, 'No open follow-up dates in Aegis.'));
  }
  function tipsView(tips) {
    return h('main', { className: 'page' }, h('h2', {}, 'Suggestions for your calendar'), tips.length ? tips.map(t => h('div', { className: 'card' }, h('b', {}, t.title), h('small', {}, `${dayName(t.start)}, ${time(t.start)}`), h('p', {}, t.text))) : h('p', { className: 'empty' }, 'Nothing to improve in the next few weeks.'));
  }
  function settings() {
    return h('main', { className: 'page' }, h('h2', {}, 'Calendars with client appointments'), h('p', { className: 'muted' }, 'Leave out any calendar you share, because other people on it can read the notes.'), calendarPicker(false),
      h('h2', {}, 'Sync'), h('label', { className: 'inline' }, h('input', { type: 'checkbox', checked: P.auto, onchange: (e) => { P.auto = e.target.checked; savePrefs(); } }), 'Sync every 15 minutes while Aegis Cal is open'),
      h('p', { className: 'muted' }, 'Syncing adds appointments you schedule in Aegis, and updates follow-ups and notes you have already added. Aegis Cal reads Aegis and never changes it.'),
      h('button', { onclick: async () => { await bridge('saveSession', { value: '' }); session = null; S.signedIn = false; S.clients = []; S.items = []; render(); } }, 'Sign out of Aegis'));
  }

  let timer;
  window.aegisCalChanged = () => { clearTimeout(timer); timer = setTimeout(() => { if (S.signedIn && S.lastSync && Date.now() - S.lastSync > 5000) sync(P.auto); }, 3000); };
  setInterval(() => { if (P.auto && S.signedIn) sync(true); }, 15 * 60000);
  (async () => {
    render();
    try { const saved = await bridge('loadState'); if (saved) P = { ...P, ...JSON.parse(saved) }; S.access = await bridge('status'); } catch (e) { S.error = String(e.message || e); }
    render();
    if (S.access === 'full') sync(P.auto);
  })();
})();

// Pure logic: no calendar, network or page access, so it can be tested on its own.
const Core = (() => {
  const START = '── Aegis Cal ──';
  const END = '── end of Aegis Cal ──';
  // The app was first called Claude Cal. Its notes are still recognised, and take the new name when next synced.
  const OLD_START = '── Claude Cal ──', OLD_END = '── end of Claude Cal ──';
  const renamed = (s) => String(s || '').split(OLD_START).join(START).split(OLD_END).join(END);
  const OPEN_CASE = ['1 - Going to Open', '2 - Already Open'];
  const KINDS = Aegis.APPOINTMENT_TYPES;

  const norm = (s) => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const hasWords = (text, words) => !!words && ` ${text} `.includes(` ${words} `);
  const sameText = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();

  /* ---- which client is this appointment with? ---- */
  // sure: the full name or an invitee's email matched exactly one client. Otherwise the user picks.
  function matchClient(event, clients) {
    const text = norm([event.title, event.location, ...(event.attendees || []).map(a => a.name)].join(' '));
    const emails = new Set((event.attendees || []).map(a => String(a.email || '').toLowerCase()).filter(Boolean));
    const strong = [], weak = [];
    for (const c of clients) {
      const name = norm(c.name), pref = norm(c.preferredName);
      const words = name.split(' ').filter(Boolean);
      if (c.email && emails.has(c.email.toLowerCase().trim())) strong.push(c);
      else if (words.length > 1 && hasWords(text, name)) strong.push(c);
      else if (pref.length > 2 && hasWords(text, pref)) weak.push(c);
      else if (words.length > 2 && words.filter(w => w.length > 1 && hasWords(text, w)).length >= 2) weak.push(c);
    }
    if (strong.length === 1) return { client: strong[0], sure: true, options: strong };
    const options = [...strong, ...weak];
    return { client: null, sure: false, options };
  }

  /* ---- what kind of appointment is it? ---- */
  const KIND_WORDS = [
    ['Claim or servicing', /\b(claims?|servicing|service|hospitali[sz]ation)\b/i],
    ['Policy delivery', /\b(policy delivery|deliver(y|ing)?|handover)\b/i],
    ['Proposal & closing', /\b(proposal|clos(e|ing)|sign(ing)?|application|submission)\b/i],
    ['Estate planning', /\b(wills?|lpa|estate|nominations?|legacy)\b/i],
    ['Investment & retirement', /\b(invest\w*|portfolio|retire\w*|cpf|srs|savings)\b/i],
    ['Protection review', /\b(protection|insurance|shield|critical illness|ci|tpd)\b/i],
    ['Annual review', /\b(annual|yearly|review)\b/i],
    ['First meeting', /\b(first meet\w*|intro\w*|fact.?find\w*|prospect)\b/i],
    ['Catch-up', /\b(catch.?up|coffee|lunch|dinner)\b/i],
  ];
  function guessKind(event, client, gaps, cases) {
    const text = client ? norm(event.title).replace(norm(client.name), ' ') : String(event.title || '');
    const byWord = KIND_WORDS.find(([, re]) => re.test(text));
    if (byWord) return byWord[0];
    if (!client) return 'Catch-up';
    if (cases.length) return 'Proposal & closing';
    if (!client.lastReviewDate && !(client.policies || []).length && !(client.investments || []).length) return 'First meeting';
    if (gaps.some(g => g.category === 'Review')) return 'Annual review';
    const top = gaps[0];
    if (!top) return 'Catch-up';
    return { Estate: 'Estate planning', Insurance: 'Protection review', Investment: 'Investment & retirement' }[top.category] || 'Annual review';
  }

  /* ---- gaps and solutions ---- */
  // Paperwork gaps have one obvious solution. Products are never chosen automatically.
  const ACTIONS = {
    will: 'Will writing', lpa: 'Make and register an LPA', cpfNomination: 'Make a CPF nomination',
    insuranceNomination: 'Complete the insurance nomination form',
  };
  const KIND_CATEGORY = { 'Estate planning': ['Estate'], 'Protection review': ['Insurance'], 'Proposal & closing': ['Insurance', 'Investment'], 'Investment & retirement': ['Investment'] };
  function usableGaps(client, settings) {
    return client ? Aegis.computeGaps(client, settings).filter(g => g.category !== 'Review' && g.id !== 'reviewDate') : [];
  }
  function defaultGapIds(kind, gaps) {
    if (['Policy delivery', 'Claim or servicing', 'Catch-up'].includes(kind)) return [];
    const cats = KIND_CATEGORY[kind];
    return (cats ? gaps.filter(g => cats.includes(g.category)) : gaps).slice(0, 3).map(g => g.id);
  }
  function openCases(client, settings) {
    const all = ((settings.businessTracking || {}).masterCases) || [];
    return client ? all.filter(c => OPEN_CASE.includes(c.status) && norm(c.clientName) === norm(client.name)) : [];
  }
  const casePlans = (c) => [c.plan, c.rider, c.secondRider, c.thirdRider].filter(Boolean).join(' + ');
  function productNames() {
    const tidy = (n) => n.split(' / ')[0].replace(/\s+-\s+Issue Age.*$/i, '').trim();
    return [...new Set([...Aegis.AIA_GAP_PRODUCT_OPTIONS, ...Aegis.BASIC_PLAN_OPTIONS.map(p => tidy(p.name)), ...Aegis.RIDER_PLAN_OPTIONS.map(p => tidy(p.name))])].sort();
  }

  /* ---- the note itself ---- */
  const AGENDA = {
    'First meeting': ['Introduce how we work together', 'Understand family, work and goals', 'List existing policies and commitments', 'Agree the next step'],
    'Annual review': ['Ask what has changed since we last met', 'Go through existing cover and savings', 'Agree which gaps to close first'],
    'Protection review': ['Go through existing cover', 'Compare cover with needs', 'Discuss how to close the gaps'],
    'Investment & retirement': ['Check goals, time frame and risk profile', 'Go through current holdings', 'Discuss how to close the gaps'],
    'Estate planning': ['Check wishes, beneficiaries and executors', 'Go through nominations, will and LPA', 'Agree documents to complete'],
    'Proposal & closing': ['Recap needs and gaps', 'Go through the proposal, costs and exclusions', 'Answer questions and complete the application if ready'],
    'Policy delivery': ['Go through the policy, exclusions and free-look period', 'Confirm nominations and payment method'],
    'Claim or servicing': ['Understand what happened or what is needed', 'Go through documents and next steps', 'Agree when to update them'],
    'Catch-up': ['Ask what is new', 'Note any changes to family, work or health'],
  };
  function agendaFor(kind, client) {
    const out = [...(AGENDA[kind] || AGENDA['Catch-up'])];
    if (client) {
      const since = client.lastReviewDate || '';
      (client.lifeEvents || []).filter(e => e.note && e.date && e.date > since && e.date <= Aegis.todayISO()).slice(-2).forEach(e => out.push(`Ask about: ${e.note}`));
      (client.todos || []).filter(t => !t.done && (t.text || '').trim()).slice(0, 5).forEach(t => out.push(`To-do: ${t.text.trim()}`));
    }
    return out;
  }
  // Things worth knowing before walking in. Shown in the app only, never written to the calendar.
  function briefFor(client, settings) {
    if (!client) return [];
    const out = [], add = (k, v) => { if (v) out.push([k, v]); };
    const age = Aegis.calcAge(client.dob), b = Aegis.nextBirthdayInfo(client.dob);
    add('About', [age !== null ? `${age}` : '', client.occupation].filter(Boolean).join(', '));
    add('Birthday', b && b.daysUntil <= 45 ? (b.daysUntil === 0 ? 'Today' : `In ${b.daysUntil} days, turning ${b.turningAge}`) : '');
    add('Family', client.dependents);
    add('Last review', client.lastReviewDate ? Aegis.fmtDate(client.lastReviewDate) : 'Never');
    add('Matters most', client.priorityNote);
    add('How to talk', [client.preferChinese ? 'Prefers Chinese' : '', client.meetingPace, client.commTone].filter(Boolean).join('. '));
    add('Open cases', openCases(client, settings).map(c => casePlans(c) || 'Plan not set').join('; '));
    const note = [...(client.notes || [])].sort((x, y) => (x.date || '').localeCompare(y.date || '')).pop();
    add('Last note', note && `${Aegis.fmtDate(note.date)}: ${note.text}`);
    const missing = [!client.dob && 'date of birth', !client.phone && 'phone', !client.riskProfile && 'risk profile', !client.policyFileReceived && 'policy file'].filter(Boolean);
    add('Still to collect', missing.join(', '));
    return out;
  }
  // choice: { kind, gapIds, products: { gapId: text }, extra }
  function defaultChoice(event, client, settings) {
    const gaps = usableGaps(client, settings), all = client ? Aegis.computeGaps(client, settings) : [];
    const kind = event.kind || guessKind(event, client, all, openCases(client, settings));
    return { kind, gapIds: defaultGapIds(kind, gaps), products: {}, extra: '' };
  }
  function solutionFor(gap, choice) {
    return (choice.products[gap.id] || '').trim() || ACTIONS[gap.id] || '';
  }
  function buildBlock(client, settings, choice) {
    const clean = (s) => renamed(s).split(START).join('').split(END).join('').trim();
    const gaps = usableGaps(client, settings).filter(g => choice.gapIds.includes(g.id));
    const cases = openCases(client, settings).map(casePlans).filter(Boolean);
    const lines = [START, `Type: ${choice.kind}`];
    if (client) lines.push(`Client: ${clean(client.name)}`);
    lines.push('', 'What we will do', ...agendaFor(choice.kind, client).map((a, i) => `${i + 1}. ${clean(a)}`));
    if (gaps.length) lines.push('', 'Gaps to close and solution', ...gaps.map(g => `• ${clean(g.label)}: ${clean(solutionFor(g, choice)) || 'solution to be decided'}`));
    if (cases.length) lines.push('', 'Open cases in Aegis', ...cases.map(c => `• ${clean(c)}`));
    if ((choice.extra || '').trim()) lines.push('', 'Also', clean(choice.extra));
    return [...lines, END].join('\n');
  }

  /* ---- the user's own notes always survive ---- */
  function readNotes(notes) {
    const text = renamed(notes).replace(/\r\n?/g, '\n');
    const s = text.indexOf(START), e = text.indexOf(END);
    if (s < 0 && e < 0) return { own: text, block: null, broken: false };
    if (s >= 0 && e > s && text.indexOf(START, s + 1) < 0 && text.indexOf(END, e + 1) < 0) {
      const before = text.slice(0, s).trimEnd(), after = text.slice(e + END.length).trimStart();
      return { own: [before, after].filter(Boolean).join('\n\n'), block: text.slice(s, e + END.length), broken: false };
    }
    // A marker was deleted or duplicated by hand: keep every word and only drop the marker lines.
    return { own: text.split(START).join('').split(END).join('').trim(), block: null, broken: true };
  }
  const writeNotes = (notes, block) => [readNotes(notes).own.trimEnd(), block].filter(Boolean).join('\n\n');
  // new: never written. same: up to date. changed: Aegis or the choices changed. edited: changed by hand in Apple Calendar.
  function noteState(notes, wanted, lastWritten) {
    const r = readNotes(notes);
    if (r.broken) return 'edited';
    if (!r.block) return lastWritten ? 'edited' : 'new';
    const old = String(notes).includes(OLD_START), untouched = !!lastWritten && sameText(r.block, renamed(lastWritten));
    if (sameText(r.block, wanted)) return old && untouched ? 'changed' : 'same';
    if (untouched) return 'changed';
    return 'edited';
  }

  /* ---- follow-ups ---- */
  function collectFollowUps(clients, settings, opts = {}) {
    const today = Aegis.todayISO(), out = [];
    const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    const push = (id, date, who, lines) => {
      const late = date < today;
      out.push({ id, due: date, date: late ? today : date, title: `${late ? 'Overdue: follow up' : 'Follow up'} ${who}`,
        notes: [late ? `Was due ${Aegis.fmtDate(date)}` : '', ...lines].filter(Boolean).join('\n') });
    };
    for (const c of clients) for (const r of c.referralsGiven || []) {
      if (!isDate(r.followUpDate) || !['New', 'Contacted', 'Met'].includes(r.status || 'New')) continue;
      push(`ref-${c.id}-${r.id}`, r.followUpDate, r.name || 'referral', [
        `Referral from ${c.name}`, `Status: ${r.status || 'New'}`, r.phone && `Phone: ${r.phone}`,
        !r.dncChecked && 'Check the Do Not Call registry before calling', r.notes]);
    }
    const byId = Object.fromEntries(clients.map(c => [c.id, c]));
    const projects = (settings.businessTracking || {}).projects || {};
    for (const def of Aegis.PROJECT_DEFS) {
      const seen = new Map(); // both parents carry the same record, so it becomes one follow-up
      for (const [cid, p] of Object.entries((projects[def.id] || {}).byClient || {})) {
        if (!byId[cid] || !isDate(p.followUpDate) || Aegis.PROJECT_CLOSED.includes(p.status)) continue;
        const k = p.updatedAt ? `${p.updatedAt}|${p.followUpDate}` : cid;
        if (seen.has(k)) seen.get(k).ids.push(cid); else seen.set(k, { p, ids: [cid] });
      }
      for (const { p, ids } of seen.values()) {
        ids.sort();
        push(`proj-${def.id}-${ids[0]}`, p.followUpDate, ids.map(i => byId[i].name).join(' & '), [def.name, `Status: ${p.status || 'To contact'}`, p.notes]);
      }
    }
    if (opts.reviews) {
      const months = Number(settings.reviewIntervalMonths) || 12, horizon = Aegis.addMonthsISO(today, 2);
      for (const c of clients) {
        if (!isDate(c.lastReviewDate) || c.lastReviewDate > today) continue;
        const due = Aegis.addMonthsISO(c.lastReviewDate, months);
        if (due >= today && due <= horizon) out.push({ id: `rev-${c.id}`, due, date: due, title: `Review due ${c.name}`, notes: `Last review ${Aegis.fmtDate(c.lastReviewDate)}` });
      }
    }
    if (opts.birthdays) {
      const horizon = Aegis.addMonthsISO(today, 2);
      for (const c of clients) {
        if (!isDate(c.dob) || c.dob > today) continue;
        const inYear = (y) => (c.dob.endsWith('-02-29') && new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1 ? `${y}-03-01` : `${y}${c.dob.slice(4)}`);
        const year = Number(today.slice(0, 4)), date = inYear(year) >= today ? inYear(year) : inYear(year + 1);
        if (date <= horizon) out.push({ id: `bday-${c.id}`, due: date, date, title: `Birthday: ${c.name}`, notes: `Turns ${Number(date.slice(0, 4)) - Number(c.dob.slice(0, 4))}. Aegis can draft the message.` });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
  // existing: events Aegis Cal made, [{ id, date, title, notes }]. memory: { id: { due, date } } as last written.
  function planFollowUps(wanted, existing, memory, canDelete) {
    const plan = { create: [], update: [], remove: [], kept: [] };
    const have = new Map();
    for (const e of existing) { if (have.has(e.id)) plan.remove.push(e); else have.set(e.id, e); }
    for (const w of wanted) {
      const e = have.get(w.id), m = memory[w.id];
      have.delete(w.id);
      if (!e) {
        // Deleted by hand in Apple Calendar: leave it deleted until the date changes in Aegis.
        if (m && m.due === w.due) plan.kept.push({ ...w, why: 'deleted' }); else plan.create.push(w);
      } else if (m && m.due === w.due && e.date !== m.date) {
        plan.kept.push({ ...w, why: 'moved', movedTo: e.date });
      } else if (e.date !== w.date || e.title !== w.title || !sameText(e.notes, w.notes)) plan.update.push({ ...w, event: e });
    }
    if (canDelete) plan.remove.push(...have.values());
    return plan;
  }

  /* ---- appointments scheduled in Aegis ---- */
  function collectAppointments(clients) {
    return clients.flatMap(c => (c.appointments || []).filter(a => a && a.id && !isNaN(Aegis.appointmentStart(a))).map(a => {
      const w = { id: a.id, client: c, kind: KINDS.includes(a.type) ? a.type : 'Catch-up', title: `${a.type || 'Appointment'}: ${c.name}`, start: Aegis.appointmentStart(a), end: Aegis.appointmentEnd(a), location: a.location || '' };
      return { ...w, sig: JSON.stringify([w.title, w.start, w.end, w.location]) };
    })).sort((a, b) => a.start - b.start);
  }
  // memory: { id: sig } as last written. Past appointments are never touched.
  // others: the user's own appointments [{ start, clientId }], so one already in the calendar is not added twice.
  function planAppointments(wanted, existing, memory, others, canDelete, now) {
    const plan = { create: [], update: [], remove: [], kept: [] };
    const have = new Map(existing.map(e => [e.id, e]));
    for (const w of wanted) {
      const e = have.get(w.id);
      have.delete(w.id);
      if (w.end < now) continue;
      const same = memory[w.id] === w.sig;
      if (!e) {
        if (same) plan.kept.push({ ...w, why: 'deleted' });
        else if (others.some(o => o.clientId === w.client.id && Math.abs(o.start - w.start) < 60000)) plan.kept.push({ ...w, why: 'already' });
        else plan.create.push(w);
      } else if (e.start !== w.start || e.end !== w.end) {
        if (same) plan.kept.push({ ...w, why: 'moved' }); else plan.update.push(w);
      } else if (!same && (e.title !== w.title || (e.location || '') !== w.location)) plan.update.push(w);
    }
    if (canDelete) plan.remove.push(...[...have.values()].filter(e => e.end >= now));
    return plan;
  }

  /* ---- suggestions about the calendar ---- */
  function calendarTips(items) {
    const tips = [], add = (e, text) => tips.push({ key: e.key, title: e.title, start: e.start, text });
    const timed = items.filter(i => !i.event.allDay).sort((a, b) => a.event.start - b.event.start);
    timed.forEach((it, i) => {
      const e = it.event, online = /zoom|teams|meet\.google|webex|phone|call|video/i.test(`${e.title} ${e.location} ${e.url || ''}`);
      const next = timed[i + 1];
      if (next && (it.client || next.client)) {
        const gap = (next.event.start - e.end) / 60000;
        if (gap < 0) add(e, `Overlaps with ${next.event.title}.`);
        else if (gap < 30 && e.location && next.event.location && norm(e.location) !== norm(next.event.location)) add(e, `Only ${Math.round(gap)} minutes to get to ${next.event.title}.`);
      }
      if (!it.client) return;
      if (!e.location && !online) add(e, 'No place set. Add an address so Apple Calendar can tell you when to leave.');
      if (!e.hasAlert) add(e, 'No alert set. An alert the day before leaves time to prepare.');
    });
    return tips;
  }

  return { START, END, KINDS, matchClient, guessKind, usableGaps, defaultGapIds, defaultChoice, openCases, casePlans, productNames, solutionFor,
    ACTIONS, agendaFor, briefFor, buildBlock, readNotes, writeNotes, noteState, collectFollowUps, planFollowUps, collectAppointments, planAppointments, calendarTips, norm };
})();

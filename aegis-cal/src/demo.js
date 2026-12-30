// Made-up clients and calendar for testing. Not part of the app.
(() => {
  const at = (d, h, m = 0) => { const x = new Date(); x.setHours(h, m, 0, 0); return +x + d * 86400000; };
  const iso = (d) => new Date(at(d, 12)).toLocaleDateString('en-CA');
  const ev = (key, title, d, h, extra = {}) => ({ key, eventId: key, title, start: at(d, h), end: at(d, h + 1), allDay: false, location: '', url: '', notes: '', attendees: [], hasInvitees: false, hasAlert: true, writable: true, calendarId: 'work', calendar: 'Work', ...extra });
  const db = window.demo = {
    clients: [
      { id: 'c1', name: 'Tan Wei Ming', dob: '1988-03-12', occupation: 'Engineer', lastReviewDate: iso(-420), dependents: 'Wife and one son', priorityNote: 'Wants the family looked after if anything happens', policies: [], investments: [], todos: [{ id: 't', text: 'Bring HealthShield comparison', done: false }], lifeEvents: [{ id: 'l', date: iso(-60), note: 'New baby' }], notes: [{ id: 'n', date: iso(-420), text: 'Prefers evening meetings' }],
        referralsGiven: [{ id: 'r1', name: 'Daniel Ong', phone: '+65 8000 0000', status: 'New', followUpDate: iso(2), notes: 'Colleague' }, { id: 'r2', name: 'Priya Nair', status: 'Contacted', followUpDate: iso(-3), dncChecked: true }] },
      { id: 'c2', name: 'Siti Aminah', preferredName: 'Mina', email: 'siti@example.com', dob: '1975-07-01', lastReviewDate: iso(-30), estate: { lpa: { done: true } }, cpf: { nominationDone: true } },
      { id: 'c3', name: 'Lim Hui Fen', dob: '1992-11-20', policyFileReceived: true, phone: '1' },
    ],
    settings: { businessTracking: { masterCases: [{ id: 'm', status: '2 - Already Open', clientName: 'Siti Aminah', plan: 'AIA Example Plan' }], projects: { sgChildSupport: { byClient: { c1: { followUpDate: iso(5), status: 'Contacted', updatedAt: 'x' } } } } } },
    events: [ev('e1', 'Review with Tan Wei Ming', 1, 10, { location: 'Tampines Mall', notes: 'Parking at B2' }), ev('e2', 'Lunch', 1, 13), ev('e3', 'Siti Aminah proposal', 2, 15, { hasInvitees: true, attendees: [{ name: 'Siti Aminah', email: 'siti@example.com' }], hasAlert: false }), ev('e4', 'Coffee with Hui Fen', 3, 9), ev('e5', '<img src=x onerror=alert(1)> Tan Wei Ming', 6, 11)],
    own: [], state: null, access: 'none', calls: [],
  };
  window.demoAegis = async () => { if (db.offline) throw new Error('Aegis could not be read (503).'); return JSON.parse(JSON.stringify({ clients: db.clients, settings: db.settings })); };
  const api = {
    status: () => db.access, requestAccess: () => (db.access = 'full'), loadState: () => db.state, saveState: (a) => { db.state = a.value; },
    loadSession: () => 'demo', saveSession: () => null,
    calendars: () => [{ id: 'work', title: 'Work', source: 'iCloud', color: '#1b7fd6', writable: true }, { id: 'home', title: 'Family', source: 'iCloud', color: '#2e9e5b', writable: true }],
    events: (a) => db.events.filter(e => a.calendars.includes(e.calendarId) && e.end > a.start && e.start < a.end), ownEvents: () => db.own,
    writeNotes: (a) => { const e = db.events.find(x => x.eventId === a.eventId); if (e.notes !== a.expected) throw new Error('changed'); if (e.hasInvitees && a.notes.includes(Core.START)) throw new Error('invitees'); e.notes = a.notes; },
    saveOwn: (a) => { const e = { eventId: a.tag, ...a, date: a.date || '' }; const i = db.own.findIndex(o => o.tag === a.tag); if (i < 0) db.own.push(e); else db.own[i] = e; },
    deleteOwn: (a) => { db.own = db.own.filter(o => o.tag !== a.tag); },
  };
  window.demoBridge = async (m, a = {}) => { db.calls.push(m); const r = api[m](a); return r === undefined ? null : JSON.parse(JSON.stringify(r)); };
})();

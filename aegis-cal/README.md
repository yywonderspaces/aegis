# Aegis Cal

A Mac app that prepares appointments in Apple Calendar using Aegis.

- Reads Aegis and never writes to it. Gap rules and plan names are taken from `../index.html` at build time.
- Adds notes only to appointments the user approves, inside a marked section. The user's own notes stay.
- Never writes notes to an appointment with invitees. Those go to a private entry in the "Aegis Cal" calendar.
- Follow-ups from Referrals and Projects become all-day entries in the "Aegis Cal" calendar.
- Appointments scheduled from a client page in Aegis (`client.appointments`) are added to the same calendar, changed and cancelled with Aegis.
- Reviews due and birthdays can be added to the same calendar (Follow-ups tab).
- After editing the source in `../index.html`, run `npm run build:aegis` so Aegis keeps its fast start.

`src/core.js` is the logic, `src/ui.js` the window, `mac/main.swift` the only code that touches the calendar.

    npm ci && npm test          # logic tests
    node test/ui.cjs            # window test with made-up clients, needs Playwright
    node test/aegis-sync.cjs    # Aegis itself: two devices saving, offline use, phone screens (see the file's first lines)
    ./mac/build.sh              # on a Mac: builds dist/Aegis Cal.app

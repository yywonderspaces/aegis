# Claude Cal

A Mac app that prepares appointments in Apple Calendar using Aegis.

- Reads Aegis and never writes to it. Gap rules and plan names are taken from `../index.html` at build time.
- Adds notes only to appointments the user approves, inside a marked section. The user's own notes stay.
- Never writes notes to an appointment with invitees. Those go to a private entry in the "Claude Cal" calendar.
- Follow-ups from Referrals and Projects become all-day entries in the "Claude Cal" calendar.

`src/core.js` is the logic, `src/ui.js` the window, `mac/main.swift` the only code that touches the calendar.

    npm ci && npm test          # logic tests
    node test/ui.cjs            # window test with made-up clients, needs Playwright
    ./mac/build.sh              # on a Mac: builds dist/Claude Cal.app

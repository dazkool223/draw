# 01: Draw on your phone

**What to build:** A person opens the page on their phone and draws on a square white canvas. The line follows their finger at once and stays smooth when they move fast. This ticket also sets up the project and the browser test harness that later tickets use.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [x] Eight solid colours and three pen sizes can be chosen
- [x] The line has an even width that does not depend on speed
- [x] Drawing never scrolls or zooms the page, and a second finger leaves no mark
- [x] The drawing has the same proportions on screens of different sizes
- [x] Finished strokes are kept as one cached picture, so only the line in progress is redrawn
- [x] The canvas stays white in dark mode
- [x] An automated browser test draws a line with pointer input and checks that it appears
- [ ] The page builds to one self-contained HTML file and can be opened on a phone
- [ ] The owner approves the static host before anything is put online

## Comments

- Built in `web/` (Vite, TypeScript, perfect-freehand). Tests: `cd web && npm test` (Chromium plus a WebKit iPhone 14 profile, 20 pass, 2 CDP multi-touch tests skipped on WebKit).
- Pinch zoom and double-tap zoom are blocked in code (touch-action, gesture events, viewport) but not covered by an automated test. Swipe scrolling and the second-finger case are tested. Verified in Chromium and Playwright WebKit only, not on real iOS Safari.
- Left unticked: "can be opened on a phone". The single HTML file builds and `npm run serve:lan` serves it, but nobody has opened it on a real phone yet. Windows Firewall may need to allow Node for the LAN address.
- Left unticked: the owner's approval of the static host.

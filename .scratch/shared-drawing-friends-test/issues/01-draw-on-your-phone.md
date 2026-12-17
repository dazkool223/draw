# 01: Draw on your phone

**What to build:** A person opens the page on their phone and draws on a square white canvas. The line follows their finger at once and stays smooth when they move fast. This ticket also sets up the project and the browser test harness that later tickets use.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Eight solid colours and three pen sizes can be chosen
- [ ] The line has an even width that does not depend on speed
- [ ] Drawing never scrolls or zooms the page, and a second finger leaves no mark
- [ ] The drawing has the same proportions on screens of different sizes
- [ ] Finished strokes are kept as one cached picture, so only the line in progress is redrawn
- [ ] The canvas stays white in dark mode
- [ ] An automated browser test draws a line with pointer input and checks that it appears
- [ ] The page builds to one self-contained HTML file and can be opened on a phone
- [ ] The owner approves the static host before anything is put online

# 03: Replay your own strokes

**What to build:** A person can watch their drawing being redrawn with their original speed and pauses. The stroke format is settled here, including removal of unneeded points, and its real size is measured. The owner then decides whether drawing is smooth enough to continue.

**Blocked by:** 02 (Erase and undo)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Pen and eraser strokes replay in order with their original timing
- [ ] Waits between strokes are cut to 0.3 seconds, and a long replay is sped up to fit 15 seconds
- [ ] Skip, or starting to draw, shows the finished drawing at once
- [ ] There is no automatic replay when reduced motion is on
- [ ] Points are simplified to within 5 units on the 10,000-unit canvas and about 50 ms of timing, with no visible change to the line
- [ ] Strokes split at the configured number of points with no visible gap
- [ ] The average size of strokes from real drawings is recorded in this ticket and compared with the estimate of 800 bytes
- [ ] **Stop point:** the owner draws fast on at least one Android phone and one iPhone, sees no stutter or missing parts, and records the decision to continue here. Tickets after this one do not start before that

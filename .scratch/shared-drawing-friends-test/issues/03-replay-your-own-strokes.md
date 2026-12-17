# 03: Replay your own strokes

**What to build:** A person can watch their drawing being redrawn with their original speed and pauses. The stroke format is settled here, including removal of unneeded points, and its real size is measured. The owner then decides whether drawing is smooth enough to continue.

**Blocked by:** 02 (Erase and undo)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [x] Pen and eraser strokes replay in order with their original timing
- [x] Waits between strokes are cut to 0.3 seconds, and a long replay is sped up to fit 15 seconds
- [x] Skip, or starting to draw, shows the finished drawing at once
- [x] There is no automatic replay when reduced motion is on
- [x] Points are simplified to within 5 units on the 10,000-unit canvas and about 50 ms of timing, with no visible change to the line
- [x] Strokes split at the configured number of points with no visible gap
- [x] The average size of strokes from real drawings is recorded in this ticket and compared with the estimate of 800 bytes
- [x] **Stop point:** the owner draws fast on at least one Android phone and one iPhone, sees no stutter or missing parts, and records the decision to continue here. Tickets after this one do not start before that

## Comments

**Stroke format (ticket 4 must store this).**
- Points are flat integer triples x, y, dt, each within a smallint. Pauses over 30,000 ms are stored as 30,000. A dropped point's time moves to the next kept point, so total time is kept.
- Smoothing happens on the phone as points arrive (weight 0.575, the old streamline 0.5), and the smoothed points are what is stored. The last point is the raw finger position, as before. perfect-freehand's own point preparation (streamline, skipping points near the start, outline thinning by `smoothing`) depends on point spacing, so it is bypassed: `getStrokeOutlinePoints` is called directly with smoothing 0 on the stored points.
- Simplification (Douglas-Peucker style, keeping first and last points): a point is dropped only if it is within 5 units of the kept segment AND the kept segment passes the point's position within 50 ms of its own moment.
- **Split parts are linked by `group` and `part`.** `group` is the id of the first part (so a line that is not split has `group` equal to its `id`), `part` is 0, 1, 2 and so on. Parts sit next to each other in order, each part starts on the previous part's last point (its dt is 0), and each holds at most 2,000 points counted after simplification. Undo, and later the database's undo, works on `group`: one tap removes all parts and counts as one of the 20. Ticket 4 needs two extra columns, `group` (uuid) and `part` (smallint), and an undo that removes by group.
- Settings live in `web/src/settings.ts` (split 2,000, gap 300 ms, total 15,000 ms, 5 units, 50 ms, 30,000 ms). `?name=value` in the URL overrides any of them, which the tests use (for example `?splitPoints=12`).

**Replay.** The Replay button replays everything over blank paper. It becomes Skip while playing. `Replayer` takes any ordered list of strokes plus an optional base painter, so ticket 11 can pass only the missed strokes and ticket 7 a single stroke. Finished strokes are painted once on an overlay canvas; only the stroke being played is reshaped each frame, with its tip interpolated between stored points. Gaps are 0.3 seconds because the real gap between strokes is not stored yet; parts of one line have no gap. Undo, drawing, a hidden page and Skip all end the replay at once. Reduced motion: nothing replays automatically at all yet, and the button still works.

**Existing tests changed.** Two tests asserted that a finished stroke was pixel-identical to the stroke while drawing (`a finished stroke looks exactly like it did while being drawn` and `the eraser shows the same picture while the finger moves as after it lifts`). Simplification now replaces the live line, so both now assert that no inked edge moves by more than one device pixel (checked at device pixel ratio 3 in the iPhone profile). Nothing else was weakened.

**Frame times (Chromium, 4x CPU throttle, script time per frame).** A 60-second stroke at 120 points per second: the first version reshaped the whole line each frame and reached 6 ms typical with spikes to 17.7 ms. It now bakes the line into an offscreen canvas in 300-point chunks and redraws only the newest chunk: median 0.8 ms, 95th percentile 2.2 ms, worst 5.9 ms, flat for the whole minute. Finishing that stroke (simplify, split, store) took about 65 ms. Replay of 500 strokes: median 0.2 ms, 95th percentile 0.8 ms, worst 2.6 ms per frame; it took 15.03 s end to end. These are script times, not paint times.

**Size.** `?stats` shows strokes, average points before and after simplification and the estimated row size (220 + 24 + 2 bytes per stored number). 60 simulated hand strokes (random curves, 60 or 120 Hz, small tremor) averaged 99.0 points before, 29.3 after, about 420 bytes per row, against the 800 estimate. Simulated, not real drawings, so the box stays unticked for the owner.

**Left for the owner:** the real-drawing size box and the stop point. Nothing was tried on a real phone.

**Owner's decision, 2026-12-17: continue.** The owner reported "drawings are smooth" and asked for ticket 4 to start. Which phones were used and the row size from `?stats` were not given, so the size box stays open. It does not block ticket 4.

**Real stroke size, 2026-12-17.** The first 17 lines the owner saved average 31.2 points and 348 bytes per row (`pg_column_size`, without index entries), against the 800 estimate. A small sample, but close to the 420 simulated.

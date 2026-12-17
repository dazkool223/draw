# 04: Save a drawing

**What to build:** A person enters a nickname, creates a named drawing, draws, closes the page and finds the drawing intact when they return. Nobody else can read it.

**Blocked by:** 03 (Replay your own strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [x] The owner creates the Supabase projects, one for friends and one for tests, in the region closest to the group
- [x] A person signs in with only a nickname, is recognised on the next visit, and can change the nickname
- [x] The list shows the person's drawings, and they can open or create one
- [x] Each finished stroke is saved as one row in the compact format, and saving the same stroke twice has no further effect
- [x] The parts of a split line are saved with their shared group ID and part number (see the comments in ticket 03)
- [x] The database sets the author, order and revision of a stroke, and the client cannot
- [x] All performance settings are in one table row, only the owner can change them, and values outside the allowed range are refused
- [x] Invalid or oversized strokes, and strokes over the per-drawing limit, are refused. Strokes over the per-minute limit are kept and retried
- [x] A person can create at most 20 drawings
- [x] Names are 1 to 40 characters and HTML in them is shown as plain text
- [x] Backend tests show that a stranger cannot read a drawing or its strokes and that nobody can write to a table directly
- [x] A paused server gives a clear message
- [x] No service key is in the page or the repository

## Comments

**Where it lives.** The owner chose one existing Supabase project (region Singapore, `ap-southeast-1`) instead of two new ones. It also holds an unrelated trading app whose tables must not be touched.
- Everything of ours is named `draw_*` or is in the `draw_private` schema. The migration is `supabase/migrations/20261217120000_draw_save_drawings.sql`, applied through the connector. Never run `supabase db reset`, `db push` or `db pull` from this repository against that project: its migration history is mixed with the other app's.
- A signed-in drawing friend has the `authenticated` role in that project. They cannot read the trading tables today (row security on, no policies, no read grants) and cannot call `call_fn`. A policy or grant added there for `authenticated` would also reach them.
- There is no separate test project, so live tests should be few and labelled `autotest`.

**Live test.** The owner turned on anonymous sign-in on 2026-12-17, and `LIVE=1 npx playwright test live.spec.ts` passed in Chromium and the simulated iPhone: sign in, draw, reload to the same picture, and a stranger cannot read it. Each run leaves two people and one drawing per browser, all named `autotest`.
- The first box is ticked on the owner's choice of one shared project in place of two new ones.
- The paused-server message is tested with the stand-in only. The real project was not paused, because the trading app uses it.

**Database tests.** `supabase/tests/draw_access.sql`, 69 checks as a member, a stranger, another member and someone not signed in. It ends in the error "ALL PASSED" on purpose, which undoes everything it made. Passed on 2026-12-17.

**Page tests.** `tests/save.spec.ts` uses a stand-in for Supabase (`tests/fake-supabase.ts`) with the same rules and error codes. `/?local` opens the canvas alone, with nothing saved and no requests, and the older tests use it.

**Behaviour worth knowing**
- Saving is one queue per drawing, one request at a time. It keeps going on the list screen, but is lost if the page is closed first (the page warns). Storing it on the phone is ticket 09.
- Undo reaches the database here already (`draw_undo_line`), because otherwise an undone line would return on reload. It is not the whole of ticket 10.
- Points are checked against 5,000, the most the split setting allows, and not the current setting, so lowering the setting cannot strand a queued stroke.
- If the server goes away exactly while a sign-in is being refreshed, saving resumes up to a minute after it returns, because the sign-in library waits 60 seconds. Nothing is lost.
- Only `points_before_split` and `longest_replay_seconds` are used so far.

**Space limits, added 2026-12-17 after the owner asked about a cap.** `supabase/migrations/20261217130000_draw_space_limits.sql`, checks in `supabase/tests/draw_limits.sql`.
- The limit of 20 drawings a person is not a security limit, because anyone can sign in again as a new person. 10,000 strokes of the largest size were also about 300 MB for one drawing.
- Now a drawing holds at most 10 MB, and all drawings together at most `storage_limit_mb` in the settings row (100, allowed 10 to 400) and 1,000 drawings. This protects the other app in the project.
- `draw_canvases.bytes` keeps the size. Any later function that adds, empties or restores points (tickets 10 and 12) must keep it right.
- Still open: a stranger who finds the page can fill the drawing space, which stops friends saving but does not reach the other app. Letting only approved people create drawings would close it.
- The owner tried saving on a phone and reported it seems to work.

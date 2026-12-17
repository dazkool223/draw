# 04: Save a drawing

**What to build:** A person enters a nickname, creates a named drawing, draws, closes the page and finds the drawing intact when they return. Nobody else can read it.

**Blocked by:** 03 (Replay your own strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The owner creates the Supabase projects, one for friends and one for tests, in the region closest to the group
- [ ] A person signs in with only a nickname, is recognised on the next visit, and can change the nickname
- [ ] The list shows the person's drawings, and they can open or create one
- [ ] Each finished stroke is saved as one row in the compact format, and saving the same stroke twice has no further effect
- [ ] The parts of a split line are saved with their shared group ID and part number (see the comments in ticket 03)
- [ ] The database sets the author, order and revision of a stroke, and the client cannot
- [ ] All performance settings are in one table row, only the owner can change them, and values outside the allowed range are refused
- [ ] Invalid or oversized strokes, and strokes over the per-drawing limit, are refused. Strokes over the per-minute limit are kept and retried
- [ ] A person can create at most 20 drawings
- [ ] Names are 1 to 40 characters and HTML in them is shown as plain text
- [ ] Backend tests show that a stranger cannot read a drawing or its strokes and that nobody can write to a table directly
- [ ] A paused server gives a clear message
- [ ] No service key is in the page or the repository

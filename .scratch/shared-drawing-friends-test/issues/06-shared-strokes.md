# 06: Shared strokes

**What to build:** When someone finishes a stroke, it appears on every other open phone in the same order. A phone that misses a change notices and repairs itself. The database is the source of truth throughout.

**Blocked by:** 05 (Invite a friend)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The database announces each change in the same transaction that saves it
- [ ] Only members can join the drawing's live channel, shown by a backend test
- [ ] A phone that sees a gap in revisions fetches what it missed
- [ ] An open drawing compares its revision with the database every 30 seconds, so a lost last message is also repaired
- [ ] A reconnecting phone catches up from its last revision
- [ ] A copy that cannot be right is discarded and reloaded, keeping strokes that are not yet saved
- [ ] Crossing strokes end in the same order on every phone
- [ ] Opening a drawing late shows everything already drawn
- [ ] People can see who has the drawing open
- [ ] After a busy two-person session, both browsers and a fresh third one show the same strokes in the same order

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

## Comments

**Database.** `supabase/migrations/20261217150000_draw_shared_strokes.sql` was applied on 2026-12-18 through the connector, as `draw_shared_strokes`. Before that, `realtime.messages` had no policies, so ours are the only ones there.
- `supabase/tests/draw_shared.sql` passed (16 checks). After the new trigger, `draw_access.sql` (82), `draw_limits.sql` (9) and `draw_invites.sql` (33) passed again.
- The first run of `draw_shared.sql` failed because `realtime.messages` had no partitions yet. Realtime makes them only once something connects, so an announcement before that is lost without an error. One connection to a throwaway channel created them. The 30-second check covers any announcement lost this way.
- Supabase's security advisor adds one notice for this ticket: the listen policy on `realtime.messages` also applies to anonymous sign-ins. That is expected, because friends sign in anonymously, and the policy still needs membership.

**Review, 2026-12-18.** Two reviews, one against the spec and one against the project's conventions, found no correctness fault. The boxes stay unticked until the owner tries it on two real devices. Points raised:
- Each phone chooses its own presence key. A member could show another member as "here". Low risk among friends.
- The insert policy allows only `presence`. Ticket 07's live lines use Broadcast and will need it widened.
- No live test joins the real Realtime channel yet. Joining is checked in SQL only.
- Not asked for, but kept: reconnect backoff, settings re-read on reconnect, skipping full redraws when merged lines do not touch, and a "here now" tag in People.
- Tidy-ups: the UUID check is written in 3 places, the reconnect waits are in 2, and there are two `Person` types. Some names are unclear (`Here`, `said`, `stable`, `quick`, `apply`). One test in `shared.spec.ts` paints on the cache canvas, which tests an internal detail. `follow.ts` does catch-up that the spec gives to Sync.

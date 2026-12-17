# 05: Invite a friend

**What to build:** The creator shares a link or code. A friend opens it, enters a nickname and sees the drawing.

**Blocked by:** 04 (Save a drawing)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [x] An invite works by link and by pasted code
- [x] A code has 8 random characters, is stored hashed, and expires after 7 days
- [x] Wrong, expired and full invites each give their own message
- [x] Replacing an invite cancels the old one
- [x] Joining stops at the configured member limit, and lowering the limit removes nobody
- [x] After 10 wrong codes in an hour, further attempts are refused even if the next code is right
- [x] Members can see who belongs to the drawing
- [x] Browser tests cover joining and each failure with two separate people
- [x] Only people the owner approved can create drawings (added by the owner on 2026-12-17)

## Comments

**Approval.** The check is inside `draw_create_canvas`, the only way to make a drawing, so going around the page does not help.
- The owner runs `select draw_private.new_creator_code('who it is for');` in the Supabase SQL editor. It shows a 16-character code once. It works once and for 7 days.
- To take an approval back, delete the person's row in `draw_creators`. Their existing drawings stay.
- Approval belongs to one browser. The person who had already made a drawing was approved by the migration.

**Invites.** One per drawing, made from the People button. The link is `#/join/CODE`, so the code never reaches a web server. Only a hash is stored, so the server cannot show a code again. The phone that made it keeps a copy.
- `draw_join` and `draw_use_creator_code` answer with a word for a bad code and do not raise an error, because an error would also undo the count of wrong codes.
- Wrong codes of both kinds count together: after 10 in an hour everything is refused. Codes of the wrong length are stopped on the page and do not count.

**Tests.** `supabase/migrations/20261217140000_draw_invites_and_approval.sql` is applied, and `supabase/tests/draw_invites.sql` passed (33 checks). `draw_access.sql` and `draw_limits.sql` were changed to approve their test person and have not been run since. `web/tests/invite.spec.ts` covers the page with several separate people against the stand-in server.

**Not done yet.** The new `live.spec.ts` has not run against the real server. It needs `LIVE=1` and a fresh `APPROVAL_CODE`, in one browser only, and leaves three `autotest` people and one drawing. Nothing was tried on a real phone.

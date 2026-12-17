# 05: Invite a friend

**What to build:** The creator shares a link or code. A friend opens it, enters a nickname and sees the drawing.

**Blocked by:** 04 (Save a drawing)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] An invite works by link and by pasted code
- [ ] A code has 8 random characters, is stored hashed, and expires after 7 days
- [ ] Wrong, expired and full invites each give their own message
- [ ] Replacing an invite cancels the old one
- [ ] Joining stops at the configured member limit, and lowering the limit removes nobody
- [ ] After 10 wrong codes in an hour, further attempts are refused even if the next code is right
- [ ] Members can see who belongs to the drawing
- [ ] Browser tests cover joining and each failure with two separate people

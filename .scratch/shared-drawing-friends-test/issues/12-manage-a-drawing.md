# 12: Manage a drawing

**What to build:** Creators can remove people, add co-creators and delete a drawing. Anyone can leave. A drawing never ends up with nobody in charge.

**Blocked by:** 06 (Shared strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] A removed person loses database access at once, and their open canvas closes with a message
- [ ] A creator can make a member a co-creator with the same powers
- [ ] When the last creator leaves, the member who joined earliest becomes creator
- [ ] If no creator has opened a drawing for 14 days, the longest-standing member who opens it becomes a co-creator
- [ ] Only a creator can delete, after a confirmation, and open canvases close
- [ ] Deleting a drawing removes its strokes, members, invites and drawing places in one step
- [ ] A drawing is deleted when its last member leaves
- [ ] A late stroke for a deleted drawing is refused
- [ ] Backend tests check that no rows remain and that a removed member has no access

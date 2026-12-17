# 10: Shared erase, undo, clear and restore

**What to build:** Erasing, undoing, clearing and restoring work for everyone in the drawing.

**Blocked by:** 06 (Shared strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Any member can erase any saved line, and a stroke saved after the erase stays whole
- [ ] A person can undo only their own strokes, shown by a backend test
- [ ] Any member can clear after a confirmation, and clearing needs a connection
- [ ] Strokes saved after a clear, including late offline ones, stay visible
- [ ] Any member can restore the latest clear for 24 hours, and the strokes return to their original place in the order
- [ ] A restore after 24 hours is refused
- [ ] An hourly job removes the points of strokes cleared over 24 hours ago and markers over 7 days old
- [ ] A phone that was away longer than 7 days reloads the whole drawing
- [ ] Browser tests cover clearing while someone is drawing, and restoring with strokes drawn in between

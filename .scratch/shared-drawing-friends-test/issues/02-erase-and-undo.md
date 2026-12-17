# 02: Erase and undo

**What to build:** A person can rub out part of a line with an eraser, and can undo their recent strokes, including erasing. This works on one phone, with nothing saved yet.

**Blocked by:** 01 (Draw on your phone)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The eraser has three sizes, the largest bigger than any pen
- [ ] Only the area under the eraser is removed, and the rest of the line stays
- [ ] A circle shows the area being erased
- [ ] Undoing an erase brings back what was underneath
- [ ] Undo works repeatedly, back through the last 20 strokes
- [ ] Strokes drawn after an erase are not affected by it
- [ ] Browser tests cover erase, undo of an erase, and the 20-stroke limit

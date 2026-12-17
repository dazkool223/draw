# 02: Erase and undo

**What to build:** A person can rub out part of a line with an eraser, and can undo their recent strokes, including erasing. This works on one phone, with nothing saved yet.

**Blocked by:** 01 (Draw on your phone)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [x] The eraser has three sizes, the largest bigger than any pen
- [x] Only the area under the eraser is removed, and the rest of the line stays
- [x] A circle shows the area being erased
- [x] Undoing an erase brings back what was underneath
- [x] Undo works repeatedly, back through the last 20 strokes
- [x] Strokes drawn after an erase are not affected by it
- [x] Browser tests cover erase, undo of an erase, and the 20-stroke limit

## Comments

- Eraser stroke is a normal stroke with kind "eraser" in the same list and point format, drawn in paper white (the paper is solid white). The preview on the live layer and the final result in the cache therefore match; a test allows up to 2 colour levels of rounding difference in Chromium (0 in WebKit).
- Eraser sizes are 250, 600 and 1,200 units; the largest pen is 220. They were enlarged in review, because the first sizes would have been hidden under a fingertip. The circle is a DOM element over the paper, shown only while the pointer is down with the eraser, so it is never in the canvas pixels.
- "Last 20" interpretation: undo keeps a stack of this person's 20 most recent stroke ids. A new stroke pushes (oldest dropped past 20) and undo pops. Older strokes never become undoable again after undos, until new strokes are added. No redo.
- Undo is ignored (button disabled) while a stroke is in progress, and disabled when nothing can be undone. Document.remove(id) exists for later tickets.
- Undo timing with 500 strokes, Chromium, CPU throttled 4x: about 37 ms typical (range 24 to 51 ms over 10 runs, click to next frame). Under 100 ms, so no extra caching was added.
- Tested in Chromium and a WebKit iPhone profile only, not on a real phone.

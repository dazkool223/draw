# 11: Replay missed strokes

**What to build:** A person returning to a drawing sees what they already knew, then watches the strokes they missed being drawn. They can skip it.

**Blocked by:** 10 (Shared erase, undo, clear and restore)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Only other people's strokes saved since the last visit are replayed, in saved order
- [ ] A replay happens on opening, or after more than 30 seconds away. After a shorter absence, strokes appear at once
- [ ] Undone, cleared and restored strokes are not replayed
- [ ] A first visit has no replay
- [ ] At most the latest 200 strokes are replayed, within the configured time, and 0 turns replay off
- [ ] Skip, or starting to draw, ends the replay
- [ ] Live strokes during a replay appear as normal, and the final order is correct
- [ ] Browser tests cover returning, skipping both ways, and a long replay

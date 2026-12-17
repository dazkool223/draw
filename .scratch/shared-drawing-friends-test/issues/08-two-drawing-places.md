# 08: Two drawing places

**What to build:** Two people can draw at once. A third is told to wait and can draw once a place opens. Phones slow down by themselves if they exceed the free live message limit.

**Blocked by:** 07 (Live lines)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The first stroke takes a place, and the line shows at once while the server checks
- [ ] With no free place, the line fades and a message explains why
- [ ] A place is freed by leaving, or after the configured time without drawing, and is kept during a long stroke
- [ ] A phone that disappears does not hold its place
- [ ] The number of places follows the setting
- [ ] A phone cut off for too many messages halves its rate, to no less than 2 a second, and returns to normal in steps
- [ ] Saved strokes are not lost while it is slowed down
- [ ] Browser tests cover three people and the slowdown

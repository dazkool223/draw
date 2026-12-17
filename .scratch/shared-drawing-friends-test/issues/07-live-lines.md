# 07: Live lines

**What to build:** A friend sees a line grow while it is being drawn, with the same speed and pauses as the person drawing it. Erasing is shown live in the same way.

**Blocked by:** 06 (Shared strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Points are sent at the configured rate with their timing, and nothing is sent when nobody else is present
- [ ] Playback starts after the configured smoothing delay
- [ ] Late points are caught up at no more than twice the speed, with no jump
- [ ] Playback more than 2 seconds behind shows the finished stroke at once
- [ ] The saved stroke replaces the live line after playback, with no visible change
- [ ] Two people's lines play at the same time
- [ ] An abandoned line disappears after the configured time
- [ ] Malformed or oversized live messages are ignored and drawing continues
- [ ] A browser test draws slowly, pauses, then finishes quickly, and sees the same pattern in the other browser

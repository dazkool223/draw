# 14: Measure speed and errors

**What to build:** The owner can see how quickly friends' lines appear, how long drawings take to open, and what goes wrong, without seeing what anyone drew.

**Blocked by:** 07 (Live lines)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] Line delay is recorded for one stroke in ten, using each phone's estimated offset from the server clock
- [ ] Opening time and errors are recorded
- [ ] Entries have the app version, type of phone and a random device ID, and never nicknames, drawing names, strokes or pictures
- [ ] The first screen says what is recorded
- [ ] Entries are deleted after 30 days
- [ ] Members cannot read the entries, shown by a backend test
- [ ] The owner has a saved query that shows how many lines appeared within half a second

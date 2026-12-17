# 18: Faster widget updates with Firebase (optional)

**What to build:** When a friend stops drawing, the other members' widgets are told to refresh, without anyone opening the app.

**Blocked by:** 19 (Three-day widget test), and the owner choosing to do this after seeing its results

**Status:** needs-info

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The owner creates the Firebase project, and its credentials exist only as server secrets
- [ ] Publishing a picture sends a silent, normal-priority message to the other members' devices only
- [ ] One message is sent per picture, not per stroke
- [ ] The widget fetches and shows the new picture when the message arrives with the app closed
- [ ] Devices that can no longer be reached are removed
- [ ] A failed message does not affect the canvas, and the 30-minute check still corrects the widget
- [ ] Checked with two real phones

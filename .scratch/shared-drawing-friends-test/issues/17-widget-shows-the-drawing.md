# 17: Widget shows the drawing

**What to build:** An Android user adds a widget, chooses a drawing and sees its latest picture. A tap opens that drawing, ready to use.

**Blocked by:** 12 (Manage a drawing), 16 (Android app by link)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] After the configured quiet time, or when the app goes to the background, the last person to draw uploads a PNG made only from saved strokes
- [ ] If that upload never happened, the next member to open the drawing makes it
- [ ] An older picture never replaces a newer one, and publishing one deletes the one before
- [ ] Pictures that are not PNGs, are over 1 MB or have the wrong size are refused
- [ ] The drawer's own widget refreshes directly, and every widget checks every 30 minutes
- [ ] The widget uses its own device key, kept in secure storage, which works only for that person's drawings
- [ ] The widget shows the right state when nothing is chosen, when there are no strokes, and when offline, when it keeps the last picture
- [ ] After removal or deletion, the widget asks for another drawing at its next refresh
- [ ] Deleting a drawing also deletes its picture
- [ ] Backend tests cover strangers, removed members and older pictures
- [ ] The owner checks the widget on a real phone, including after a restart

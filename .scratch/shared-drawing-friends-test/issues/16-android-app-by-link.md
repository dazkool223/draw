# 16: Android app by link

**What to build:** An Android friend installs the app from a link and uses the same canvas. An old version asks them to update.

**Blocked by:** 09 (Draw offline)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] The owner has chosen the app name and created the Expo account
- [ ] The app opens its built-in canvas without downloading the page
- [ ] The sign-in and unsent strokes survive closing, restarting and updating the app
- [ ] The invite page offers to open the app, and the app accepts a pasted code
- [ ] The app shows only the built-in canvas, other links open in the phone's browser, and only a fixed list of messages passes between the canvas and the app
- [ ] An unsupported app version shows Please update with a link, stops syncing and keeps unsent strokes. An old web page reloads itself
- [ ] The owner installs it from the link on a real phone and confirms that drawing is as smooth as in the browser
- [ ] If a friend is in Brazil, Indonesia, Singapore or Thailand, Google's limited-distribution registration is checked

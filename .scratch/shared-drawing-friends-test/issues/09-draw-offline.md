# 09: Draw offline

**What to build:** A person keeps drawing without a connection. Their strokes are sent when it returns, and none are lost or repeated.

**Blocked by:** 06 (Shared strokes)

**Status:** ready-for-agent

**Spec:** [shared drawing widget, friends test](../spec.md)

- [ ] An Offline label appears when the connection is lost
- [ ] Unsent strokes survive closing and reopening the page
- [ ] Strokes are sent in order on reconnecting, without needing a drawing place
- [ ] A resent stroke appears once
- [ ] A stroke the server permanently refuses disappears with a message
- [ ] The last settings are used offline, with built-in starting values on a first run
- [ ] A browser test goes offline, draws, reloads, reconnects and checks both people's canvases

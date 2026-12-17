# Handoff: shared drawing widget

Written 2026-12-17, while ticket 3 was being built. Check `git log`, `git status` and the ticket files first, because they are newer than this page.

## What this is

A drawing canvas that a few friends share live, with an Android home-screen widget showing the latest picture. It is a friends-only test and will not be in a store.

| Read | For |
|---|---|
| [Spec](../.scratch/shared-drawing-friends-test/spec.md) | Every product and technical decision. It wins over the older [design](superpowers/specs/2026-12-17-shared-drawing-friends-test-design.md) |
| [Tickets](../.scratch/shared-drawing-friends-test/issues/) | The 19 steps, what blocks each, and notes from finished ones |
| [Tracker rules](agents/issue-tracker.md) | How tickets are stored as files |
| [Widget research](research/interactive-drawing-widgets.md) | Why the widget opens a canvas instead of being drawn on |
| [Hosting and Android notes](research/hosting-and-android-shell.md) | Vercel, and what to test first in ticket 16 |

## Where it stands

- **Tickets 1 and 2** are built, reviewed and pushed. The owner reports that the page is deployed on Vercel. The address is not recorded here.
- **Ticket 3** is in progress. A background Sonnet agent from the previous session was working on it, with uncommitted changes in `web/`.
- **Phone testing** has not been reported yet for any ticket.
- **Supabase, Expo and Firebase:** no projects have been created. Firebase is not used in the first version. It is the optional ticket 18.

## Next steps

1. **Finish ticket 3.** If the previous session is still open, let it finish there, so two agents never edit `web/` at once. If it is gone, inspect the uncommitted changes and continue from them. Do not discard them.
2. **Review it before accepting.** Read the code, run the tests, and look at screenshots. What the agent was asked for beyond the ticket:
   - The stored points are already smoothed, and rendering does not depend on the spacing between points.
   - Simplifying stays within 5 units of the line and about 50 ms of the timing, and total time is preserved.
   - A split line undoes as one. How its parts are linked is written in the ticket, because ticket 4 must store it.
   - Replay does not redraw finished strokes every frame. Frame times are measured with the CPU slowed 4x, including during one 60-second stroke.
   - `?stats` shows stroke sizes, and nothing shows without it.
   - No existing test was weakened to pass.
3. **Stop for the owner.** They try the page on an Android phone and an iPhone, read the real stroke sizes from `?stats`, and decide whether to continue. Record both in ticket 3. Ticket 4 must not start before that.
4. **Ticket 4** needs the owner to have a Supabase account and to say which region is closest to the group. It uses two free projects, one for friends and one for tests.

## How the owner wants to work

- No Claude or AI signature in commits.
- Commit locally. The owner pushes, and a push may update the live site.
- One Sonnet agent implements while the main session reviews. The owner has asked for one agent, not several.
- Ask before deploying, creating cloud projects, or anything that costs money. The owner enters all passwords and keys.
- Keep explanations short and in plain language.

## Working on the code

Run these in `web/`:

| Command | Does |
|---|---|
| `npm test` | Builds the page and runs the browser tests |
| `npm run build` | Makes the single HTML file in `dist/` |
| `npm run serve:lan` | Serves the page to phones on the same Wi-Fi |

- On a new machine, run `npm install` and `npx playwright install chromium webkit` first.
- Two multi-touch tests are skipped on the simulated iPhone. That is expected.
- Docker is not installed, so there is no local Supabase.
- Tests go through the built page, not through internal functions. The spec explains why.
- In this setup a shell command is sometimes refused because a hook rewrote it. Send it again exactly as the message shows it.

## Open questions for the owner

- The app's name and look. The name is needed before ticket 16.
- Whether to add saving a drawing to photos. It is not in the spec.
- Whether the live eraser sizes feel right on a real phone.

## Suggested skills

- `mattpocock-skills:code-review` to review a finished ticket against the spec.
- `mattpocock-skills:diagnosing-bugs` if phone testing finds lag or a fault.
- `supabase:supabase` and `supabase:supabase-postgres-best-practices` before any work on tickets 4 to 12, 14 and 17.
- `superpowers:verification-before-completion` before calling a ticket done.
- `frontend-design:frontend-design` once the name and look are chosen.

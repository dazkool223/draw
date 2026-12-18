# Handoff: shared drawing widget

Updated 2026-12-18, after ticket 6 was built, reviewed and its database part applied. Check `git log`, `git status` and the ticket files first, because they are newer than this page.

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
- **Ticket 3** is finished. The owner tried drawing, said it is smooth, and decided to continue.
- **Ticket 4** is finished and committed. The live test passed against the real server, and its `autotest` entries were deleted. Each new run leaves more; ask the owner before deleting them. The owner tried it and says it seems to work.
- **Ticket 5** is built and reviewed, with approval for creating drawings added. Its database part is live. The live test has not been run.
- **Ticket 6** is built, reviewed and committed. Its database part is live and all four files in `supabase/tests/` passed on 2026-12-18. Its boxes stay unticked until it is tried on two real devices. The ticket's comments list what the review raised.
- **Supabase:** the owner chose one existing project, `tpdngjniapvciaykeozw`, which also holds an unrelated trading app. **Never touch its other tables, functions or jobs.** Ours are all `draw_*`. Read the comments in ticket 4 before any database work.
- **Expo and Firebase:** no projects have been created. Firebase is the optional ticket 18.

## Next steps

1. **Run the live test** for ticket 5 once the owner agrees. The end of ticket 5 says how. Then remove the `autotest` entries it leaves, if the owner agrees.
2. **The owner pushes** and tries an invite between two phones.
3. **Try ticket 6** on two devices, then tick its boxes.
4. **Ticket 7,** live lines. Its Broadcast messages need the ticket 6 insert policy widened.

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
- Nine skipped tests are expected: seven that run only in Chromium, and the live test in both browsers.
- Open `/?local` for the canvas alone, with nothing saved.
- Database checks: run each file in `supabase/tests/`. The error "ALL PASSED" means success.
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

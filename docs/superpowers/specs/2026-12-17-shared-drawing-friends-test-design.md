# Shared drawing widget: friends test

Date: 2026-12-17. Status: awaiting review.
Background and sources: [research notes](../../research/interactive-drawing-widgets.md).

## Goal

A few friends draw together live. Android users also see the latest drawing in a home-screen widget, and tapping the widget opens the canvas. Nothing is published to a store.

The test should answer three questions:

1. Does drawing feel smooth on our phones?
2. Does drawing together feel live?
3. Does the widget update soon enough to be worth having?

## Scope

| In | Out |
|---|---|
| Web canvas for iPhone and any browser | iPhone widget |
| Android app with the same canvas and a widget | Store release |
| Anonymous sign-in with a nickname | Email or social accounts |
| Invite by code or link | Public drawings, finding strangers |
| Colours, brush sizes, undo own stroke, clear | Layers, shapes, text, images, chat |

Before any store release, the app would also need reporting, blocking, terms, content filtering and account deletion.

## What people do

1. Open the link or the app and enter a nickname.
2. Create a drawing, or join one with an invite.
3. Draw. Others who have it open see the line as it is drawn.
4. Undo their own last stroke, or clear the canvas after a confirmation. Any member can clear.
5. On Android, add the widget, choose a drawing, and tap the widget to open it.

The creator can remove members. Anyone can leave.

An invite link opens the web page, which offers "Open in app" on Android. The app also accepts a pasted code. The browser and the app count as separate people, because each has its own sign-in.

## Parts

| Part | Job | Built with |
|---|---|---|
| `web/` | Canvas, sign-in, invites, live sync, offline queue | TypeScript, Vite, HTML canvas, Pointer Events, `perfect-freehand`, `supabase-js` |
| `app/` | Android shell, push token, widget | Expo, a WebView, `react-native-android-widget`, Firebase Cloud Messaging |
| `supabase/` | Tables, access rules, functions | SQL migrations, two Edge Functions |

`web/` builds to one self-contained HTML file. It is put on a static host for browsers and bundled inside the Android app, so the app's canvas opens without downloading the page. Changing the canvas in the app therefore needs a new app file.

Inside `web/`, these stay separate so each can be tested alone:

- **Ink:** turns points into a drawn line. Knows nothing about the network.
- **Document:** holds strokes and merges changes by ID.
- **Sync:** sends and receives live points, saves strokes, catches up after a gap.
- **Shell bridge:** the only code that talks to the Android app. It does nothing in a browser.

## Drawing

- The canvas is square, so it looks the same on each phone and in the widget.
- Points are whole numbers from 0 to 10,000 on each axis. They scale to any screen.
- A stroke has an ID made on the phone, an author, a colour, a width and a list of points.
- A stroke over 2,000 points is split into a new stroke at that point.
- The person's own line is drawn from touch input straight away and never waits for the network.
- The page blocks scrolling and zooming on the canvas. A second finger is ignored.

## Live sync

Each drawing has one private Supabase Realtime channel that only members can join.

- While a pen moves, new points are grouped and sent 10 times a second.
- Receivers animate between groups, which adds about 100 ms of delay but removes jumps.
- Nothing is streamed when no other member is present. Finished strokes are still saved.
- When the finger lifts, the stroke is saved to Postgres. Receivers replace the live line with the saved stroke that has the same ID.
- A live line with no new points and no saved stroke for 10 seconds is removed.

**Order and catch-up.** Each drawing has a revision number. Saving, undoing or clearing raises it by one inside a database function that locks the drawing's row. Every changed stroke records that revision. After a reconnect, the phone asks for everything changed since the last revision it saw.

**Offline.** Finished strokes wait in browser storage and are sent in order when the connection returns. Saving the same ID twice has no further effect.

**Clear.** It needs a connection. It marks every stroke saved so far as deleted. A stroke that was queued offline and arrives later stays visible.

## Drawing places

Two people can draw at once in each drawing.

- A person takes a place with their first stroke and gives it up by leaving, or after 30 seconds without drawing.
- The line appears at once while the server checks for a free place. If there is none, the line fades out with "Two people are drawing. You can join when one stops."
- The phone renews its place while the pen is moving. If the phone disappears, the place expires after 30 seconds.
- When offline, a person can keep drawing. Those strokes are saved on reconnect without needing a place.

Places limit live traffic. They are not a security rule: the database accepts a stroke from any member.

## Settings

These live in one database row and can change without a new app file.

| Setting | Start |
|---|---|
| People drawing at once, per drawing | 2 |
| Updates per second | 10 |
| Members per drawing | 5 |
| Quiet time before the widget picture updates | 5 seconds |

Two people drawing with all five members connected uses up to 100 messages a second, which is the whole Supabase Free limit. One pair uses 40. With several busy drawings, lower the update rate first.

## Widget

1. After 5 quiet seconds, or when the app goes to the background, the last person to draw renders a 512 x 512 PNG and uploads it with its revision.
2. The `publish-picture` function checks membership and ignores a picture older than the current one. It then sends a push to the other members' Android devices. The drawer's own widget is refreshed directly by the app.
3. Each device fetches the picture and redraws the widget.
4. The widget also checks for a newer picture every 30 minutes, the shortest interval Android allows for this.

If a phone closes before uploading, the next member to open the drawing notices that the picture is behind and uploads it.

Pushes are silent and use normal priority, so Android may delay them while a phone sleeps. Notifications such as "Sam drew something" are out of scope for now. They are the first thing to add if the widget feels late.

**Widget access.** The widget does not share the canvas sign-in, because two parts of the app refreshing one session can sign each other out. When the app registers for push, the server issues a random device key. The database stores only its hash. The `widget-picture` function accepts that key and returns the latest picture for a drawing the person belongs to.

**Widget states:**

- **Nothing chosen:** "Choose a drawing"
- **No strokes yet:** "Tap to draw"
- **Network failure:** keep the last picture
- **Access removed:** clear the picture and show "Choose a drawing"

## Data

| Table | Holds |
|---|---|
| `profiles` | User, nickname |
| `canvases` | Name, creator, revision, picture revision |
| `canvas_members` | Drawing, user |
| `invites` | Drawing, hashed code, expiry |
| `strokes` | ID, drawing, author, colour, width, points, revision, deleted flag |
| `pen_places` | Drawing, user, expiry |
| `devices` | User, push token, hashed device key |
| `settings` | The settings above |

Pictures are in a private storage bucket. Older pictures of a drawing are deleted when a new one is published.

## Access

- Every table has row-level security. Members can read their own drawings and nothing else.
- Changes go through database functions that check membership. The client cannot write to tables directly.
- Only a stroke's author can undo it.
- Invite codes have 8 random characters, expire after 7 days, and work until the drawing is full. The creator can replace a code, which cancels the old one.
- Removing a member ends their database and widget access at once. An open live channel may last until its access is checked again, so the creator's phone also tells the removed phone to disconnect.
- Supabase service keys and Firebase credentials exist only as Edge Function secrets. They are never in the app, the page or the repository.

Anonymous sign-in has no recovery. Someone who clears their browser data or reinstalls the app needs a new invite, and the creator may need to remove their old entry to free the space.

## When things fail

| Failure | What the person sees |
|---|---|
| Connection lost | A small "Offline" label. Drawing continues |
| Live message limit reached | Reconnects, then catches up from saved strokes |
| Save rejected because access was removed | "You no longer have access", then the list of drawings |
| Invite wrong, expired or full | A message that says which one |
| Picture or push fails | Nothing on the canvas. The next picture or 30-minute check fixes the widget |
| Supabase project paused | "The test server is asleep." The owner restarts it in Supabase |

Supabase Free pauses after a week without use and has no automatic backups. That is accepted for this test.

## Testing

- **Unit:** point scaling, stroke splitting, merging, the offline queue, picture ordering.
- **Database:** each access rule with a member, a non-member and a removed member. Also invites, places, and undo by someone else.
- **Two browsers, automated:** draw in one and see it in the other, go offline and recover, a third person is turned away, clear while another person is drawing.
- **Real phones, by hand:** at least one Android phone and one iPhone, on Wi-Fi and mobile data. Include a Samsung phone if a friend has one.

## Done when

1. Drawing fast on each test phone shows no visible stutter or missing parts.
2. A friend's line appears within half a second on a good connection, in at least 9 of 10 strokes.
3. Strokes drawn offline appear for everyone after reconnecting, with none lost or repeated.
4. A non-member cannot read a drawing, its picture or its live channel.
5. Tapping the widget opens the right drawing, ready to draw.
6. The time from finishing a drawing to the widget updating is recorded over three days, with the phone awake and asleep. There is no pass mark, because Android sets this delay.

## Build order

1. **Canvas.** Local drawing on real phones. Stop here if it is not smooth. If only the Android app feels slow, replace its canvas with native drawing (`react-native-skia`) and keep the same stroke format.
2. **Live drawing.** Supabase, invites, places, offline. Friends can test on the web from here.
3. **Android app and widget.** Sent to friends as a link to the app file.

## Costs and accounts

The expected cost is $0, using the free plans of Supabase, Expo and Firebase and a free static host. The owner creates the accounts and enters all passwords and keys. Creating the Supabase project and each deployment needs the owner's go-ahead.

Friends in Brazil, Indonesia, Singapore or Thailand may need the app registered through Google's free limited-distribution account before they can install it.

## To confirm while planning

- Current versions of each library, and that they work together.
- The static host. First choice is Expo's hosting, which avoids another account, if it accepts this page.
- That the page keeps its sign-in and offline strokes when bundled inside the app.

# Spec: shared drawing widget, friends test

Status: ready-for-agent

Sources: [design](../../docs/superpowers/specs/2026-12-17-shared-drawing-friends-test-design.md) and [research](../../docs/research/interactive-drawing-widgets.md). Where this spec and the design differ, this spec wins.

## Problem Statement

I want to draw with my friends from our phones, with the drawing on the home screen where we will see it. Some of us use Android and some use iPhone. I want to try it with friends before deciding whether to publish, so it has to be something I can send them directly, at little or no cost. It must feel smooth, or nobody will keep using it.

Phone widgets do not accept freehand finger drawing on iPhone, and there is no dependable way to do it on Android. The drawing itself has to happen in a canvas that the widget opens.

## Solution

A shared square canvas that up to five invited friends can open, with two drawing live at the same time.

- **iPhone friends** open it from a link in their browser.
- **Android friends** install an app from a link. It has the same canvas, plus a home-screen widget that shows the latest drawing. Tapping the widget opens the canvas.

Your own line appears instantly. Other people see it as you draw. Strokes survive a lost connection. Your own widget updates when you stop drawing, and friends' widgets check for a new picture about every 30 minutes.

## User Stories

### Getting in

1. As a new person, I want to start with only a nickname, so that I can draw without making an account.
2. As a returning person, I want to be recognised on the same phone, so that I do not have to join again.
3. As a person, I want to change my nickname, so that friends know who I am.
4. As an iPhone user, I want to open the canvas from a link, so that I can join without installing anything.
5. As an Android user, I want to install the app from a link, so that I can have the widget without a store.

### Drawings and invites

6. As a person, I want to create a named drawing, so that I have something to share.
7. As a person, I want a list of my drawings, so that I can return to any of them.
8. As a creator, I want an invite link and a code, so that I can share it in any chat app.
9. As an invited person, I want the link to take me straight to joining, so that I do not have to type a code.
10. As an invited Android user, I want the invite page to offer to open the app, so that I join as the person who has the widget.
11. As an invited person, I want to paste a code, so that I can join when a link does not open properly.
12. As an invited person, I want to be told whether an invite is wrong, expired or full, so that I know what to ask for.
13. As a creator, I want to replace an invite, so that an old one stops working.
14. As a creator, I want to remove a member, so that I control who sees the drawing.
15. As a member, I want to leave a drawing, so that it no longer appears for me.
16. As a member, I want to see who is in the drawing, so that I know who can see it.

### Drawing

17. As a person drawing, I want my line to follow my finger at once, so that drawing feels natural.
18. As a person drawing, I want a smooth line when I move fast, so that the result looks good.
19. As a person drawing, I want a few colours, so that my drawing has some life.
20. As a person drawing, I want a few brush sizes, so that I can do outlines and details.
21. As a person drawing, I want an eraser with a few sizes, so that I can remove part of a line without undoing all of it.
22. As a member, I want to undo my own erasing, so that a slip does not ruin the drawing.
23. As a person drawing, I want the page to stay still under my finger, so that it does not scroll or zoom.
24. As a person drawing, I want an accidental second finger to be ignored, so that it does not leave marks.
25. As a person drawing, I want to undo my last stroke, so that I can fix a mistake.
26. As a person drawing, I want my strokes to be safe from other people's undo, so that only I can take back my work.
27. As a member, I want to clear the canvas after a confirmation, so that we can start again without doing it by accident.
28. As a person drawing, I want the drawing to look the same on every phone, so that we are all looking at the same thing.

### Drawing together

29. As a member, I want to see a friend's line while they draw it, so that it feels like we are together.
30. As a member, I want a friend's line to grow with the same speed and pauses as they drew it, so that it feels like watching their hand.
31. As a returning member, I want to watch the strokes I missed being drawn, so that I see how the drawing grew.
32. As a returning member, I want to skip that replay, so that I can start drawing right away.
33. As a member, I want to see who has the drawing open, so that I know when someone is there.
34. As a member, I want two of us to draw at once, so that we do not have to take turns.
35. As a third person, I want to be told when both places are taken, so that I know why my line disappeared.
36. As a waiting person, I want a place to open after someone stops drawing, so that nobody can hold one forever.
37. As a member, I want strokes stacked in the same order for everyone, so that our pictures match.
38. As a member who opens a drawing late, I want to see everything already drawn, so that I am not missing parts.

### Bad connections

39. As a person drawing, I want to continue when I lose connection, so that a tunnel does not stop me.
40. As a person drawing, I want to see that I am offline, so that I know friends cannot see me yet.
41. As a person drawing, I want offline strokes sent when I reconnect, so that nothing is lost.
42. As a member, I want a resent stroke to appear once, so that the drawing is not spoiled.
43. As a member, I want to catch up after a gap, so that my canvas matches everyone else's.
44. As a member, I want a friend's unfinished line to go away if their phone dies, so that it does not stay half drawn.
45. As a person, I want a clear message when the test server is paused, so that I know to tell the owner.

### Widget

46. As an Android user, I want to add a widget and choose a drawing, so that I see it on my home screen.
47. As an Android user, I want the widget to show the latest picture, so that I notice what friends drew.
48. As an Android user, I want a tap on the widget to open that drawing ready to use, so that I can add to it quickly.
49. As an Android user, I want the widget to pick up a friend's drawing by itself, so that I do not have to open the app.
50. As an Android user, I want my own widget to update as soon as I stop drawing, so that it matches what I just did.
51. As an Android user, I want the last picture kept when I am offline, so that the widget is never broken or blank.
52. As an Android user, I want an empty drawing to invite me to draw, so that a new widget makes sense.
53. As a removed member, I want my widget to ask for another drawing, so that I am not left with one I cannot open.
54. As a creator, I want a removed member's widget to lose access, so that removal means something.

### Privacy and running the test

55. As a member, I want only invited people to see our drawing, so that it stays between us.
56. As an owner, I want to change every performance setting without sending a new app, so that I can tune smoothness against the free limits.
57. As an owner, I want to send a new app version by link, so that friends can update easily.
58. As an owner, I want to measure how long widget updates take, so that I can decide whether the widget is worth building further.
59. As an owner, I want the test to stay on free plans, so that trying the idea costs nothing.
60. As a creator, I want to permanently delete a drawing after a confirmation, so that it is gone for everyone.
61. As an owner, I want deleted drawings to free their storage, so that the free plan lasts.
62. As a member, I want invite guessing to be slowed down, so that strangers cannot try codes until one works.
63. As a member, I want my canvas to keep working when another phone sends bad data, so that one fault does not spoil it for everyone.

### Lasting through the test

64. As a member, I want to restore a drawing after someone clears it, so that one wrong tap does not lose it.
65. As an iPhone user, I want to be shown how to add the page to my Home Screen, so that I do not lose access after a quiet week.
66. As a creator, I want to make a friend a co-creator, so that the drawing is not stuck if I lose my phone.
67. As a member, I want someone to take over when the creator leaves, so that we can still invite and remove people.
68. As an Android user, I want to be told when my app is too old, so that I do not see strange errors.
69. As a person, I want to know what the test records about me, so that I can decide whether to join.

## Implementation Decisions

### Modules

- **Web canvas.** A TypeScript page that builds to one self-contained HTML file. Inside it, four modules stay separate:
  - *Ink* turns points into a drawn line, using `perfect-freehand`. It knows nothing about the network.
  - *Document* holds strokes and merges changes by stroke ID.
  - *Sync* sends live points, saves strokes, queues offline work and catches up after a gap.
  - *Shell bridge* is the only part that talks to the Android app. It does nothing in a browser.
- **Android app.** An Expo app that bundles the web canvas in a WebView and provides the widget through `react-native-android-widget`. Because the canvas is bundled, changing it in the app needs a new app version.
- **Backend.** Supabase tables, access rules and database functions, plus three Edge Functions: one publishes a picture, one serves it to a widget and one deletes a drawing.

### Strokes

- The canvas is square. Points are whole numbers from 0 to 10,000 on each axis.
- A stroke has an ID made on the phone, an author, a colour, a width and a list of points. It splits after 2,000 points. The parts of one line share a group ID, which is the ID of the first part, and are numbered from 0. Each part starts on the last point of the part before it.
- The paper is white, also in dark mode. There are eight solid pen colours and three pen sizes.
- A stroke is either a pen stroke or an eraser stroke. Pen colours are solid, so the stroke saved last covers what is under it.
- An eraser stroke is saved, ordered, streamed, replayed and undone like a pen stroke, and it uses a drawing place. It removes what is under its path, from any member's strokes saved before it. Strokes saved after it are not affected.
- Erasing does not change or delete the strokes underneath, so undoing an eraser stroke brings them back. It also means erasing adds a small row and frees no space. Clearing the canvas frees space after 24 hours.
- The eraser reveals the paper colour. The widget picture has the same solid paper background.
- The eraser has three sizes, the largest bigger than any pen. While erasing, a circle shows the area it covers, on that person's screen only.
- Each stroke is its own row, so two people never edit the same data. No conflict-resolution library is needed.

### Stroke storage

- A row is one whole stroke, from finger down to finger up. Points never get their own rows, and live points are never stored.
- Points are stored as one array of small whole numbers (`smallint[]`, two bytes each: x, y, and milliseconds since the previous point), not as JSON. A pause longer than 30 seconds is stored as 30 seconds. The database can still check their range and count directly.
- Before saving, the phone removes points the line does not need, keeping it within 5 units of the original on the 10,000-unit canvas. That is about a fifth of a pixel on a 400-pixel-wide canvas. It also keeps the points needed to replay pauses and speed changes to within about 50 ms.
- The line is smoothed first and simplified second, and has an even width that does not depend on speed. Otherwise removing points would change how the line looks.
- Undoing removes the points at once and leaves a small marker, so that other phones learn about it. Clearing hides the strokes, and their points are removed after 24 hours. Markers are deleted after 7 days. A phone that has been away longer reloads the whole drawing.
- A simulation puts a saved stroke at roughly 600 bytes without timing, against 4,000 to 7,000 as plain JSON. Timing adds about 30%, giving roughly 800 bytes, or about 500,000 strokes in 400 MB. Points kept only for timing may add a little more. Measure this with real drawings in the first build step.
- Merging old strokes into larger blocks would save more but complicates undo and catch-up. Leave it until the database reaches half its free allowance.

### Source of truth

The strokes saved in Postgres are the drawing. Everything else is a temporary copy that can be thrown away and rebuilt from them.

- **Only the database decides** a stroke's author, its revision and whether it is deleted. The phone proposes a stroke and cannot set these.
- **The database announces changes.** The message that a stroke was saved, undone, cleared or restored is sent by the database function in the same transaction as the change. Phones never announce saves to each other.
- **Live points are a preview.** They are never saved, and the stored stroke always replaces them.
- **Phones detect missed changes.** Each announcement carries the new revision. If it is not the next one expected, the phone fetches what it missed. While a drawing is open, the phone also compares its revision with the database every 30 seconds, which catches a lost final announcement.
- **Unsaved strokes are marked as pending** on the phone until the database confirms them. They are retried after a failure. If the database refuses one, it is removed from the canvas and the person is told.
- **If a phone's copy looks wrong** (for example, its revision is ahead of the database), it discards the copy, keeps its pending strokes and reloads.
- **The widget picture is made only from saved strokes,** never from previews or pending ones, and carries the revision it shows.

### Live sync

- Each drawing has one private Realtime channel. Points in progress use Broadcast, grouped at the configured rate.
- Each live point carries the time since its stroke began. The receiving phone plays the points back with that timing, so the line grows at the speed it was drawn, with the same pauses and direction changes.
- Playback starts after the smoothing delay, which absorbs uneven arrival. If points arrive late, the line pauses and then plays slightly faster, up to twice the speed, until it has caught up. It never jumps.
- If a stroke's saved version arrives before playback ends, playback finishes first and the saved stroke then replaces it.
- If playback falls more than 2 seconds behind, or the phone was away for 30 seconds or less, the finished strokes appear at once. After a longer absence they are replayed, as described below.
- Two people's strokes play at the same time, each with its own timing.
- Nothing is streamed when no other member is present.
- A finished stroke is saved to Postgres and replaces the live line with the same ID.
- A live line with no new points and no saved stroke for 10 seconds is removed.
- Each drawing has a revision. Saving, undoing, clearing and restoring raise it inside a database function that locks the drawing. Catch-up asks for everything changed since a revision.
- Saving the same stroke ID twice has no further effect.
- Clearing needs a connection and hides only what has been saved so far. A stroke queued offline and sent later stays.
- Any member can restore the latest clear for 24 hours. The restored strokes return to their original place in the order, under anything drawn since, and appear at once without a replay.
- A stroke keeps two numbers: its place in the order, set when it is first saved and never changed, and the revision at which it last changed. The first decides stacking and the second drives catch-up.
- A person can undo repeatedly, back through their last 20 strokes in a drawing. A line that was split counts as one stroke, and one tap removes all its parts. There is no redo.
- When the server cuts a phone off for exceeding the live message limit, that phone halves its update rate, to no less than 2 a second, and lengthens its smoothing delay to match. It returns to the normal rate in steps over the next few minutes. Saved strokes are not affected.

### Replay of missed strokes

- Each phone remembers the last revision it showed for each drawing. On opening a drawing, or returning to it after more than 30 seconds away, it replays other people's strokes saved since then.
- The canvas first shows everything already seen, plus the person's own strokes. Missed strokes then play one after another, in saved order and with their original timing. Waits between strokes are cut to 0.3 seconds at most.
- A replay lasts 15 seconds at most. A longer one is sped up evenly to fit. Only the latest 200 missed strokes are replayed, and any earlier ones appear at once.
- A Skip button shows the finished drawing immediately. Starting to draw also skips the rest, so a replay never gets in the way.
- Strokes drawn live during a replay appear as normal. When the replay ends, all strokes are stacked in saved order.
- Strokes that were undone or cleared are not replayed.
- Someone opening a drawing for the first time, or on a phone that has lost its saved data, sees the finished drawing with no replay.
- If the phone's reduced-motion setting is on, there is no automatic replay.

### Drawing places

- The first stroke claims a place. The line shows at once and fades with a message if none is free.
- The phone renews its place while the pen moves. A place is freed by leaving or after 30 seconds without drawing.
- Places limit traffic and are not a security rule. The database accepts a finished stroke from any member, which is what lets offline strokes arrive later.

### Settings

All performance settings live in one database row, with a column for each. The numbers elsewhere in this spec are the starting values.

| Setting | Start | Allowed |
|---|---|---|
| Updates per second | 10 | 1 to 30 |
| Smoothing delay on other screens | 100 ms | 0 to 500 ms |
| People drawing at once, per drawing | 2 | 1 to 5 |
| Members per drawing | 5 | 2 to 20 |
| Points before a stroke splits | 2,000 | 200 to 5,000 |
| Seconds without drawing before a place is freed | 30 | 10 to 300 |
| Seconds before an abandoned live line is removed | 10 | 3 to 60 |
| Longest replay of missed strokes | 15 seconds | 0 to 60 seconds, 0 turns it off |
| Quiet time before the widget picture updates | 5 seconds | 1 to 60 seconds |
| Widget picture width and height | 512 pixels | 256 to 1,024 pixels |
| Space for all drawings together | 100 MB | 10 to 400 MB |

- The owner edits the row in the Supabase dashboard. Signed-in people can read it and cannot change it.
- The database rejects values outside the allowed range, so a typing mistake cannot break the app.
- The page reads the settings when a drawing opens and again after a reconnect. It keeps the last values it read, and has the starting values built in for a first run with no connection.
- Limits that everyone must share, such as members and drawing places, are also enforced by the database functions.
- Lowering the member limit does not remove anyone. It only stops new people joining.
- Edge Function environment variables are not used for these settings, because the page and the app cannot read them. They hold only secrets.

Three things that affect speed are not settings. The Supabase region is chosen when the project is created. The widget's 30-minute check is built into the app, and that is the shortest interval Android allows for it. How the canvas redraws is a code decision: finished strokes are kept as one cached picture, and only lines in progress are redrawn.

### Data

- Profiles, canvases, members, invites, strokes, pen places, devices, settings and measurements each have a table.
- Pictures are stored in a private bucket. Publishing a new one deletes the old one.
- Strokes, members, invites and pen places reference their drawing with `on delete cascade`, so deleting the drawing deletes all of them in one step. None can exist without a drawing.
- Pictures are files, which the cascade does not reach. The delete function removes the picture first and the drawing second. If the second step fails, the drawing still exists and its picture is made again.
- When the last member leaves a drawing, it is deleted the same way.
- An hourly job inside the database removes the points of strokes cleared over 24 hours ago, markers over 7 days old and measurements over 30 days old.

### Access

- People sign in anonymously. There is no recovery: clearing browser data or reinstalling means a new invite. The browser and the app count as separate people.
- Only people the owner approved can create drawings. The owner makes a one-time approval code in the Supabase dashboard, and the database checks the approval. Joining by invite needs no approval.
- Every table has row-level security based on membership. All changes go through database functions, never direct writes.
- Invite codes have 8 random characters, are stored hashed, and expire after 7 days.
- Supabase service keys exist only as Edge Function secrets.

### Creators

- A drawing can have more than one creator. The person who made it is the first, and a creator can make any member a co-creator. Wherever this spec says "the creator can", any creator can.
- When the last creator leaves, the member who joined earliest becomes creator.
- A creator who reinstalled or lost their saved data never formally leaves. So if no creator has opened a drawing for 14 days, the longest-standing member who opens it becomes a co-creator.

### iPhone access

- Safari deletes a site's saved data after seven days of browser use without a visit to that site. This would remove the person's sign-in and any unsent strokes. A page added to the Home Screen is not affected in the same way ([WebKit](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)).
- On an iPhone, an invite link opened in Safari shows how to add the page to the Home Screen and offers a button to copy the invite code. The person opens it from the Home Screen and pastes the code there, because the two do not share a sign-in.
- They can choose to continue in Safari, after a short warning that access may be lost.

### App versions

- The settings row also holds the oldest supported version and the download link. The app and page check it when they open.
- An older Android app shows "Please update" with the link and stops syncing. Unsent strokes stay on the phone and are sent after the update. An older page reloads itself.

### Measurements

- The server logs how long a live line took to appear for a friend, how long a widget took to fetch a new picture, how long a drawing took to open, and errors.
- Widget delay runs from publishing a picture to the widget fetching it, both on the server's clock. Line delay is approximate, because it compares two phones using each one's estimated offset from the server. One stroke in ten is measured.
- Each entry has the app version, the type of phone and a random ID for the device. It never has nicknames, drawing names, strokes or pictures. Entries are deleted after 30 days.
- The first screen tells people that speed and errors are recorded for the test.

### Protections

- **Attempt limits.** A person can try 10 wrong invite codes an hour, create 20 drawings, and save 300 strokes a minute. A drawing holds up to 10,000 strokes and 10 MB, and all drawings together up to the storage limit. Strokes over the per-minute limit stay in the phone's queue and are sent later, so a long offline session loses nothing. Someone can get around a per-person limit by signing in again, so the length of the invite code and Supabase's own sign-in limit still matter.
- **Size checks.** The server rejects a stroke with too many points, points outside the canvas, or a type, colour or width that is not on offer. It rejects a picture that is not a PNG, is over 1 MB, or is not the configured size.
- **Live data checks.** A phone checks each live message before drawing it and ignores any that is malformed or too large. One bad message never stops the canvas.
- **Safe names.** Nicknames and drawing names are 1 to 40 characters and are always shown as plain text, never as HTML.
- **Locked-down Android app.** The WebView loads only the bundled canvas. Other links open in the phone's browser. The bridge accepts a short fixed list of messages. The widget's device key is kept in Android's secure storage.
- **Delete a drawing.** The creator can permanently delete a drawing after a confirmation. Its strokes, members, invites and picture are removed, open canvases close, and widgets ask for another drawing at their next refresh.

Accepted for this test: a forwarded invite works until it expires, is replaced or the drawing is full. Members are trusted not to disrupt live drawing. The owner of the Supabase project can see all drawings, because they are not end-to-end encrypted.

### Widget

- The last person to draw renders a 512 x 512 PNG after the quiet time, or when the app goes to the background. It is uploaded with its revision, and an older picture never replaces a newer one.
- If that upload never happens, the next member to open the drawing does it.
- The drawer's own widget refreshes directly. Other members' widgets find the new picture at their next check, or when the person opens the app. Android may delay a check while the phone sleeps.
- There is no push service in this version, so Supabase is the only backend. Firebase is an optional later step if testing shows that 30 minutes is too slow.
- The widget also checks every 30 minutes.
- The widget does not share the canvas sign-in. Each device gets its own random key, stored hashed on the server, that can only fetch pictures for drawings the person belongs to.

### Delivery

- The Android app file is built in Expo's cloud and shared by link. The web page is hosted on Vercel's free Hobby plan, which serves only the built page. All data stays in Supabase.
- The owner creates the accounts and enters all secrets. Creating cloud projects and deploying need the owner's go-ahead.

## Testing Decisions

A good test does what a person or a phone does and checks what they would see. It does not check internal functions, so the code can be reorganised without rewriting tests. There are no existing tests to follow, because the project is new.

There are two automated seams.

### Seam 1: the web canvas in a real browser

This is the main seam. Automated browsers open the built page as separate people, connected to a real Supabase test project. The tests draw with pointer input and check the other browser's canvas. They cover:

- joining by link and by code, and each invite failure
- drawing live from one browser to another
- a stroke drawn slowly, paused, then finished quickly, playing back with the same pattern in the other browser
- late live messages being caught up without a jump
- undo, clear, and clear while another person is drawing
- erasing part of another person's line, seeing it in both browsers, and undoing it to bring the line back
- a stroke saved after an eraser stroke staying whole, and two crossing strokes ending in the same order in both browsers
- a third person being turned away, then getting a place
- going offline, drawing, reconnecting, with nothing lost or repeated
- opening a drawing late
- returning to a drawing and seeing only the missed strokes replayed, in order
- skipping a replay with the button and by starting to draw
- a missed announcement being noticed and repaired, both in the middle of a session and as its last message
- a refused stroke disappearing with a message
- after a busy session, both browsers and a fresh third one showing the same strokes in the same order
- a long replay finishing within the limit, and no replay of undone strokes or on a first visit
- removal while the drawing is open
- restoring after a clear, including strokes drawn in between
- an old app version being told to update without losing unsent strokes
- a phone cut off for too many messages slowing down and recovering
- an iPhone visitor being shown the Home Screen steps, and joining with the copied code
- deletion while the drawing is open
- malformed live messages being ignored while drawing continues
- a nickname and a drawing name containing HTML being shown as plain text

Ink, Document and Sync are tested through this seam and do not get their own test suites. The shell bridge is tested here with a stand-in for the Android app.

### Seam 2: the backend as a client sees it

Some rules cannot be seen through the page, because the page never tries to break them. These tests call the public Supabase API as a member, a non-member and a removed member, and check that:

- a non-member cannot read a drawing, its strokes, its picture or its live channel
- nobody can write to a table directly
- nobody can undo another person's stroke
- an older picture cannot replace a newer one
- a device key works only for its owner's drawings, and stops working after removal
- wrong invite codes are refused after the hourly limit, even when the next code is right
- oversized or invalid strokes and pictures are rejected
- only the creator can delete a drawing, and no rows or picture for it remain afterwards
- a drawing is deleted when its last member leaves
- the right member becomes creator when the last one leaves, or after 14 days without one
- cleared strokes cannot be restored after 24 hours, and their points are gone
- measurements contain no names or drawing content, and members cannot read them
- a late offline stroke for a deleted drawing is refused

### By hand on real phones

Touch smoothness and widget delays cannot be judged properly by automated tests here. Use at least one Android phone and one iPhone, on Wi-Fi and mobile data.

- Fast drawing shows no visible stutter or missing parts.
- A friend's line appears within half a second on a good connection, in at least 9 of 10 strokes.
- Tapping the widget opens the right drawing, ready to draw.
- A drawing with 500 strokes is ready within 2 seconds on a good connection.
- Widget update times are recorded over three days, with the phone awake and asleep. There is no pass mark, because Android controls this delay.

### Test environment

Docker is not installed on the development computer, so a local Supabase is not available. Tests use a second free Supabase project, kept apart from the one friends use. Supabase allows two active free projects. If both are in one organisation, they share its monthly allowance.

## Out of Scope

- An iPhone home-screen widget.
- Freehand drawing inside the widget itself.
- Publishing to a store, and what that requires: reporting, blocking, terms, content filtering and account deletion.
- Public drawings or finding strangers.
- Email, Google or Apple sign-in, and account recovery.
- Push messages, including notifications such as "Sam drew something" and refreshing a friend's widget soon after drawing.
- Shapes, text, images, layers and chat.
- Zooming the canvas, and redo.

## Further Notes

- **Build order:** the canvas alone on real phones, then live drawing, then the Android app and widget. Stop after the first step if drawing is not smooth. If only the Android app feels slow, replace its canvas with native drawing and keep the stroke format.
- **Free limits:** Supabase Free allows 100 live messages a second. A pair drawing uses 40. Five connected members with two drawing uses all 100. Lower the update rate first if several drawings are busy.
- **Pausing:** Supabase Free pauses a project after a week without use and has no automatic backups. This is accepted for the test.
- **Installing on Android:** friends see a security warning. In Brazil, Indonesia, Singapore and Thailand, the app may need Google's free limited-distribution registration first.
- **Still for the owner to decide:** the app's name and look, and whether to add saving a drawing to photos. The name is needed before the first Android build, because the app's internal ID is awkward to change later.
- **To confirm while planning:** current library versions, and that the bundled page keeps its sign-in and offline strokes inside the app.

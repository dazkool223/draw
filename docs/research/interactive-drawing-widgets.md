# Interactive drawing widgets on iOS and Android

Researched 2026-12-17. Sources are official docs, first-party source code, and package registries. Each claim has a link. Lines marked **Inference** are my reading of the sources, not something a source states. No code was built or run on a device.

Decided by the user: drawings are shared with other people. Still open: how big the sharing group is, and whether "widget" means the home screen. This document assumes the home screen when comparing designs, and covers the other places a widget can live.

## Bottom line

**iOS: no freehand drawing inside a widget.** Widgets accept taps on `Button` and `Toggle`, plus links into the app. Your code is not running while the widget is on screen, and the system renders an archived copy of the view ([Apple, interactivity](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)). iOS 27 did not change this. Apple's 2026 session still says interactive elements are "either a toggle or a button" ([WWDC26 session 277](https://developer.apple.com/videos/play/wwdc2026/277/)).

**Android: not with normal widgets, and possibly on Android 16+ with Remote Compose.** Google's widget guide allows only touch and vertical swipe ([widgets overview](https://developer.android.com/develop/ui/views/appwidgets/overview)). Remote Compose is newer. Its player ships inside Android and follows a dragging finger without calling the app ([Android 17 player source](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/core/java/com/android/internal/widget/remotecompose/player/platform/RemoteComposeView.java)). I found no official drawing example and no documented way to get a whole stroke back to the app. Treat it as an experiment.

**Recommended direction.** The widget shows the latest shared drawing. A tap opens a full-screen canvas in the app. Finishing a stroke updates everyone else's widget by push. This works on both platforms with documented APIs. A tappable pixel grid is the best add-on if drawing without leaving the home screen matters most.

**Recommended stack.** Expo and React Native for the app, `react-native-skia` plus `perfect-freehand` for the canvas, a small Swift widget and a small Kotlin widget, and Supabase for data, live drawing and push sending.

## Feasibility by platform

| Capability | iOS 27 | Android, classic RemoteViews or Glance | Android 16+, Remote Compose |
|---|---|---|---|
| Show a shared drawing | Yes | Yes | Yes |
| Tap opens the canvas | Yes | Yes | Yes |
| Tap changes the widget in place | Yes, iOS 17+ | Yes | Yes, without waking the app |
| Pixel grid | Yes, coarse | Yes, coarse | Yes |
| Follow a dragging finger | No | No | Yes in the player source |
| Ink that stays in the widget | No | No | Plausible, unproven |
| Send a freehand stroke to the app | No | No | No documented route |
| Remote update by push | iOS 26+, budgeted | FCM, then the app redraws | FCM, then the app redraws |

## 1. iOS

### What a widget accepts

- `Button` and `Toggle` work in all the system sizes, and in the circular and rectangular Lock Screen sizes. On a locked device they do nothing until the person unlocks ([Apple, interactivity](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)).
- `Link` and `widgetURL` open the app at a chosen screen ([Apple, linking](https://developer.apple.com/documentation/widgetkit/linking-to-specific-app-scenes-from-your-widget-or-live-activity)).
- Widgets cannot use wrapped UIKit views. That rules out PencilKit's `PKCanvasView`. SwiftUI `Canvas` is on the supported list, for drawing output only ([Apple, SwiftUI views](https://developer.apple.com/documentation/widgetkit/swiftui-views)).
- **Inference:** no gesture view appears on that list, and app intents carry only parameters set when the view was built. So a widget has no way to learn where inside a button a finger landed.

### Other places

| Place | What you get |
|---|---|
| Lock Screen | Same buttons and toggles in small sizes, inactive while locked ([source](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)) |
| StandBy | Uses the small widget. Apple advises glanceable content ([source](https://developer.apple.com/documentation/widgetkit/adding-standby-and-carplay-support-to-your-widget)) |
| Control Center | A button or toggle with a symbol icon. It can open the app ([source](https://developer.apple.com/documentation/widgetkit/creating-controls-to-perform-actions-across-the-system)) |
| Live Activity | Buttons and toggles, up to eight hours active, 4 KB of data ([source](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities)) |
| iMessage app | A real view controller. Live messages can show an interactive view inside the conversation ([source](https://developer.apple.com/documentation/messages/msmessagelivelayout)) |

**Inference:** an iMessage app can host a real touch canvas because it runs your own view controller. Its expanded style is the safer place, since drags inside the transcript may fight with scrolling. It is the only iOS surface outside the app that I found with this ability.

### Reload budget

- A frequently viewed widget typically gets 40 to 70 refreshes a day. Timeline entries should be at least about 5 minutes apart ([Apple, keeping a widget up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)).
- Reloads caused by a tap on the widget's own button do not count. Neither do reloads while the app is in the foreground (same page).
- A button or toggle tap always guarantees a reload ([Apple, interactivity](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)). Apple gives no latency figure.
- iOS 27 adds the tall `systemExtraLargePortrait` size on iPhone ([Apple](https://developer.apple.com/documentation/widgetkit/widgetfamily/systemextralargeportrait)).

### Memory

Developers on Apple's forums report crashes at a 30 MB limit ([thread](https://developer.apple.com/forums/thread/713561)). I found no Apple documentation page that states the number. Keep the widget image small and rendered to size.

### Widget push

- `WidgetPushHandler` needs iOS 26 ([Apple](https://developer.apple.com/documentation/widgetkit/widgetpushhandler)).
- The widget extension gets its own push token. Your server sends to APNs with push type `widgets` and topic `<bundleID>.push-type.widgets`. Widgets cannot use broadcast channels ([Apple, widget push](https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications)).
- A push tells WidgetKit to reload. The widget then fetches its content. One push updates all push-enabled widgets of the app on that device ([WWDC25 session 278](https://developer.apple.com/videos/play/wwdc2025/278/)).
- Pushes are budgeted and "performed opportunistically". Apple suggests throttling on your server, and a user notification for anything urgent (same session).

## 2. Android

### Classic widgets and Glance

- `RemoteViews` allows a fixed list of layouts and views. Subclasses are not supported, so no custom drawing view ([RemoteViews](https://developer.android.com/reference/android/widget/RemoteViews)).
- Horizontal swipes belong to the home screen. Only touch and vertical swipe are available ([overview](https://developer.android.com/develop/ui/views/appwidgets/overview)).
- Glance has its own composables and carries the same limits ([Glance](https://developer.android.com/develop/ui/compose/glance/create-app-widget)). Stable is 1.2.0, from August 2026 ([releases](https://developer.android.com/jetpack/androidx/releases/glance)).
- Taps can start an activity or run a callback in the app ([Glance interaction](https://developer.android.com/develop/ui/compose/glance/user-interaction)).
- `setOnStylusHandwritingPendingIntent` reacts to a stylus, but only to launch a text field. It does not deliver ink ([RemoteViews](https://developer.android.com/reference/android/widget/RemoteViews)).

### Update and memory limits

- `updatePeriodMillis` cannot go below 30 minutes ([advanced widgets](https://developer.android.com/develop/ui/views/appwidgets/advanced)). An app can also update the widget when it receives a broadcast or user action (same page).
- Bitmaps in one update may use at most screen width x height x 4 x 1.5 bytes. From Android 17 going over throws an exception ([AppWidgetManager](https://developer.android.com/reference/android/appwidget/AppWidgetManager)).

### Remote Compose

What is confirmed:

- The app sends a small document. The launcher's player draws it and handles touch and animation locally ([concepts](https://developer.android.com/develop/ui/compose/system/remote-compose)).
- `RemoteViews.DrawInstructions` arrived in API 35 ([reference](https://developer.android.com/reference/android/widget/RemoteViews.DrawInstructions)). Google says the widget player has shipped since API 36, which is Android 16 ([Dev Summit talk](https://developer.android.com/events/dev-summit/talks/powering-interactive-surfaces-with-remote-compose.txt)).
- The Android 16 player passes `ACTION_MOVE` drag positions into the document ([source](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-release/core/java/com/android/internal/widget/remotecompose/player/platform/RemoteComposeCanvas.java)).
- The Android 16 operation list includes touch expressions and appending to a path ([source](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-release/core/java/com/android/internal/widget/remotecompose/core/Operations.java)).
- Google's launcher source treats these widgets as scrollable and keeps the home screen from stealing the drag ([Launcher3, Android 16](https://android.googlesource.com/platform/packages/apps/Launcher3/+/refs/heads/android16-release/src/com/android/launcher3/widget/LauncherAppWidgetHostView.java)).
- Google's samples include a paddle game controlled by dragging, though it targets the in-app player rather than the widget profile ([sample](https://github.com/androidx/androidx/blob/androidx-main/compose/remote/integration-tests/player-view-demos/src/main/java/androidx/compose/remote/integration/view/demos/dsl/games/DslGamePaddleBattle.kt)).

What stands in the way:

- The library is at 1.0.0-alpha26, released 2026-12-16. APIs are renamed in most releases ([releases](https://developer.android.com/jetpack/androidx/releases/compose-remote)).
- The widget base class and widget profiles are marked as restricted to the library itself ([RemoteComposeWidget](https://github.com/androidx/androidx/blob/androidx-main/compose/remote/remote-creation-compose/src/androidMain/kotlin/androidx/compose/remote/creation/compose/widgets/RemoteComposeWidget.android.kt)).
- The only channel back to the app that I found is an action carrying one text string ([RemoteViews source](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/core/java/android/widget/RemoteViews.java)). Nothing documents sending a list of points.
- Samsung, Xiaomi and other launchers are not covered by any source I found.

**Inference:** local ink in the widget looks buildable on Android 16+ by tying a path to the finger position. Saving and sharing that ink is the unsolved part, and this product is about sharing. A two-to-three day spike on a Pixel and a Samsung phone would settle it.

### Android alternatives

| Option | Fit |
|---|---|
| Translucent activity opened by a widget tap | Good. It is a normal activity with full touch. **Inference:** it can look like the widget expanding. Android 12+ launchers animate the launch from the widget ([source](https://developer.android.com/develop/ui/views/appwidgets/enhance)) |
| Bubble | Hosts a real activity over other apps. Built for conversations and created from a notification ([source](https://developer.android.com/develop/ui/views/notifications/bubbles)) |
| Live wallpaper | Can receive raw touches if enabled ([source](https://developer.android.com/reference/android/service/wallpaper/WallpaperService.Engine)). **Inference:** strokes would clash with home screen swipes |

## 3. Workable designs

| Design | iOS | Android | For | Against |
|---|---|---|---|---|
| A. Show drawing, tap to open canvas | Yes | Yes | Real drawing, documented APIs, one mental model | Leaves the home screen |
| B. Tappable pixel grid | Yes | Yes | Drawing happens in the widget | Coarse, one pixel per tap |
| C. Cursor controls, like an Etch A Sketch | Yes | Yes | Few tap targets, finer lines | Slow, one step per tap |
| D. Remote Compose ink | No | Experiment | True freehand | Alpha, no sharing route, Android 16+ only |

**Grid size on iOS.** Apple recommends 44x44 pt targets and lists 28x28 pt as the minimum ([HIG accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)). A large widget on a 430x932 pt phone is 364x382 pt ([HIG widgets](https://developer.apple.com/design/human-interface-guidelines/widgets)). By arithmetic that is 8x8 cells at 44 pt, or about 13x13 at 28 pt. Start with 8x8. Apple also warns against app-like layouts in widgets (same page).

**View counts.** I found no documented cap on buttons in an iOS widget. On Android, `RemoteViews` objects nested inside each other more than 10 deep are rejected, and a size map holds at most 16 of them ([RemoteViews source](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android17-release/core/java/android/widget/RemoteViews.java)). I found no documented cap on click actions.

**Latency per tap.** Neither platform publishes a number. On iOS each tap runs the intent and then reloads the timeline. `Toggle` changes its look before the code finishes, so a grid made of toggles will feel faster than one made of buttons ([Apple](https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities)). Measure this in a prototype.

My pick is A first. Add B as a separate "pixel" widget if testing shows people want it. Skip C.

## 4. Getting a drawing onto someone else's widget

### The path

1. The drawer lifts a finger. The app saves the stroke to Postgres.
2. After a short pause the app renders a PNG and uploads it to Storage with a revision number.
3. A database webhook calls an Edge Function.
4. The function looks up the other members' tokens and sends an APNs widget push and an FCM message.
5. Each device fetches the new PNG and redraws the widget.

### What to expect

| | iOS | Android |
|---|---|---|
| Trigger | WidgetKit push, iOS 26+ | FCM data message, then the app updates the widget |
| Who draws | The widget extension fetches and renders | The app's background handler updates the widget |
| Limit | Budgeted and opportunistic ([source](https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications)) | 240 messages a minute per device ([source](https://firebase.google.com/docs/cloud-messaging/throttling-and-quotas)) |
| Main delay | System discretion | Doze, for normal priority ([source](https://firebase.google.com/docs/cloud-messaging/android/message-priority)) |
| Older OS | Background push, at most two or three an hour and not guaranteed ([source](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app)) | Same FCM path |

Neither company promises a delivery time. **Inference:** expect seconds when things go well, and many minutes when the device is idle or the budget is spent. Do not promise live updates in the widget. Live drawing belongs in the open app.

Details that affect the design:

- Apple does not say whether widget pushes share the 40 to 70 daily reloads. Assume they do, and send one push per finished drawing session rather than one per stroke.
- High-priority FCM messages are meant to produce a visible notification. Apps that use them silently can be downgraded ([source](https://firebase.google.com/docs/cloud-messaging/android/message-priority)). Use normal priority for silent refreshes.
- FCM has a new preview API that splits messages into `remote_notification`, delivered without delay, and `background_sync`, which may be batched ([source](https://firebase.google.com/docs/cloud-messaging/send/v2-api)). It is pre-release, so build on the current API first.
- Apps with an active widget are exempt from Android's most restricted standby bucket ([source](https://developer.android.com/topic/performance/appstandby)).
- A visible notification such as "Sam drew something" is the dependable fast path on both platforms. It is also the one that brings people back. Apple requires that the app still works without push ([guideline 4.5.4](https://developer.apple.com/app-store/review/guidelines/)).
- Widget extensions can make network requests, but may be stopped before one finishes ([source](https://developer.apple.com/documentation/widgetkit/making-network-requests-in-a-widget-extension)). Keep the PNG small.

## 5. Canvas libraries

| Library | Licence | Latest | Platforms | Stroke format | Fit |
|---|---|---|---|---|---|
| [react-native-skia](https://www.npmjs.com/package/react-native-skia) | MIT | 3.14.0, 2026-12-03 | iOS, Android, web | You define it | Best renderer for Expo |
| [perfect-freehand](https://www.npmjs.com/package/perfect-freehand) | MIT | 1.2.3, 2026-02-01 | Any JavaScript | Input points you keep as JSON | Best stroke shaping, pairs with Skia |
| [tldraw](https://www.npmjs.com/package/tldraw) | Own licence | 5.7.0, 2026-12-02 | React web | JSON store | Avoid, see below |
| [Excalidraw](https://www.npmjs.com/package/@excalidraw/excalidraw) | MIT | 0.18.1, 2026-04-20 | React web ([docs](https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation)) | JSON scene | Needs a WebView, too much UI |
| [scribble](https://pub.dev/packages/scribble) | MIT | 0.10.0+1, 2024-04-06 | Flutter | JSON sketch | No release in over two years |
| [flutter_drawing_board](https://pub.dev/packages/flutter_drawing_board) | MIT | 1.0.1+2, 2026-01-20 | Flutter | JSON | Best ready-made board for Flutter |
| [perfect_freehand](https://pub.dev/packages/perfect_freehand) | MIT | 2.5.2+1, 2026-01-26 | Flutter | Input points | Good for a custom Flutter canvas |
| [PencilKit](https://developer.apple.com/documentation/pencilkit) | Apple, closed | Ships with iOS | Apple only | `PKDrawing` binary data | Android cannot read it |
| [androidx.ink](https://developer.android.com/jetpack/androidx/releases/ink) | [Apache 2.0](https://github.com/androidx/androidx/blob/androidx-main/LICENSE.txt) | 1.0.0 stable, 1.1.0-alpha14 | Android, iOS 15+, JVM | [Compact binary](https://developer.android.com/develop/ui/compose/touch-input/stylus-input/ink-api-state-preservation) | Strong for a Kotlin Multiplatform app |

The JSON claims for tldraw, Excalidraw, scribble and flutter_drawing_board come from general knowledge of those libraries. I did not check them against their docs.

**Skia has moved.** Version 3 is published as `react-native-skia`, and the project links a migration guide from `@shopify/react-native-skia` ([README](https://github.com/Shopify/react-native-skia)). It needs React Native 0.79+ and Reanimated 4+ ([npm](https://www.npmjs.com/package/react-native-skia)). It can save the canvas as an image, which gives you the widget PNG ([docs](https://wcandillon.github.io/react-native-skia/docs/canvas/overview/)).

**tldraw is not open source in the usual sense.** Its licence forbids production use without a key or agreement ([LICENSE](https://github.com/tldraw/tldraw/blob/main/LICENSE.md)). Free hobby licences exist on request ([pricing](https://tldraw.dev/pricing)).

Store strokes in your own small JSON shape: id, colour, width, and points in 0 to 1 coordinates. Every library above can draw from that, and it does not tie you to one.

## 6. Framework options

| Option | Widget UI | Notes |
|---|---|---|
| [expo-widgets](https://docs.expo.dev/versions/latest/sdk/widgets/) 58.0.34 | TypeScript on both, separate layouts | Android is opt-in with a limited component list. Push is documented for Live Activities only |
| [Voltra](https://github.com/callstackincubator/voltra) 2.9.1 | JSX on both | Android widget fetches are scheduled, 15 minutes at best ([docs](https://www.use-voltra.dev/android/development/server-driven-widgets)) |
| [react-native-android-widget](https://saleksovski.github.io/react-native-android-widget/docs/update-widget) 0.26.1 | JSX, Android only | Native code can trigger an update after a push |
| [@bacons/apple-targets](https://github.com/EvanBacon/expo-apple-targets) 5.0.0 | Swift | Adds a real widget target to an Expo app |
| [home_widget](https://pub.dev/packages/home_widget) 0.11.0 | Mostly Swift and Kotlin, or a PNG of a Flutter widget | Flutter rendering does not work fully in the background ([docs](https://docs.page/abausg/home_widget/features/render-flutter-widgets)) |
| Kotlin Multiplatform or fully native | Swift and Kotlin | Most control, most work, and harder to develop from Windows |

I recommend Expo with a Swift widget and a Kotlin Glance widget. The widgets only show an image and open a link, so there is little native code to write. Swift matters because I found no shared-code library that documents iOS home-screen widget push, and that push is how a friend's drawing arrives. Start with `expo-widgets` for the first prototype, then swap if push is still missing.

### Building for iOS from Windows

- Expo Build compiles and signs iOS apps in the cloud ([docs](https://docs.expo.dev/build/introduction/)). The free plan includes 15 iOS and 15 Android builds ([pricing](https://expo.dev/pricing)).
- Store builds need the $99 Apple Developer Program. Google Play is a one-time $25 ([docs](https://docs.expo.dev/build/setup/)).
- The app and widget share data through an App Group ([session 277](https://developer.apple.com/videos/play/wwdc2026/277/)). Expo Build syncs that capability for you ([docs](https://docs.expo.dev/build-reference/ios-capabilities/)).
- Widget push needs the push capability on the widget extension itself ([Apple](https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications)).
- **Inference:** the weak spot is the debug loop. Without a Mac you cannot use Xcode's widget previews. Budget for a physical iPhone and slower Swift iteration, or rent a cloud Mac for that stretch.

## 7. Supabase

### Data model

Keep both forms. Strokes are the truth. The PNG is a cache for the widget.

| Table | Purpose |
|---|---|
| `canvases` | One shared drawing, with a current revision |
| `canvas_members` | Who can see and draw, with a role |
| `invites` | Hashed code, expiry, maximum uses |
| `strokes` | UUID, canvas, author, `jsonb` points, server sequence, deleted flag |
| `devices` | User, platform, push token, token type |
| `reports`, `blocks` | Needed by store policy |

### Sharing and access

- Put row-level security on every table. The rule is "the user is a member of this canvas".
- Redeem an invite through a database function, so nobody can list codes or add themselves directly. This is my design advice.
- Pairs and small groups use the same tables. A pair is a canvas with two members. A public feed is a different product with far heavier moderation.
- Store PNGs in a private bucket. A signed URL skips the access check until it expires ([docs](https://supabase.com/docs/guides/storage/security/access-control)), so keep lifetimes short for the widget.

### Anonymous or real accounts

Anonymous sign-in makes the first minute easy. Those users still have the `authenticated` role, so your policies apply to them. They lose the account on sign-out or a new device ([docs](https://supabase.com/docs/guides/auth/auth-anonymous)). Anonymous sign-ins are limited to 30 an hour per IP address by default (same page).

I suggest anonymous sign-in to draw and accept an invite, with a prompt to link Apple or Google soon after. Someone who loses a phone would otherwise lose the shared canvas. If you offer Google sign-in on iOS, Apple requires an equivalent privacy-focused option ([guideline 4.8](https://developer.apple.com/app-store/review/guidelines/)).

### Two people drawing at once

Freehand drawing is easy to merge because strokes are separate objects.

- Insert each stroke as its own row with an ID made on the device. Two people never edit the same row, and a retry cannot create a duplicate.
- Order by a server sequence, so everyone stacks strokes the same way.
- Undo and erase mark your own stroke as deleted. Clearing the canvas is an event with a sequence number.
- Attach the highest included sequence to each PNG. Reject an upload older than the current one, or a slow phone will overwrite a newer picture.
- A conflict-free library such as [Yjs](https://www.npmjs.com/package/yjs) is unnecessary here. Reconsider it if people can move or edit each other's shapes.

### Live drawing in the open app

Use Broadcast on a private channel for points in progress, then save the finished stroke. Supabase recommends Broadcast for scale, because Postgres Changes checks access once per subscriber for each change and runs on a single thread ([docs](https://supabase.com/docs/guides/realtime/postgres-changes)). Access to private channels is set by policies on `realtime.messages` ([docs](https://supabase.com/docs/guides/realtime/authorization)).

### Limits on the free plan

| Limit | Free |
|---|---|
| Live connections | 200 |
| Live messages | 100 a second, counting sent and delivered ([limits](https://supabase.com/docs/guides/realtime/limits)) |
| Live messages a month | 2 million |
| Database, file storage, egress | 500 MB, 1 GB, 5 GB |
| Edge Function calls | 500,000 a month |
| Inactivity | Project pauses after one week |

Figures without their own link are from [Supabase pricing](https://supabase.com/pricing). Pro starts at $25 a month.

One person drawing at 10 updates a second to four viewers makes 50 messages a second. That is half the free limit from a single canvas, so batch points. The free plan is fine for development, but the weekly pause makes it a poor choice for launch.

### Sending push

Database webhooks run asynchronously and can call an Edge Function ([docs](https://supabase.com/docs/guides/database/webhooks)). Supabase has an FCM example ([docs](https://supabase.com/docs/guides/functions/examples/push-notifications)). I found no Supabase example for APNs widget push, so you would write that request yourself.

Edge Functions get 2 seconds of CPU, 256 MB of memory, and cannot run the `sharp` image library ([docs](https://supabase.com/docs/guides/functions/limits)). Render the PNG on the drawer's phone instead.

## 8. Store rules for shared drawings

| Requirement | Apple | Google Play |
|---|---|---|
| Filter objectionable content | Required | Moderation "as is reasonable" for the app |
| Report content | Required, with timely responses | Required in the app |
| Block users | Required | Required for one-to-one and public features |
| Terms accepted before posting | Not stated in 1.2 | Required |
| Published contact details | Required | Not stated on this page |
| Delete account in the app | Required | Required, plus a web link |

Sources: [Apple guidelines 1.2 and 5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/), [Google UGC policy](https://support.google.com/googleplay/android-developer/answer/9876937), [Google account deletion](https://support.google.com/googleplay/android-developer/answer/13327111).

- Google's definition covers content visible to "at least a subset" of users, so a private pair still counts. Apple's rule has no exception for private groups.
- Apple says automatically created guest accounts must be deletable too ([support page](https://developer.apple.com/support/offering-account-deletion-in-your-app/)). Anonymous sign-in does not avoid this.
- Apple warns that random or anonymous chat does not belong on the store (guideline 1.2). Connect people by invite, not by matching strangers.
- A widget puts someone else's drawing on your home screen without you opening anything. **Inference:** blocking should clear the widget at once, and leaving a canvas should replace the image.
- Automatic filtering is the hard one for drawings. Apple wants a method in place. Plan an image check before a PNG goes out, and ask yourself how you will handle reports.

## 9. Suggested order of work

1. Canvas in the app, strokes saved to Supabase, one shared canvas by invite.
2. Widgets on both platforms that show the PNG and open the canvas.
3. Push from one phone to the other's widget. Measure real delays over several days.
4. Reporting, blocking, terms and account deletion, before any store submission.
5. Optional: a pixel grid widget, and the Remote Compose spike.

Step 3 carries the most risk, so reach it early.

## Questions for the user

1. Does "widget" mean the home screen? If an iMessage app would do, real freehand drawing outside the app is likely possible on iOS.
2. Is it acceptable that a tap opens a full-screen canvas? If not, the choice on iOS is a pixel grid.
3. Who shares a canvas: a pair, a small group, or the public? I would start with pairs or small groups.
4. Is iOS 26 an acceptable minimum for prompt widget updates?
5. How late can a friend's drawing appear in the widget? If the answer is "never more than a few seconds", the widget alone cannot do it.
6. Accounts from the start, or anonymous first?
7. Do you have an iPhone, and can you get a Mac or cloud Mac when needed?
8. Will children use it? That brings extra rules I did not research.

## Not verified

- Freehand ink, and sending it back, in a Remote Compose widget. This is read from source code, not tested.
- Remote Compose widgets on Samsung and other non-Google launchers.
- Google's "Remote Compose Gaming Widgets" post. The page returned 404. A search excerpt said these widgets work best on Android 17+ and not at all before Android 16.
- Real push-to-widget delays on either platform, and per-tap latency.
- The 30 MB iOS widget memory limit, which appears only in forum posts.
- Whether iOS widget pushes share the daily reload budget.
- Whether `expo-widgets` or Voltra can receive iOS widget pushes. Their docs do not mention it.
- The stroke formats noted in section 5.
- Whether a free Apple account can test widget push on a device.

# The Android app

One screen that shows the page from `web/`, built in. The page is not loaded from its address: it comes with the app, or with an update made with `npm run ota` (see below).

| File | Holds |
|---|---|
| `identity.json` | The app's name, its id and the page's address. **Never change the id or the address after the first friend has installed it**: the sign-in and unsent lines would be lost |
| `src/app.tsx` | The screen: the canvas, the Back button, and links |
| `src/messages.ts` | The fixed list of messages between the canvas and the app. The canvas's side is `web/src/bridge.ts` |
| `src/widget.tsx`, `src/widget-data.ts`, `src/widget-rules.ts` | The home-screen widget: how it looks, how it fetches and keeps its picture, and what each answer means |
| `src/chooser.tsx` | The list of drawings for a widget |
| `scripts/canvas.mjs` | Builds the page and puts it in the app |

## Check it on this computer

Needs `npm install` here and in `web/`. These checks need no Android tools.

```powershell
npm run typecheck; npm test; npm run bundle
```

## Build the APK on this computer

```powershell
npm run apk
```

The app is then in `app/dist/doodly.apk`. It needs Java 21 and these Android tools in `C:\Users\<you>\Android\Sdk`: `platform-tools`, `platforms;android-37.0`, `build-tools;37.0.0`, `ndk;27.1.12297006` and `cmake;3.31.6`.

**Back up the folder `C:\Users\<you>\.doodly`.** It holds the signing key and its password. Android only installs a new version over the old one when both have the same key. Without it every friend has to remove the app first, and loses their sign-in and unsent lines. Never put the folder in this project.

`eas.json` is for building in Expo's cloud instead. That uses another key unless this one is given to Expo, so do not mix the two.

## Send an update without a new APK

```powershell
npm run ota
```

This checks the app, builds the page into it and publishes both to [the project on Expo](https://expo.dev/accounts/dazkool/projects/doodly). **It changes the app on every friend's phone.** A phone looks for an update when Doodly opens and uses it the next time the app starts, so a friend may have to close and open it twice. Without internet it opens as before. Each opening of the app therefore also asks Expo's server.

- It works for changes to the page and to the files in `src/`.
- A new or newer package, or a change in `app.config.ts`, needs a new APK. Raise `version` in `app.config.ts` first: updates go only to apps with the same version.
- Apps from before 1.1.0 have no updates. Friends with one need the new APK once.
- Pushing the web page does not update the app, and an update does not change the web page.
- Do not use `eas build`: it signs with another key.

## Give it to friends

1. Try the list below on your own phone first.
2. Put the `.apk` somewhere with a lasting `https` address.
3. Put that address in `web/index.html`, as `<meta name="android-app" content="app.doodly.friends https://…">`, and in the database: `update draw_settings set app_link = 'https://…' where id;`. Android friends who open an invite are then offered the app.

## Try on a real phone

The owner installed the first build on 2026-12-25 and says it works. Tick what has been tried. The first two matter most: if they fail, the app itself has to keep the sign-in and unsent lines.

- [ ] Close the app fully and open it: it still knows you. The same after restarting the phone, and after installing a newer version over it
- [ ] Draw in flight mode, close the app, open it, go online: the lines arrive
- [ ] It opens in flight mode
- [ ] Drawing is as smooth as in Chrome
- [ ] An invite link in Chrome offers the app. "Open in the app" joins the drawing, also when the app was closed
- [ ] Pasting a code works, and the keyboard does not cover the field
- [ ] Copy link in the app makes a link that works for a friend
- [ ] Back closes a panel, then goes to the list, then leaves the app
- [ ] The top and bottom of the screen are not covered, in light and dark
- [ ] After a long time in another app, it comes back to a working canvas

## Try the widget

Needs the migration `20261226120000_draw_widget.sql` on the live project. Open Doodly once first, so that it gets the widget's key.

- [ ] Hold the home screen, choose Widgets, then Doodly. It asks for a drawing and then shows its picture
- [ ] A tap opens that drawing, also when the app was closed
- [ ] Draw something, wait 5 seconds or go straight to the home screen: the widget shows it
- [ ] A friend draws while your app is closed: the widget shows it within about 30 minutes, or later if the phone sleeps
- [ ] In flight mode it keeps the picture. The same after restarting the phone
- [ ] Resize it, and look at it in light and dark
- [ ] Hold the widget to choose another drawing
- [ ] Clear the drawing: it says that nothing is drawn yet
- [ ] Delete the drawing, or be removed from it: at the next check it asks for another one

## Try an update

- [ ] After the first `npm run ota`, open Doodly, wait a little, close it fully and open it: the change is there
- [ ] It still knows you, and the widget still works
- [ ] In flight mode it still opens

## When an old version must stop

Only for a change that older ones cannot live with.

1. Raise `RELEASE` in `web/src/release.ts` by one. Put the page online, run `npm run ota`, build the app, and keep the new `.apk` as above.
2. Only then: `update draw_settings set oldest_version = 2, app_link = 'https://…' where id;` with the new number.

Old pages reload themselves. Old apps say "Please update", send nothing more and keep unsent lines until the update.

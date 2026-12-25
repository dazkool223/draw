# The Android app

One screen that shows the page from `web/`, built in. It never downloads the page, so a change to the page reaches the app only with a new version of the app.

| File | Holds |
|---|---|
| `identity.json` | The app's name, its id and the page's address. **Never change the id or the address after the first friend has installed it**: the sign-in and unsent lines would be lost |
| `src/app.tsx` | The screen: the canvas, the Back button, and links |
| `src/messages.ts` | The fixed list of messages between the canvas and the app. The canvas's side is `web/src/bridge.ts` |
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

## When an old version must stop

Only for a change that older ones cannot live with.

1. Raise `RELEASE` in `web/src/release.ts` by one. Put the page online, build the app, and keep the new `.apk` as above.
2. Only then: `update draw_settings set oldest_version = 2, app_link = 'https://…' where id;` with the new number.

Old pages reload themselves. Old apps say "Please update", send nothing more and keep unsent lines until the update.

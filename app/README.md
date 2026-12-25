# The Android app

One screen that shows the page from `web/`, built in. It never downloads the page, so a change to the page reaches the app only with a new version of the app.

| File | Holds |
|---|---|
| `identity.json` | The app's name, its id and the page's address. **Never change the id or the address after the first friend has installed it**: the sign-in and unsent lines would be lost |
| `src/app.tsx` | The screen: the canvas, the Back button, and links |
| `src/messages.ts` | The fixed list of messages between the canvas and the app. The canvas's side is `web/src/bridge.ts` |
| `scripts/canvas.mjs` | Builds the page and puts it in the app |

## Check it on this computer

Needs `npm install` here and in `web/`. No Android tools are needed.

```powershell
npm run typecheck; npm test; npm run bundle
```

## First version (the owner)

1. Fill in `identity.json`. The id looks like `com.yourname.drawing`, with only small letters, digits and dots. The page is the live address, with `https://` and a `/` at the end.
2. Make a free account on expo.dev.
3. In `app/`, run each of these. The second asks to make a project and gives a line with its id to add to `app.config.ts`. The third asks to make a signing key: say yes, and let Expo keep it. Every later version needs the same key.

   ```powershell
   npx eas-cli@latest login
   ```

   ```powershell
   npx eas-cli@latest init
   ```

   ```powershell
   npx eas-cli@latest build --platform android --profile friends
   ```

4. Open the link it gives on an Android phone and try the list below.
5. Expo's download seems to stop working after about 30 days. Download the `.apk` and keep it somewhere with a lasting `https` address.
6. Put the id and that address in `web/index.html`, as `<meta name="android-app" content="com.yourname.drawing https://…">`, and in the database: `update draw_settings set app_link = 'https://…' where id;`. Android friends who open an invite are then offered the app.

## Try on a real phone

Nothing here has run on a phone yet. The first two matter most: if they fail, the app itself has to keep the sign-in and unsent lines.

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

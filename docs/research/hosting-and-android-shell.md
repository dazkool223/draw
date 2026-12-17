# Hosting and the Android shell

Checked 2026-12-17 from official docs, source and npm. Nothing was deployed or run on a device. For tickets 1, 15 and 16.

## Web page host

**Decision: Vercel, on the free Hobby plan.** It includes 100 GB of transfer and 1,000,000 requests a month ([Hobby plan](https://vercel.com/docs/plans/hobby)). I recall that Hobby is limited to non-commercial use, but did not find the wording on the pages checked. Read the terms before using this commercially. Choose the address once and keep it, because sign-in and unsent strokes belong to it.

The fallback is Expo Hosting:

**Expo Hosting can serve the plain page.** `eas deploy` takes `--export-dir`, which can point at any folder ([CLI reference](https://docs.expo.dev/eas/cli.md)). Its source treats a folder without Expo routes as a static site ([source](https://github.com/expo/eas-cli/blob/main/packages/eas-cli/src/commands/deploy/index.ts)). The default address is `<name>.expo.app`.

- It needs an Expo project ID, so the Expo account is needed before the page goes online, not only for ticket 16.
- The docs describe it for Expo Router sites. A plain Vite folder should work, but is not a documented example. `--dry-run` can check it without uploading.
- The address should be chosen once. Sign-in and unsent strokes belong to the address, so changing it loses them.

## Android app

| Package | Latest on npm |
|---|---|
| `expo` | 58.1.4 |
| `react-native-webview` | 14.0.1 |
| `react-native-android-widget` | 0.26.1, needs Expo 54 or later |

Install the WebView with `npx expo install`, which picks the version that fits the Expo release. That may not be 14.0.1.

**Loading the built-in page.** Use the WebView's `html` source with a `baseUrl`. Loading a bundled HTML file directly is listed as not working in the [WebView guide](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md#loading-local-html-files).

**Locking it down.** An `html` source requires `originWhitelist` to be `["*"]` ([reference](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md#source)). That setting alone would let the canvas navigate anywhere, so the app must also refuse navigation in `onShouldStartLoadWithRequest` and send outside links to the browser.

**Saved data.** DOM storage is on by default on Android. Whether it survives restarts and app updates with an `html` source and a fixed `baseUrl` is not documented. Test this first in ticket 16, because sign-in and offline strokes depend on it. If it fails, the native side has to store them.

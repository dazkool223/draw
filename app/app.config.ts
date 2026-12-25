import type { ExpoConfig } from 'expo/config';
import type { WithAndroidWidgetsParams } from 'react-native-android-widget';
import identity from './identity.json';

const { name, id, page } = identity;
const ready = name !== '' && /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(id) && /^https:\/\/[^/]+\/$/.test(page);
// All three stay the same for ever: the id is the app, and the sign-in belongs to the page's address.
if (!ready && process.env.EAS_BUILD) throw new Error('Fill in name, id and page in app/identity.json first. See app/README.md.');

/** The project on Expo from which the app gets its updates. */
const project = '323df139-63a2-44b0-832c-adff834b032e';

const config: ExpoConfig = {
  name: name || 'Drawing',
  owner: 'dazkool',
  slug: 'doodly',
  // Raise this for a change that needs a new APK: a new package, a new version of one, or anything
  // in this file. An update made with `npm run ota` reaches only apps with the same version.
  version: '1.1.0',
  runtimeVersion: { policy: 'appVersion' },
  // Looked for when the app opens and used the next time it starts, so opening never waits for it.
  updates: { url: `https://u.expo.dev/${project}`, requestHeaders: { 'expo-channel-name': 'friends' }, fallbackToCacheTimeout: 0 },
  platforms: ['android'],
  // Links to com.example.name://join/CODE open the app.
  scheme: id || 'com.example.drawing',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: '../web/public/icon-512.png',
  extra: { page: page || 'https://drawing.example.com/', eas: { projectId: project } },
  plugins: [
    'expo-system-ui',
    'expo-status-bar',
    ['expo-secure-store', { configureAndroidBackup: false }],
    [
      'react-native-android-widget',
      {
        widgets: [
          {
            name: 'DrawingWidget',
            label: name || 'Drawing',
            description: 'The latest picture of one of your drawings',
            minWidth: '110dp',
            minHeight: '110dp',
            targetCellWidth: 2,
            targetCellHeight: 2,
            previewImage: '../web/public/icon-512.png',
            resizeMode: 'horizontal|vertical',
            // Android asks which drawing when the widget is added, and again when it is held.
            widgetFeatures: 'reconfigurable',
            updatePeriodMillis: 30 * 60 * 1000,
          },
        ],
      } satisfies WithAndroidWidgetsParams,
    ],
  ],
  android: {
    package: id || 'com.example.drawing',
    // Android installs only the same or a higher number over an app: the hours since 2026 began.
    versionCode: Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 3_600_000),
    // Drawn smaller, because phones cut the edges off in their own shape.
    adaptiveIcon: { foregroundImage: './icon-front.png', backgroundColor: '#e6d3ae' },
    // A sign-in copied to a second phone would sign both out.
    allowBackup: false,
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.VIBRATE',
      // The widget key is kept without asking for a fingerprint.
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
    ],
  },
};
export default config;

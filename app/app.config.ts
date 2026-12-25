import type { ExpoConfig } from 'expo/config';
import identity from './identity.json';

const { name, id, page } = identity;
const ready = name !== '' && /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(id) && /^https:\/\/[^/]+\/$/.test(page);
// All three stay the same for ever: the id is the app, and the sign-in belongs to the page's address.
if (!ready && process.env.EAS_BUILD) throw new Error('Fill in name, id and page in app/identity.json first. See app/README.md.');

const config: ExpoConfig = {
  name: name || 'Drawing',
  slug: 'shared-drawing',
  version: '1.0.0',
  platforms: ['android'],
  // Links to com.example.name://join/CODE open the app.
  scheme: id || 'com.example.drawing',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: '../web/public/icon-512.png',
  extra: { page: page || 'https://drawing.example.com/' },
  plugins: ['expo-system-ui', 'expo-status-bar'],
  android: {
    package: id || 'com.example.drawing',
    // Drawn smaller, because phones cut the edges off in their own shape.
    adaptiveIcon: { foregroundImage: './icon-front.png', backgroundColor: '#e6d3ae' },
    // A sign-in copied to a second phone would sign both out.
    allowBackup: false,
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.VIBRATE',
    ],
  },
};
export default config;

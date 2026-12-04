import type { ConfigContext, ExpoConfig } from 'expo/config';

import pkg from './package.json';

// Store ids are permanent once an app ships anywhere. Chosen under milestone mobile-v0.1.0 (issue #431).
export const APPLICATION_ID = 'io.github.ahmadthabet.cashhabibi';

// Android versionCode and iOS CFBundleVersion share one monotonic integer derived from the semver.
const [major = 0, minor = 0, patch = 0] = pkg.version.split('.').map((n) => parseInt(n, 10));
export const VERSION_CODE = major * 1_000_000 + minor * 1_000 + patch;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Cash-habibi',
  slug: 'cash-habibi',
  scheme: 'cashhabibi',
  version: pkg.version,
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0b0f14',
  icon: './assets/icon.png',
  ios: {
    supportsTablet: false,
    bundleIdentifier: APPLICATION_ID,
    buildNumber: String(VERSION_CODE),
    infoPlist: {
      // #436: ATS stays on, relaxed only for local-network cleartext. Public HTTP stays
      // blocked at the OS level; the app-level policy (src/lib/server-policy.ts) gates the rest.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    },
  },
  android: {
    package: APPLICATION_ID,
    versionCode: VERSION_CODE,
    predictiveBackGestureEnabled: false,
    adaptiveIcon: {
      backgroundColor: '#0b0f14',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
  },
  plugins: [
    'expo-router',
    [
      'expo-build-properties',
      {
        android: {
          // #436: Android's network-security-config cannot express "private IP ranges only",
          // so cleartext is enabled here and the public-HTTP block lives in the app-level
          // policy (src/lib/server-policy.ts). Decision recorded on milestone mobile-v0.1.0.
          usesCleartextTraffic: true,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
});

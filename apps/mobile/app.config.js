const { expo } = require('./app.json');
const development = process.env.NODE_ENV === 'development';
// A test app installed beside the real one: its own application id and name, the same scheme.
const testApplicationId = process.env.ANDROID_APPLICATION_ID;
// Without a project UUID in app.json (expo.extra.eas.projectId), as in a fork, the APK asks for no
// updates and scripts/publish-update refuses to publish.
const { projectId } = expo.extra.eas;
// iOS has one text for the camera: expo-image-picker and expo-camera write the same key.
const cameraPermission = 'Permitir que Yoyos use la cámara para tomar fotos de tus productos y escanear sus códigos.';
const hasProject = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId);
// Added by libraries and never used. A permission outside release/android-permissions.json fails the release build.
const BLOCKED_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.USE_BIOMETRIC',
  'android.permission.USE_FINGERPRINT',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  // Launcher badges: the app never sets one.
  'android.permission.READ_APP_BADGE',
  'com.anddoes.launcher.permission.UPDATE_COUNT',
  'com.htc.launcher.permission.READ_SETTINGS',
  'com.htc.launcher.permission.UPDATE_SHORTCUT',
  'com.huawei.android.launcher.permission.CHANGE_BADGE',
  'com.huawei.android.launcher.permission.READ_SETTINGS',
  'com.huawei.android.launcher.permission.WRITE_SETTINGS',
  'com.majeur.launcher.permission.UPDATE_BADGE',
  'com.oppo.launcher.permission.READ_SETTINGS',
  'com.oppo.launcher.permission.WRITE_SETTINGS',
  'com.sec.android.provider.badge.permission.READ',
  'com.sec.android.provider.badge.permission.WRITE',
  'com.sonyericsson.home.permission.BROADCAST_BADGE',
  'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
  'me.everything.badger.permission.BADGE_COUNT_READ',
  'me.everything.badger.permission.BADGE_COUNT_WRITE',
];

module.exports = {
  ...expo,
  ...(testApplicationId ? { name: 'Yoyos prueba' } : {}),
  scheme: 'yoyos',
  // The runtime (app.json, fingerprint.config.js) includes the channel, so a test app and the real one never share updates.
  updates: {
    ...(hasProject ? { url: `https://u.expo.dev/${projectId}` } : {}),
    requestHeaders: { 'expo-channel-name': testApplicationId ? 'test' : 'production' },
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  // EAS injects GOOGLE_SERVICES_JSON as a file secret (FCM v1); google-services.json stays out of Git.
  android: {
    ...expo.android,
    package: testApplicationId || 'com.yoyos.mobile',
    minSdkVersion: 24,
    // Both checked by release/check-release.js on every release build.
    allowBackup: false,
    blockedPermissions: BLOCKED_PERMISSIONS,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  extra: { ...expo.extra, eas: hasProject ? { projectId } : {} },
  ios: {
    ...expo.ios,
    deploymentTarget: '16.4',
    infoPlist: {
      NSLocalNetworkUsageDescription: 'Yoyos usa tu red local para encontrar tu impresora de etiquetas e imprimir.',
      ...(development ? {
        NSAppTransportSecurity: {
          NSExceptionDomains: {
            localhost: { NSExceptionAllowsInsecureHTTPLoads: true },
          },
        },
      } : {}),
    },
  },
  plugins: [
    ...expo.plugins,
    'expo-asset',
    ['expo-notifications', { defaultChannel: 'chat-notices' }],
    ['expo-sqlite', { useSQLCipher: true }],
    ['expo-image-picker', {
      photosPermission: 'Permitir que Yoyos use tus fotos en productos.',
      cameraPermission,
      microphonePermission: false,
    }],
    ['expo-camera', { cameraPermission, microphonePermission: false, recordAudioAndroid: false }],
    ['expo-build-properties', { android: { usesCleartextTraffic: development || Boolean(testApplicationId), buildArchs: ['arm64-v8a', 'x86_64'] } }],
    './plugins/with-release-check',
  ],
};

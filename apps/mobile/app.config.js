const { expo } = require('./app.json');
const development = process.env.NODE_ENV === 'development';
// A test app installed beside the real one: its own application id and name, the same scheme.
const testApplicationId = process.env.ANDROID_APPLICATION_ID;

module.exports = {
  ...expo,
  ...(testApplicationId ? { name: 'Yoyos prueba' } : {}),
  scheme: 'yoyos',
  // EAS injects GOOGLE_SERVICES_JSON as a file secret (FCM v1); google-services.json stays out of Git.
  android: {
    ...expo.android,
    package: testApplicationId || 'com.yoyos.mobile',
    minSdkVersion: 24,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  extra: { ...expo.extra, eas: { ...expo.extra?.eas, ...(process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : {}) } },
  ios: {
    ...expo.ios,
    deploymentTarget: '16.4',
    infoPlist: development ? {
      NSAppTransportSecurity: {
        NSExceptionDomains: {
          localhost: { NSExceptionAllowsInsecureHTTPLoads: true },
        },
      },
    } : undefined,
  },
  plugins: [
    ...expo.plugins,
    'expo-asset',
    ['expo-notifications', { defaultChannel: 'chat-notices' }],
    ['expo-sqlite', { useSQLCipher: true }],
    ['expo-image-picker', {
      photosPermission: 'Permitir que Yoyos use tus fotos en productos.',
      cameraPermission: 'Permitir que Yoyos tome fotos para tus productos.',
    }],
    ['expo-build-properties', { android: { usesCleartextTraffic: development, buildArchs: ['arm64-v8a', 'x86_64'] } }],
  ],
};

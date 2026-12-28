const { expo } = require('./app.json');
const development = process.env.NODE_ENV === 'development';
// A test app installed beside the real one: its own application id and name, the same scheme.
const testApplicationId = process.env.ANDROID_APPLICATION_ID;
// Without a project UUID in app.json (expo.extra.eas.projectId), as in a fork, the APK asks for no
// updates and scripts/publish-update refuses to publish.
const { projectId } = expo.extra.eas;
const hasProject = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId);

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
      cameraPermission: 'Permitir que Yoyos tome fotos para tus productos.',
    }],
    ['expo-build-properties', { android: { usesCleartextTraffic: development || Boolean(testApplicationId), buildArchs: ['arm64-v8a', 'x86_64'] } }],
  ],
};

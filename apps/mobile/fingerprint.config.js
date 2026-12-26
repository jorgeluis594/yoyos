/**
 * What makes two builds of the app incompatible: an update reaches only an APK with the same hash
 * of its native part. See docs/app-updates.md.
 *
 * @type {import('@expo/fingerprint').Config}
 */
module.exports = {
  // The WhatsApp library is built from these; the AAR they produce is not in Git.
  extraSources: [
    { type: 'dir', filePath: 'modules/whatsapp/go', reasons: ['whatsappGo'] },
    { type: 'dir', filePath: 'modules/whatsapp/patches', reasons: ['whatsappGo'] },
    { type: 'file', filePath: 'modules/whatsapp/scripts/build-go.sh', reasons: ['whatsappGo'] },
  ],
  ignorePaths: [
    'modules/whatsapp/android/libs/**/*',
    'modules/*/android/src/{test,androidTest}/**/*',
    'modules/whatsapp/go/**/*_test.go',
    'google-services*.json',
    '**/google-services*.json',
  ],
  // These differ between machines without changing what the JavaScript can call.
  sourceSkips: [
    'ExpoConfigVersions',
    'ExpoConfigNames',
    'ExpoConfigAndroidPackage',
    'ExpoConfigEASProject',
    'PackageJsonScriptsAll',
    'GitIgnore',
  ],
};

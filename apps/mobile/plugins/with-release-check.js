// android/ is generated and not in Git, so the check is hooked in on every prebuild.
const { withAppBuildGradle } = require('expo/config-plugins');

const APPLY = 'apply from: new File(rootDir, "../release/release-check.gradle")';

const addReleaseCheck = (contents) => (contents.includes(APPLY) ? contents : `${contents.trimEnd()}\n\n${APPLY}\n`);

module.exports = (config) => withAppBuildGradle(config, (mod) => {
  mod.modResults.contents = addReleaseCheck(mod.modResults.contents);
  return mod;
});
module.exports.addReleaseCheck = addReleaseCheck;

const { withAppBuildGradle } = require("expo/config-plugins");

// Make the Node commands in Expo's generated app/build.gradle tracked inputs
// to Gradle's configuration cache. Keep Expo's arguments and working directory.
module.exports = config => withAppBuildGradle(config, mod => {
  const gradle = mod.modResults;
  gradle.contents = gradle.contents.replace(
    /(\["node", [^\r\n]+?\])\.execute\(null, rootDir\)\.text\.trim\(\)/g,
    "providers.exec { workingDir(rootDir); commandLine($1) }.standardOutput.asText.get().trim()",
  );
  return mod;
});

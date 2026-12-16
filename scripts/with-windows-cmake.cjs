const { withGradleProperties } = require("expo/config-plugins");

module.exports = config => {
  if (process.platform !== "win32") return config;

  return withGradleProperties(config, mod => {
    // The Ninja bundled with Android CMake 3.22 cannot create long Windows paths.
    const key = "expo.android.cmakeObjectPathMax";
    mod.modResults = mod.modResults.filter(item => item.type !== "property" || item.key !== key);
    mod.modResults.push({ type: "property", key, value: "240" });
    return mod;
  });
};

export default ({ config }) => {
  if (process.env.SADDLEBAG_RELEASE !== "1") {
    return { ...config, name: "Saddlebag Dev", icon: "./assets/icon-dev.png" };
  }
  const [major, minor, patch] = config.version.split(".").map(Number);
  return {
    ...config,
    android: {
      ...config.android,
      package: "com.nasooholabi.saddlebag.stable",
      versionCode: major * 1000000 + minor * 1000 + patch,
    },
  };
};

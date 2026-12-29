export default ({ config }) => {
  if (process.env.SADDLEBAG_DEV === "1" && process.env.SADDLEBAG_RELEASE !== "1") {
    return {
      ...config, scheme: "app.saddlebag.dev", name: "Saddlebag Dev", icon: "./assets/icon-dev.png",
      android: { ...config.android, package: "com.nasooholabi.saddlebag" },
    };
  }
  const [major, minor, patch] = config.version.split(".").map(Number);
  return {
    ...config,
    scheme: "app.saddlebag",
    android: {
      ...config.android,
      versionCode: major * 1000000 + minor * 1000 + patch,
    },
  };
};

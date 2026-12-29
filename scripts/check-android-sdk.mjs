import { statSync } from "node:fs";
import { join } from "node:path";

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) {
  console.error("Set ANDROID_HOME to the Android SDK directory described in README.md.");
  process.exit(1);
}

// Probe installed files without invoking Gradle or downloading SDK packages.
const exe = process.platform === "win32" ? ".exe" : "";
const required = {
  "platform-tools": `adb${exe}`,
  "platforms;android-37.0": "android.jar",
  "build-tools;36.0.0": `aapt2${exe}`,
  "build-tools;37.0.0": `aapt2${exe}`,
  "ndk;27.1.12297006": "build/cmake/android.toolchain.cmake",
  "cmake;3.22.1": `bin/cmake${exe}`,
};

console.log(`Checking Android SDK at ${sdk}`);
for (const [id, file] of Object.entries(required)) {
  const path = join(sdk, ...id.split(";"), file);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    console.error(`Missing ${id} (${path})`);
    process.exitCode = 1;
  }
}

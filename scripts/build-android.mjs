import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prebuildAndroid } from "./android-prebuild.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// Expo's embedded release bundle otherwise resets Metro on every edit.
const env = { ...process.env, CI: "1", NODE_ENV: "production", EXPO_OFFLINE: "1" };
env.EXPO_METRO_CACHE_OUTPUT_DIR ??= fileURLToPath(new URL("../.expo/metro-cache/", import.meta.url));
const windows = process.platform === "win32";
const gradle = windows ? "cmd.exe" : "./gradlew";
const args = windows ? ["/d", "/c", ".\\gradlew.bat"] : [];
args.push(":app:assembleRelease", "--console=plain");
if (windows) args.push("--init-script", "../scripts/android/short-cmake.gradle");
// Tag jobs run once on fresh runners with no persistent Gradle outputs.
if (!process.env.CI) args.push("--build-cache", "--configuration-cache");
if (process.argv.includes("--low-memory")) {
  args.push("--max-workers=1");
  env.SADDLEBAG_LOW_MEMORY = "1";
}
if (process.argv.includes("--arm64")) args.push("-PreactNativeArchitectures=arm64-v8a");

function run(command, argv, cwd) {
  const result = spawnSync(command, argv, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

prebuildAndroid(root, {
  dev: env.SADDLEBAG_DEV === "1" && env.SADDLEBAG_RELEASE !== "1",
  clean: process.argv.includes("--clean"),
}, () => run(process.execPath, ["node_modules/expo/bin/cli", "prebuild", "--platform", "android", "--no-install"], root));
run(gradle, args, fileURLToPath(new URL("../android/", import.meta.url)));

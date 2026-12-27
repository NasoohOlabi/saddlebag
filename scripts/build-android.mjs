import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const windows = process.platform === "win32";
const gradle = windows ? "cmd.exe" : "./gradlew";
const args = windows ? ["/d", "/c", ".\\gradlew.bat"] : [];
args.push(":app:assembleRelease", "--console=plain");
if (process.argv.includes("--low-memory")) {
  args.push("--max-workers=1");
  process.env.SADDLEBAG_LOW_MEMORY = "1";
}
if (process.argv.includes("--arm64")) args.push("-PreactNativeArchitectures=arm64-v8a");

if (!process.env.CI) args.push("--build-cache");

const result = spawnSync(gradle, args, {
  cwd: fileURLToPath(new URL("../android/", import.meta.url)),
  stdio: "inherit",
});

if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;

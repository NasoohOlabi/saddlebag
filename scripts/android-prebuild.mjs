import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

// Expo clears android/ by default. Keep Gradle's incremental outputs for JS
// edits, but regenerate when the native config, plugins or generated files change.
export function prebuildAndroid(root, { dev, clean }, run) {
  const file = path => join(root, path);
  const stamp = file("android/.saddlebag-prebuild");
  function digest(paths) {
    const hash = createHash("sha256").update(dev ? "dev" : "stable");
    for (const path of paths.sort()) {
      const data = readFileSync(file(path));
      hash.update(JSON.stringify([path, data.length])).update(data);
    }
    return hash.digest("hex");
  }
  function files(dir) {
    return readdirSync(file(dir), { recursive: true, withFileTypes: true })
      .filter(item => item.isFile()).map(item => relative(root, join(item.parentPath, item.name)));
  }
  function snapshot() {
    return digest([
      "app.config.js", "app.json", "package.json", "package-lock.json", "metro.config.cjs",
      ...files("assets"), ...files("scripts/android"),
      ...readdirSync(file("scripts")).filter(name => /^with-.*\.cjs$/.test(name)).map(name => "scripts/" + name),
      "android/gradlew", "android/gradlew.bat", "android/settings.gradle", "android/gradle.properties",
      "android/build.gradle", "android/app/build.gradle", "android/app/proguard-rules.pro", "android/app/debug.keystore",
      ...files("android/gradle"), ...files("android/app/src"),
    ]);
  }
  if (!clean && existsSync(stamp)) {
    try {
      if (readFileSync(stamp, "utf8") === snapshot()) return;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  run();
  writeFileSync(stamp, snapshot());
}

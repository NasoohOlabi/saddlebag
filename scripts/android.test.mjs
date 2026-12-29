import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { prebuildAndroid } from "./android-prebuild.mjs";
import { assistantUrl, responsesUrl } from "../src/kestrel.ts";

test("both model routes are covered by Android's one-shot upload interceptor", () => {
  const native = readFileSync(new URL("./android/AssistantNetwork.kt", import.meta.url), "utf8");
  for (const url of [assistantUrl, responsesUrl])
    assert.ok(native.includes(JSON.stringify(new URL(url).pathname)), "missing replay protection for " + url);
  assert.match(native, /override fun isOneShot\(\) = true/);
});

test("JS edits reuse Android while native changes and missing outputs regenerate it", t => {
  const root = mkdtempSync(join(tmpdir(), "saddlebag-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, value) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  }
  const sources = [
    "app.config.js", "app.json", "package.json", "package-lock.json", "metro.config.cjs",
    "assets/icon.png", "scripts/android/Capture.kt", "scripts/android/AssistantNetwork.kt", "scripts/with-android.cjs",
  ];
  for (const path of sources) write(path, "initial");
  let runs = 0;
  const build = (options = {}) => prebuildAndroid(root, { dev: false, ...options }, () => {
    runs++;
    for (const path of ["gradlew", "gradlew.bat", "settings.gradle", "gradle.properties", "build.gradle",
      "app/build.gradle", "app/proguard-rules.pro", "app/debug.keystore",
      "gradle/wrapper/gradle-wrapper.properties", "app/src/main/AndroidManifest.xml",
      "app/src/main/java/Capture.kt"]) write("android/" + path, "generated");
  });
  build();
  write("src/assistant.tsx", "edit");
  write("android/app/build/generated/assets/index.android.bundle", "bundled");
  build();
  assert.equal(runs, 1);
  for (const path of sources) {
    const before = runs;
    write(path, "changed");
    build();
    build();
    assert.equal(runs, before + 1, path);
  }
  const before = runs;
  write("android/app/src/main/AndroidManifest.xml", "stale");
  build();
  rmSync(join(root, "android/app/src/main/java/Capture.kt"));
  build();
  build({ clean: true });
  assert.equal(runs, before + 3);
  assert.throws(() => {
    write("app.json", "new version");
    prebuildAndroid(root, { dev: false }, () => { throw Error("failed"); });
  });
  build();
  assert.equal(runs, before + 4);
});

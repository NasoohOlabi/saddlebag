import assert from "node:assert/strict";
import { accessSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getConfig } from "expo/config";

const root = new URL("../", import.meta.url);
const variants = {};
for (const [variant, env] of [
  ["default", { SADDLEBAG_DEV: undefined, SADDLEBAG_RELEASE: undefined }],
  ["dev", { SADDLEBAG_DEV: "1", SADDLEBAG_RELEASE: undefined }],
  ["stable", { SADDLEBAG_DEV: "1", SADDLEBAG_RELEASE: "1" }],
]) {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const { exp } = getConfig(fileURLToPath(root), { isPublicConfig: true });
  const { name, icon, scheme, version, android } = exp;
  const expectedPackage = variant === "dev" ? "com.nasooholabi.saddlebag" : "com.nasooholabi.saddlebag.stable";
  const expectedScheme = variant === "dev" ? "app.saddlebag.dev" : "app.saddlebag";
  assert.equal(android.package, expectedPackage, `Unexpected ${variant} package`);
  assert.equal(scheme, expectedScheme, `Unexpected ${variant} scheme`);
  accessSync(new URL(icon, root));
  variants[variant] = { name, package: android.package, icon, scheme, version, versionCode: android.versionCode };
}
assert.deepEqual(variants.default, variants.stable, "Default build should match stable");
assert.notEqual(variants.dev.name, variants.stable.name, "Dev and stable need distinct launcher names");
assert.notEqual(variants.dev.icon, variants.stable.icon, "Dev and stable need distinct icons");
console.log(JSON.stringify(variants, null, 2));

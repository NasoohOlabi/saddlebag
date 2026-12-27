import assert from "node:assert/strict";
import { accessSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getConfig } from "expo/config";

const root = new URL("../", import.meta.url);
const variants = {};
for (const [variant, release] of [["dev", "0"], ["stable", "1"]]) {
  process.env.SADDLEBAG_RELEASE = release;
  const { exp } = getConfig(fileURLToPath(root), { isPublicConfig: true });
  const { name, icon, scheme, version, android } = exp;
  const expected = variant === "dev" ? "com.nasooholabi.saddlebag" : "com.nasooholabi.saddlebag.stable";
  assert.equal(android.package, expected, `Unexpected ${variant} package`);
  accessSync(new URL(icon, root));
  variants[variant] = { name, package: android.package, icon, scheme, version, versionCode: android.versionCode };
}
assert.notEqual(variants.dev.name, variants.stable.name, "Dev and stable need distinct launcher names");
assert.notEqual(variants.dev.icon, variants.stable.icon, "Dev and stable need distinct icons");
console.log(JSON.stringify(variants, null, 2));

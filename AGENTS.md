# Saddlebag

Use **stable** (`com.nasooholabi.saddlebag.stable`) for everyday development, testing and delivery. For app changes, run `npm test` and `npm run typecheck`, then build and install stable on the user's connected phone in the same task unless the user asks otherwise. Verify launch. A local update does not require publishing, tagging or pushing.

On Windows, run `adb devices -l` and identify the intended phone. Two Wi-Fi transports may identify the same phone. Compare `adb -s SERIAL shell getprop ro.serialno` if needed. Run `npm run android -- -Serial SERIAL` to build ARM64, sign with the local stable certificate, verify, update in place and launch. Keep credentials outside the repository. Never uninstall or clear stable to resolve a signing problem. Report any deployment blocker.

Dev (`com.nasooholabi.saddlebag`) is retired. Preserve its UI, assets, data and workflows. Only build, enable, install or use it when the user explicitly requests Dev. See README for the opt-in flag. Do not fall back to Dev if stable is unavailable.

## Local Android builds

- On a new machine or after an SDK error, run `node scripts/check-android-sdk.mjs` before Expo prebuild or Gradle. It checks files for the SDK packages listed in the README. Check that the printed SDK path matches Gradle's if you use `android/local.properties`. This does not check licenses or install anything.
- When a download or build returns a running command handle, wait on that handle with a bounded timeout. Collect the exit code as soon as it finishes. Avoid fixed sleeps followed by a fresh shell just to tail the log.
- Inspect logs when progress stalls or a command fails. For repeated reads, reuse a Node REPL with `node:fs` if available, or group related files in one PowerShell call such as `Get-Content -Encoding UTF8 -Path app.json, app.config.js`.

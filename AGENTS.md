# Local Android builds

- On a new machine or after an SDK error, run `node scripts/check-android-sdk.mjs` before Expo prebuild or Gradle. It checks files for the SDK packages listed in the README. Check that the printed SDK path matches Gradle's if you use `android/local.properties`. This does not check licenses or install anything.
- When a download or build returns a running command handle, wait on that handle with a bounded timeout. Collect the exit code as soon as it finishes. Avoid fixed sleeps followed by a fresh shell just to tail the log.
- Inspect logs when progress stalls or a command fails. For repeated reads, reuse a Node REPL with `node:fs` if available, or group related files in one PowerShell call such as `Get-Content -Encoding UTF8 -Path app.json, app.config.js`.

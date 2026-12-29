# Saddlebag

Use **stable** (`com.nasooholabi.saddlebag.stable`) for everyday development, testing and delivery. For app changes, run `npm test` and `npm run typecheck`, then build and install stable on the user's connected phone in the same task unless the user asks otherwise. Verify launch. A local update does not require publishing, tagging or pushing.

On Windows, run `adb devices -l` and identify the intended phone. Two Wi-Fi transports may identify the same phone. Compare `adb -s SERIAL shell getprop ro.serialno` if needed. Run `npm run android -- -Serial SERIAL` to build ARM64, sign with the local stable certificate, verify, update in place and launch. Keep credentials outside the repository. Never uninstall or clear stable to resolve a signing problem. Report any deployment blocker.

Dev (`com.nasooholabi.saddlebag`) is retired. Preserve its UI, assets, data and workflows. Only build, enable, install or use it when the user explicitly requests Dev. See README for the opt-in flag. Do not fall back to Dev if stable is unavailable.

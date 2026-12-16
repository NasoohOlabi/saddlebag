# Saddlebag

Saddlebag is a personal Android ledger built with Expo and React Native. SQLite keeps transactions, cash counts, gold lots, quotes, and imported sheets on the phone. The app opens offline and has no account or backend. The previous website and server are available in Git history at `4d5737a`.

## Back up or move a ledger

On the previous website, export the ledger in Settings. Copy `saddlebag-export.json` to your phone, open **More → Import JSON**, and select it. You can also import the original `{ entries, archives }` spreadsheet JSON. The app merges by entry ID and sheet name within each workbook. Existing records take priority, so importing the same backup twice keeps your edits and skips duplicates.

Use **More → Export JSON** to share a new backup. A backup includes the ledger and archived sheets. Keep the file private and save a copy before uninstalling. Android cloud backup is disabled. Login credentials, agent chat, and Telegram and MCP connections belong to the previous server. Exchange rates and gold quotes can be entered in Accounts and Gold.

## Build on Windows

Use Node.js 24, a JDK, and the Android SDK with platform tools, Android 37.0, and Build Tools 37.0.0. Configure `ANDROID_HOME` and add `$env:ANDROID_HOME\platform-tools` to your Path. Gradle also uses the NDK and CMake required by Expo and React Native.

```powershell
npm ci
npm test
npm run typecheck
npm run build:android -- --arm64
```

The APK is at `android/app/build/outputs/apk/release/app-release.apk`. The JavaScript bundle is embedded, and Expo's debug signing configuration supports sideloading. Omit `--arm64` to build for the other default Android architectures too.

## Install over Wi-Fi

Connect the phone and PC to the same Wi-Fi. On Android 11 or later, open **Developer options → Wireless debugging → Pair device with pairing code**. Use the IP and port in that dialog for pairing. If automatic discovery does not connect afterward, use the IP and port on the main Wireless debugging screen for `adb connect`.

```powershell
adb pair PHONE_IP:PAIRING_PORT
adb devices -l
adb connect PHONE_IP:DEBUG_PORT
adb -s PHONE_IP:DEBUG_PORT install -r android/app/build/outputs/apk/release/app-release.apk
```

If the phone connects automatically, skip `adb connect` and substitute the device serial from `adb devices -l` in the install command. See the [Android wireless debugging guide](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi).

# Saddlebag

Saddlebag is a personal Android ledger built with Expo and React Native. SQLite keeps transactions, cash counts, gold lots, quotes, and imported sheets on the phone. The app opens offline and has no account or backend. The website has been retired.

## Android shortcuts and privacy

- **Share to Scratch** from Gallery or another app. Share one image or plain text to Saddlebag. Scratch saves a private copy without calling AI. Finish an open editor or chat first if a share is waiting.
- **Long-press Saddlebag** for Scratch, Expense or Assistant. Shortcuts open the screen without posting anything.
- **Quick Settings** — edit the Android panel and add the Scratch tile.
- **S Pen** — long-press the single Saddlebag app icon and choose Scratch, or tap Scratch inside the app. The separate Scratch launcher for Air Command has been removed.
- **Widget** — long-press the home screen and find Saddlebag in Widgets. The three actions show no balances.
- **Recents** — Android 13 and later hide the app preview automatically.
- **App lock** — enable in More → Settings to automatically prompt for strong biometrics or your device credential when opening or returning to Saddlebag. If you cancel, tap **Unlock** to retry. This is a screen lock. It does not encrypt the ledger. Keep a device credential enrolled.
- **Daily reminder** — enable in More → Settings and allow notifications. Android schedules a local reminder around 8 PM with no balances or transaction details. Delivery can vary with power management.

## Scratch

Tap **Scratch** beside chat on any main tab. Write on the pad with a pen or finger, type a note, or attach one receipt image. **Save** opens a blank pad. Back also saves changes. Scroll down to reopen saved notes. Images are stored as private JPEG copies up to 2400 pixels on the longest side. Scratch notes and images stay on this phone and are excluded from ledger exports. Uninstalling removes them.

Under **More → Settings → Scratch OCR model**, tap **GPT-6 Luna** (default) or **GPT-6.1 Terra**. The choice saves immediately on this phone and applies to handwriting and receipts. Scratch never switches automatically. Chat and text-only drafts are unchanged.

**Parse with AI** asks before sending the selected note, its capture date and time, handwriting and image through Kestrel to OpenAI. API charges apply. Edit the transcription directly and tap **Save changes** or Back. Editing clears the proposed transaction. **Draft from transcription** sends only the corrected text and capture timestamp through Kestrel to OpenAI. **Parse with AI** replaces the transcription from the original inputs. Changes to a posted note leave the ledger untouched. Missing dates default to the capture date. Fill in missing details and check the amount, currency and date before saving. A note can post one transaction. Deleting a note leaves posted entries intact.

## Recurring payments

Open **Transactions > Recurring payments** to add, edit or delete a schedule. Enter a positive cost. Leave unknown dates blank. The monthly budget groups costs by currency, counts a 30-day renewal once per month and divides annual costs by 12. Chat can look up these schedules, including last paid and next due, and draft new ones for review.

Schedules never charge an account or affect balances by themselves. Choose **Record expense**, check the account and date, and save to post one expense and advance one cycle from the scheduled date (or payment date if unknown). Short months use their final day when needed. For an expense already recorded elsewhere, edit the schedule dates directly. Editing or deleting a posted transaction leaves the schedule unchanged. JSON exports include schedules.

## Add a transaction

Select an account from previous transactions and cash counts, or choose **+ New account**. New exact transactions default to the phone’s local date and time when saved. **More details** lets you change the date, enter a 24-hour time, set certainty or add notes. Older dates and approximate or posting dates do not receive an automatic time.

## Optional OpenAI assistant

Tap the floating chat button above the navigation bar on any main tab. Back returns to the same tab and scroll position. Open the gear in chat or **More → Settings** and choose **Sign in to Kestrel**. Complete sign-in in your browser and return to Saddlebag. Chat uses GPT-5.4 mini through Kestrel. API charges apply. The ledger works offline without signing in.

The phone runs the tool loop. It can look up balances, monthly cash flow, transactions, gold, pending income and the latest saved exchange rate. It can draft one new entry at a time. Review it in the editor and tap **Save entry** to write it. Saving or explicitly discarding a draft adds a confirmation to recent chat so the assistant can acknowledge the outcome. The confirmation contains no entry details. Leaving the assistant discards unsaved drafts.

The last 40 chat messages are kept in local SQLite. **Clear chat** removes that history. Each request sends up to 12 recent messages and any requested tool results through Kestrel to OpenAI with `store: false`. Transaction searches return up to 30 matches. Notes and archived sheets are excluded from lookups. Chat and sign-in details are excluded from JSON exports.

Kestrel keeps the OpenAI key on the server. Saddlebag stores a revocable session in Android Keystore-backed SecureStore across launches. Sign out while online to revoke this installation and erase its token. If Kestrel rejects a session, sign in again. Older servers issue temporary tokens that stay in memory only. On launch, Saddlebag deletes the old local OpenAI key from SecureStore. This does not revoke the key at OpenAI.

Android uses browser OAuth with PKCE. The stable client `saddlebag` returns to `app.saddlebag:/oauth2redirect`. The Dev client `saddlebag-dev` returns to `app.saddlebag.dev:/oauth2redirect`. Register both in the CLIENTS variable on Kestrel. Rebuild Android after changing callback schemes.

## Back up or move a ledger

Copy an existing Saddlebag JSON backup to your phone, open **More → Import JSON**, and select it. You can also import the original `{ entries, archives }` spreadsheet JSON. The app merges by entry ID and sheet name within each workbook. Existing records take priority, so importing the same backup twice keeps your edits and skips duplicates.

Use **More → Export JSON** to share a new backup. A backup includes the ledger and archived sheets. Keep the file private and save a copy before uninstalling. Android cloud backup is disabled. Exchange rates and gold quotes can be entered in Accounts and Gold.

## Build on Windows

Local builds use **Saddlebag Dev**, a purple bag with a turquoise code symbol, and a violet interface. GitHub releases use **Saddlebag**, the original orange bag and green interface. The package IDs and data stores remain separate.

Use Node.js 24 and a JDK 17 toolchain. If Windows has several JDKs, set `JAVA_HOME` to JDK 17 in your build shell. Install Android SDK Platform-Tools, Android 37.0, Build Tools 36.0.0 and 37.0.0, NDK 27.1.12297006, and CMake 3.22.1. Configure `ANDROID_HOME` and add `$env:ANDROID_HOME\platform-tools` to your Path.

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

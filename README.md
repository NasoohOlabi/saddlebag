# Saddlebag

Saddlebag is a personal Android ledger built with Expo and React Native. SQLite keeps transactions, cash counts, gold lots, quotes, and imported sheets on the phone. The app opens offline and has no account or backend. The website has been retired.

## Android shortcuts and privacy

- **Share to Scratch** from Gallery or another app. Share one image or plain text to Saddlebag. Scratch saves a private copy without calling AI. Finish an open editor or chat first if a share is waiting.
- **Long-press Saddlebag** for Scratch, Expense or Assistant. Shortcuts open the screen without posting anything.
- **Quick Settings** — edit the Android panel and add the Scratch tile.
- **S Pen** — long-press the single Saddlebag app icon and choose Scratch, or tap Scratch inside the app. The separate Scratch launcher for Air Command has been removed.
- **Widget** — long-press the home screen and find Saddlebag in Widgets. The three actions show no balances.
- **Recents** — Android 13 and later hide the app preview automatically.
- **App lock** — enable in Settings to automatically prompt for strong biometrics or your device credential on launch or after 1 minute in the background. If you cancel, tap **Unlock** to retry. This is a screen lock. It does not encrypt the ledger. Keep a device credential enrolled.
- **Daily reminder** — enable in Settings and allow notifications. Android schedules a local reminder around 8 PM with no balances or transaction details. Delivery can vary with power management.

## Scratch

Tap **Scratch** beside chat on any ledger tab. Write on the pad with a pen or finger, type a note, or attach one receipt image. **Save** opens a blank pad. Back also saves changes. Scroll down to reopen saved notes. Images are stored as private JPEG copies up to 2400 pixels on the longest side. Scratch notes and images stay on this phone and are excluded from ledger exports. Uninstalling removes them.

Under **Settings → Inference → Scratch OCR model**, tap **GPT-6 Luna** (default) or **GPT-6.1 Terra**. The choice saves immediately on this phone and applies to handwriting and receipts. Scratch never switches automatically. Chat and text-only drafts are unchanged.

**Parse with AI** asks before sending the selected note, its capture date and time, handwriting and image through Kestrel to OpenAI. API charges apply. Edit the transcription directly and tap **Save changes** or Back. Editing clears the proposed transaction. **Draft from transcription** sends only the corrected text and capture timestamp through Kestrel to OpenAI. **Parse with AI** replaces the transcription from the original inputs. Changes to a posted note leave the ledger untouched. Missing dates default to the capture date. Fill in missing details and check the amount, currency and date before saving. A note can post one transaction. Deleting a note leaves posted entries intact.

## Reconcile spending in Assistant

Tap **Reconcile** or say “I currently have $300 in Cash USD.” A current cash-count draft also starts a review. The phone keeps the last transaction date from the start of the review. Describe payments you remember, including rough dates and accounts. Discuss uncertain ideas before drafting them.

For each count, the phone compares posted transactions through that day plus pending transactions against cash on hand. “Short” means less cash than expected. “Extra” means more. Edit or discard a draft to recalculate. **Save all** posts the reviewed entries. **End review** leaves drafts intact. Counts alone never change book balances.

## Recurring payments

Open **Transactions > Recurring payments** to add, edit or delete a schedule. Enter a positive cost. Leave unknown dates blank. The monthly budget groups costs by currency, counts a 30-day renewal once per month and divides annual costs by 12. Chat can look up these schedules, including last paid and next due, and draft new ones for review.

Schedules never charge an account or affect balances by themselves. Choose **Record expense**, check the account and date, and save to post one expense and advance one cycle from the scheduled date (or payment date if unknown). Short months use their final day when needed. For an expense already recorded elsewhere, edit the schedule dates directly. Editing or deleting a posted transaction leaves the schedule unchanged. JSON exports include schedules.

## Add a transaction

Select an account from previous transactions and cash counts, or choose **+ New account**. New exact transactions default to the phone’s local date and time when saved. **More details** lets you change the date, enter a 24-hour time, set certainty or add notes. Older dates and approximate or posting dates do not receive an automatic time.

## Optional OpenAI assistant

Tap the floating chat button above the navigation bar on any ledger tab. Back returns to the same tab and scroll position. Open the gear in chat or **Settings** and choose **Kestrel → Sign in to Kestrel**. Complete sign-in in your browser and return to Saddlebag. Choose GPT-5.4 mini (default), GPT-6 Luna or GPT-6.1 Terra and low, medium (default) or high reasoning. Unmarked transaction amounts default to new Syrian pounds. Specify dollars or old Syrian pounds explicitly. API charges apply. The ledger works offline without signing in.

Tap the model name beside the microphone in Assistant. Choose a model, select **Standard** or **Fast**, then tap **Done**. A lightning bolt marks Fast mode, which costs more. Speed is saved separately for each model and also appears in **Settings → Inference**. Each model starts on Standard.

New chat messages and their lookup rounds use the selected speed. Retrying an interrupted message keeps its original model, reasoning effort and speed, even after restart. Local answers, photo transcription and Scratch are unaffected.

The phone runs the tool loop. It can look up balances, monthly cash flow, transactions, gold, pending income and the latest saved exchange rate. Type an amount and purchase like `435 meat` to prepare a cash expense locally. Keep sending purchases, edit or discard individual drafts, then tap **Save all** to commit the group together. Pending drafts survive leaving chat. Ask the assistant to fix missed purchases to reconcile recent shorthand against saved and pending transactions. Older messages lack dates, so check the suggested dates before approval.

The three starter questions work without a connection or sign-in. Ask about this or last month's spending, account balances or the value of gold at your last saved quotes. A phone icon identifies calculations from saved entries. Examples include `كم صرفت هذا الشهر؟`, `أرصدة حساباتي` and `كم قيمة ذهبي؟`. Arabic purchases like `١٢٠ ليرة خبز` and `٢٥٫٦٥ دولار أكل` also produce local drafts for review. Add qualifiers such as a particular shop or date to ask the online assistant for more detail.

Use the camera button to take a photo or pick one from the gallery. Tap the microphone, select English or Arabic, and speak. Pause to finish or tap stop. Android's speech service may process audio online. Recognition and automatic stopping depend on your device and language support. Check or edit the text before sending. Removing audio keeps the editable text.

Sending a photo runs Scratch's image transcription first, then sends the transcript with your message to chat. Both requests go through Kestrel to OpenAI and may incur charges. For example, attach a repair ticket and say “I paid 30 dollars cash today, 20 still due.” Review the proposed payment before saving. Work details can go in the transaction description or note. This does not track outstanding debt separately.

Chat keeps photos and supported voice recordings (Android 13+) in the app cache for replay while available. Only the dictated text goes to the chat model. Leaving chat discards attachments you haven't submitted. Chat and Scratch make smaller upload copies of large photos while retaining the local image. Crop a long receipt to the important area if reception is poor. Check small print and amounts before saving.

After you tap **Send** or confirm a Scratch request, Saddlebag waits up to one minute for a connection before an upload. Tap **Stop** to cancel. A lost reply can still incur an API charge. Reopening chat restores the submitted message for you to edit or retry. It never sends automatically on launch. Retrying with the same photo reuses a completed transcription, even after restarting. Removing the photo also removes that pending transcription. A retry in the same chat can resume a completed ledger lookup. Only **Save all** or saving the reviewed Scratch transaction writes to the ledger.

The last 40 chat messages are kept in local SQLite. **Clear chat** removes that history and the pending message. Model requests include pending drafts without notes, up to 12 recent messages (40 for recovery and transfers) and any requested tool results through Kestrel to OpenAI with `store: false`. Calculated reports stay on the phone. Follow-up questions can request figures through a fresh lookup. Transaction searches return up to 30 matches. Notes and archived sheets are excluded from lookups. Chat and sign-in details are excluded from JSON exports.

Stable uses `/v1/saddlebag/responses` for chat and Scratch. Kestrel supplies the fixed instructions, ledger tools and output schemas. Text uploads use DEFLATE with a public dictionary. For follow-ups, the phone and Kestrel may also use up to 32 KiB of previous chat text. Kestrel keeps one such dictionary per signed-in installation in memory for at most two minutes. It excludes photos, receipt transcripts, pending draft lists, review events and lookup results. Clearing chat drops the phone's copy. Signing out clears the server copy. Image uploads use gzip.

If the server no longer has the referenced dictionary, it rejects the link before a model call and the phone resends with the public dictionary. Older gateways that do not recognize this route receive the full request at `/v1/responses`. An interrupted model request still requires an explicit retry. Ledger lookups run on the phone and saving requires your approval.

Generate the public Kestrel asset from this checkout with `node scripts/assistant-protocol.mjs ../kestrel/assets/saddlebag-v1.json`. The generator requires a new file. Both projects pin the same digest. Keep deployed versions available when adding a new contract.

Kestrel keeps the OpenAI key on the server. Saddlebag stores a revocable session in Android Keystore-backed SecureStore across launches. Sign out while online to revoke this installation and erase its token. If Kestrel rejects a session, sign in again. Older servers issue temporary tokens that stay in memory only. On launch, Saddlebag deletes the old local OpenAI key from SecureStore. This does not revoke the key at OpenAI.

Android uses browser OAuth with PKCE. The stable client `saddlebag` returns to `app.saddlebag:/oauth2redirect`. The Dev client `saddlebag-dev` returns to `app.saddlebag.dev:/oauth2redirect`. Register both in the CLIENTS variable on Kestrel. Rebuild Android after changing callback schemes.

## Back up or move a ledger

Imports are handled through the agent. Stable keeps archived sheets in backups and omits the sheet browser.

Use **Settings → Export backup** to share a new backup. A backup includes the ledger and archived sheets. Keep the file private and save a copy before uninstalling. Android cloud backup is disabled. Exchange rates and gold quotes can be entered in Accounts and Gold.

## Build on Windows

Use **Saddlebag** (stable) for everyday changes and phone testing. Stable uses the orange icon and green interface. Dev is retired by default. Its violet UI, separate storage, OAuth client and capture workflows remain available for explicit requests. To build Dev explicitly, set `SADDLEBAG_DEV=1` in a temporary shell with `SADDLEBAG_RELEASE` unset and run `npm run build:android -- --arm64`. The stable install command always selects stable.

After installing dependencies, run `node scripts/check-variants.mjs` to inspect both Expo configurations in one pass. It checks package IDs, distinct launcher names and icon files without regenerating `android/`. Use the built APK to verify the merged manifest and signing certificate.

Use Node.js 24 and a JDK 17 toolchain. If Windows has several JDKs, set `JAVA_HOME` to JDK 17 in your build shell. Install Android SDK Platform-Tools, Android 37.0, Build Tools 36.0.0 and 37.0.0, NDK 27.1.12297006, and CMake 3.22.1. Configure `ANDROID_HOME` and add `$env:ANDROID_HOME\platform-tools` to your Path.

```powershell
npm ci
npm test
npm run typecheck
npm run build:android -- --arm64
```

On a memory-constrained machine, run `npm run build:android -- --arm64 --low-memory`. This limits Gradle and Metro to one worker each and may take longer. Build Dev and stable one at a time because they share the generated Android directory.

For repeat builds, keep the generated Android directory. JavaScript and TypeScript edits reuse Metro and Gradle work. Changes to native inputs, plugins, assets, dependencies or generated app sources cause a fresh Expo prebuild. Use `npm run build:android -- --arm64 --clean` to force regeneration.

The intermediate APK at `android/app/build/outputs/apk/release/app-release.apk` includes the JavaScript bundle. It still needs the stable signature before installation. On the local Windows machine, `npm run android` builds, signs, verifies, updates and launches stable using the private release files under `$HOME\.android\saddlebag-release`. Use `-SkipBuild` only with a fresh stable APK from the build above. Omit `--arm64` to build for the other default Android architectures too.

For repeated TypeScript edits, run `npm run typecheck -- --watch` once and wait for the error count after each save. Stop it with Ctrl+C before the final `npm run typecheck` so only one compiler writes the cache. One-off checks reuse `node_modules/.cache/saddlebag.tsbuildinfo` until you reinstall with `npm ci`.

## Install over Wi-Fi

Connect the phone and PC to the same Wi-Fi. On Android 11 or later, open **Developer options → Wireless debugging → Pair device with pairing code**. Use the IP and port in that dialog for pairing. If automatic discovery does not connect afterward, use the IP and port on the main Wireless debugging screen for `adb connect`.

```powershell
adb pair PHONE_IP:PAIRING_PORT
adb devices -l
adb connect PHONE_IP:DEBUG_PORT
npm run android -- -Serial PHONE_IP:DEBUG_PORT -SkipBuild
```

If the phone connects automatically, skip `adb connect` and substitute the device serial from `adb devices -l` in the install command. See the [Android wireless debugging guide](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi).

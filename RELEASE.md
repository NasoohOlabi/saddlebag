# Android releases

Push a tag matching the version in [app.json](app.json), such as `v0.1.0`. Use a new version for each release. Each component must be a number from 0 to 999. Android version codes use major × 1,000,000 + minor × 1,000 + patch.

GitHub Actions runs tests and TypeScript checks, builds an ARM64 APK, signs it with the release certificate and publishes it alongside its SHA-256 checksum. If GitHub misses a tag event, run `gh workflow run android.yml -f tag=v0.1.0` with the existing unpublished tag. Download both files into one directory and run `sha256sum -c Saddlebag-arm64.apk.sha256`.

The public app uses `com.nasooholabi.saddlebag.stable`. It can coexist with the local development build. To move ledger data, export JSON from the existing app and import it in the new one. Keep the original app for Scratch notes, chat history and local settings.

The signing step requires the repository secrets `ANDROID_KEYSTORE_BASE64` (base64 PKCS12, alias `saddlebag`) and `ANDROID_KEYSTORE_PASSWORD`. Keep a private backup of both outside Git. The workflow pins the public certificate fingerprint. Future updates require the same signing key.

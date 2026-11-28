# Apple releases

One Developer ID Application certificate and one App Store Connect API key serve every app in this repository.
Adding an app does not require another Apple credential or a ReAI backend registration.

## Release

1. Merge the app changes into `main` after review and successful builds.
2. Open **[Actions → Release app](https://github.com/beint-no/reai-apps/actions/workflows/apps.yml) → Run workflow**, keep **main**, choose the app, and run.
3. The workflow chooses the next patch version and publishes the DMG and `SHA256SUMS` only after Apple accepts notarization and Gatekeeper verification passes.

Or use this one-liner with a GitHub account that has repository write access:

```sh
gh workflow run apps.yml --repo beint-no/reai-apps --ref main -f app=time-tracker
```

Use the app ID from `apps.json`, for example `document-scanner` for Document Scanner. No local Apple credentials, version edits, or manual tags are needed.
Pull requests run build checks; they do not publish downloads.

Release tags (`<app>/v<major>.<minor>.<patch>`) are the version source. Automatic releases increment the highest existing tag for that app.
To deliberately change the major or minor version, push the corresponding tag at a commit merged into `main`; the same pipeline verifies it.
Build numbers come from the workflow run number. Local development builds use version `0.0.0` and build `1`.
Releases for the same app run serially. Failed notarization publishes nothing; run the action again after fixing the cause.

The download site rebuilds after publication. Each app has its own tags and releases; GitHub's single “latest release” is not used.

The build job creates a development archive with Swift 6.4 on an Apple Silicon runner. The release job imports credentials into a temporary keychain,
signs with hardened runtime and a secure timestamp, creates a disk image with an Applications shortcut, signs and submits the disk image to Apple,
staples the ticket, and verifies the result. The temporary keychain is added to the search list so macOS can resolve the certificate chain. The original search list is restored and the temporary keychain and credential files are removed even on failure.

No app-store listing, per-app certificate, provisioning profile, or installer certificate is required for these apps.
Apps that add restricted Apple capabilities or embedded code need their signing requirements reviewed first.

Builds copy licenses from every resolved Swift dependency into `Contents/Resources/ThirdPartyNotices`. A missing dependency license fails packaging.

## Credentials

Use the GitHub environment **apple-release**, restricted to `main` and the app release tags. Store:

| Name | Type | Value |
| --- | --- | --- |
| `APPLE_SIGNING_CERTIFICATE` | Secret | Base64-encoded Developer ID Application `.p12`, including its private key and Developer ID intermediate certificate |
| `APPLE_SIGNING_PASSWORD` | Secret | Password protecting the `.p12` |
| `APPLE_NOTARY_KEY` | Secret | Base64-encoded App Store Connect team API `.p8` key |
| `APPLE_NOTARY_KEY_ID` | Secret | API key ID |
| `APPLE_NOTARY_ISSUER` | Secret | Team API issuer UUID |
| `APPLE_TEAM_ID` | Variable | Apple developer team ID |

The App Store Connect key uses the Developer role. Apple team keys apply across the team's apps, so access to these secrets must stay limited to release jobs.
Use `gh secret set --repo beint-no/reai-apps --env apple-release NAME` with stdin; never paste secrets into issues, PRs, logs, or workflow files.
Keep a secure backup of the certificate, private key, and one-time API key download outside the repository.

When the certificate approaches expiry, issue a replacement and update the certificate/password secrets. Existing correctly timestamped downloads continue to work.
Rotate or revoke the API key if compromised. Renew Apple Developer membership and review new Apple agreements when requested.
There is no per-app credential setup or scheduled manual notarization step.

## Failures

Failed notarization never publishes a release. Download the workflow's notarization diagnostics to find Apple's submission ID and rejection details.
Apple may take longer on initial submissions. If the wait times out, inspect that submission before resubmitting:

```sh
xcrun notarytool info SUBMISSION_ID --key /secure/path/AuthKey.p8 --key-id KEY_ID --issuer ISSUER_ID
xcrun notarytool log SUBMISSION_ID --key /secure/path/AuthKey.p8 --key-id KEY_ID --issuer ISSUER_ID notarization-log.json
```

Do not tell users to disable Gatekeeper or remove quarantine. Fix the release and publish a new version.

References: [Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/),
[notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution),
[packaging Mac software](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution).

## Shipping in-app updates

Shipping uses the Sparkle version pinned in its Swift package. The build embeds its framework with symlinks preserved; release signs Autoupdate, Updater.app, both XPC helpers and the framework inside-out before signing the host with hardened runtime. Other apps remain independent.

The `apple-release` secret `SHIPPING_SPARKLE_PRIVATE_KEY` signs the notarized DMG and appcast. Its public key is in Shipping's Info.plist; the private key is also retained in the operator's login Keychain under Sparkle account `no.reai.shipping`. To rotate, follow Sparkle's key-rotation guidance and preserve the Apple signing identity. Never print or commit the private key.

After notarization, the pinned Sparkle distribution (SHA-256 verified) generates a signed `shipping.xml` release asset pointing at that release's DMG. Pages copies the newest published Shipping release's feed without modification. Future Shipping releases automatically update this feed. Shipping defaults to checks every 24 hours while running, Monday–Friday in the Mac’s local time, with automatic downloads and installation on quit. A delegate defers checks on weekends or while shipping, printing, loading locations or authorizing until the next daily cycle. Manual **Check for Updates…** remains available any day when idle. Sparkle preserves user update preferences. Existing versions without Sparkle need one manual installation to gain the updater.

## Product Labels in-app updates

Product Labels uses the same pinned Sparkle build/sign/notarize pipeline, with independent identity, `product-labels.xml`, and `PRODUCT_LABELS_SPARKLE_PRIVATE_KEY` in `apple-release`. Its private signing key is retained in the operator's login Keychain under account `no.reai.productlabels`; only the public key belongs in Info.plist. `apps.json` declares updater support and the matching release secret for each app. Pages copies each published signed feed without modification. Product Labels follows Shipping’s weekday automatic update schedule and allows manual checks any day when idle. Shipping's key and feed remain independent.

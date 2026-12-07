# Code Signing Policy

## Status

SignPath Foundation enrollment is currently pending. Until the integration is approved and enabled, Windows release files may be unsigned and GitHub release notes must identify them as such.

After enrollment is enabled, the required attribution will be:

> Free code signing provided by SignPath.io, certificate by SignPath Foundation

Signed releases will display **SignPath Foundation** as the certificate publisher. This does not imply endorsement of Zeditor by SignPath Foundation.

## Scope and provenance

Only official Zeditor release artifacts produced from this public repository by the checked-in GitHub Actions workflow are eligible for signing. All upstream build jobs use GitHub-hosted runners. The Windows AnyDoc converter is built in CI from its public Rust source and Cargo.lock; no prebuilt converter executable is committed.

The planned two-stage process covers the main Windows application only:

1. GitHub Actions builds the Zeditor application executable, uploads it to GitHub, and submits it to SignPath.
2. After the application executable is signed, GitHub Actions creates the MSI and NSIS installers, uploads them to GitHub, and submits the installers to SignPath.
3. Only the returned, verified artifacts are attached to an official release. If SignPath is not configured, the workflow follows the explicitly labelled unsigned fallback.

The optional Windows document-converter module is distributed separately and is not currently submitted to SignPath or Authenticode-signed. Its installer enforces an Ed25519-signed release manifest and SHA-256 verification before activation.

The Git commit and release tag remain the source of truth for every build. Release tags must be immutable; corrections are published under a new version instead of moving an existing tag.

## macOS signing

macOS bundles are built by the checked-in GitHub Actions workflow (`build-macos`). By default they use an **ad-hoc signature** (`bundle.macOS.signingIdentity = "-"` in `src-tauri/tauri.conf.json`): Tauri runs `codesign` with the pseudo-identity `-`, producing a `Contents/_CodeSignature` whose resources are sealed, so `codesign --verify` succeeds on the app bundle and its sidecar binaries. An ad-hoc signature is not notarized and is not tied to an Apple Developer identity, so on first launch Gatekeeper still asks the user to allow the app (right-click → Open, or System Settings → Privacy & Security). It does not attest the publisher and does not protect against a tampered download; if a build is reported as "damaged", clearing the download quarantine attribute (`xattr -dr com.apple.quarantine /Applications/Zeditor.app`) is expected to let it open.

For fully signed and notarized macOS releases, enroll in the Apple Developer Program, obtain a **Developer ID Application** certificate, and configure these repository secrets so `tauri-action` signs and notarizes automatically:

- `APPLE_CERTIFICATE` — base64 of the exported `.p12` certificate
- `APPLE_CERTIFICATE_PASSWORD` — password of the `.p12`
- `APPLE_SIGNING_IDENTITY` — e.g. `Developer ID Application: Name (TEAMID)`; overrides the ad-hoc `-`
- `APPLE_ID` — Apple ID used for notarization
- `APPLE_PASSWORD` — app-specific password for that Apple ID
- `APPLE_TEAM_ID` — Apple Developer team ID

When these secrets are present, `APPLE_SIGNING_IDENTITY` overrides the configured ad-hoc identity and the workflow signs and notarizes the bundle; when they are absent, the workflow keeps the ad-hoc signature from `tauri.conf.json`.

## Roles and approval

- **Committers and reviewers:** [zhcx](https://github.com/zhcx)
- **Approvers:** [zhcx](https://github.com/zhcx)

Every signed release requires manual approval in SignPath. The approver checks that the request comes from the official GitHub Actions workflow, refers to the intended immutable release tag and commit, and contains only expected Zeditor artifacts. Repository and SignPath accounts used for these roles must have multi-factor authentication enabled.

Role assignments will be updated here before additional maintainers receive signing authority. A person must not approve an unexplained or unexpected signing request.

## Release verification

Users can verify a downloaded Windows file in PowerShell:

```powershell
Get-AuthenticodeSignature .\Zeditor_0.3.7_x64-setup.exe |
  Format-List Status,SignerCertificate,TimeStamperCertificate
```

For a signed release, `Status` must be `Valid`, the signer must be `SignPath Foundation`, and a trusted timestamp must be present. Checksums published with a release should also be compared before execution.

## Privacy and incident response

The application privacy terms are in [PRIVACY.md](PRIVACY.md). Build artifacts and signing metadata are transferred to GitHub and SignPath only as part of an official release request.

Suspected key misuse, compromised maintainer accounts, unexpected signing requests, or incorrectly signed artifacts must be reported through a private GitHub security advisory at <https://github.com/zhcx/markitdown/security/advisories/new>. Affected releases will be withdrawn, SignPath will be notified, and a corrected release will use a new immutable version tag.

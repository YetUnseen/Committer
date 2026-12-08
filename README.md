# Committer

**Committer** is a native Android application built with Kotlin and Jetpack Compose for discovering, searching, reading, and keeping GitHub repositories offline.

> **Distribution Notice:** Committer is closed-source software. Official Android releases (`.apk`) are distributed exclusively through this repository's [GitHub Releases](https://github.com/YetUnseen/Committer/releases) page. Source code is not published here.

---

## Features

- **Discover** — Browse Trending, Popular, and Fresh repositories from GitHub with language filters, pull-to-refresh feed rotation, and automatic refresh when returning to the app.
- **Intelligent Search** — Find repositories using natural technical terminology (such as `temp root`, `samsung debloat`, `custom rom`, or `github actions`) with local relevance ranking, match-reason indicators, and a one-tap `Smart` / `Exact` mode toggle, plus developer search and `@owner` / `#topic` / `lang:` qualifiers.
- **Editorial README Reader** — Off-main-thread Markdown rendering with a Table of Contents bottom sheet, `#anchor` heading scrolling, collapsible `<details>` sections, one-tap code copying, fullscreen pinch-to-zoom image viewer, language breakdown bar, and one-tap `git clone` copying.
- **Offline Library & Collections** — Bookmark repositories into custom collections with automatic offline README caching and Undo support.
- **Optional GitHub Sign-In** — Browse publicly without an account, or sign in optionally with GitHub (OAuth PKCE) to raise GitHub API rate limits, star repositories, view your profile stats, and edit your GitHub profile (name, bio, website, location, company, and X/Twitter handle) directly from the app.
- **On-Device Security** — Optional biometric / device-credential app lock with configurable auto-lock timeout (`Immediate`, `30s`, `1 min`, `5 min`), screenshot/Recents protection (`FLAG_SECURE`), and Android Keystore (AES-GCM) encryption for stored credentials.

---

## Requirements

- **Android 10 (API 29)** or newer
- Internet connection for live GitHub discovery and search (saved repositories and cached READMEs remain readable offline)

---

## Download & Installation

1. Open the [Releases](https://github.com/YetUnseen/Committer/releases) page and download `app-release.apk` from the `v1.0.1` release.
2. *(Recommended)* Verify the SHA-256 checksum of `app-release.apk` before installing.
3. On your Android device, open `app-release.apk` and allow installation from your browser or file manager when prompted.

### v1.0.1 Verification

| Field | Value |
|---|---|
| **Release Asset** | `app-release.apk` |
| **Version** | `1.0.1` (`versionCode 2`) |
| **Package ID** | `dev.committer.app` |
| **APK Size** | `5,308,896` bytes (~5.06 MB) |
| **APK SHA-256** | `e2fd0b850d05579ddcd8dedba2d04e81353c0a12da6ab4a2e79d2ada43ccdbdc` |
| **Signing Certificate SHA-256** | `048c191dec38395804292843ab1d024915f666f3d25abbe96b8224e7238d7236` |

Verify the SHA-256 checksum before installing:

**macOS:**

```bash
shasum -a 256 app-release.apk
```

**Linux:**

```bash
sha256sum app-release.apk
```

**Windows (PowerShell):**

```powershell
Get-FileHash -Algorithm SHA256 .\app-release.apk
```

---

## Permissions

- **`INTERNET`** — Required to fetch repositories, READMEs, developer profiles, and optional GitHub sign-in data over HTTPS (cleartext HTTP is disabled).
- **`USE_BIOMETRIC`** — Used only when you enable the optional biometric / device-credential app lock in Settings.

---

## Privacy

- Committer contains **no ads, no third-party analytics SDKs, and no tracking**.
- Bookmarks, collections, and cached READMEs are stored locally on your device.
- Optional GitHub sign-in uses OAuth 2.0 with PKCE (mediated via Supabase Auth) and requests the `user` (profile read and edit) and `public_repo` (starring repositories) scopes.
- Stored GitHub tokens, session tokens, and account details are encrypted on-device with Android Keystore (`AES/GCM/NoPadding`) and excluded from Android cloud backups and device transfers (`allowBackup="false"`).
- Signing out clears stored tokens and account details, evicts the local HTTP disk cache, and clears cached profile data. You can also revoke GitHub OAuth access anytime at [GitHub Authorized OAuth Apps](https://github.com/settings/applications).

---

## License

Committer is proprietary software. All rights are reserved; see [`LICENSE`](LICENSE) for full terms.

Third-party open-source libraries and fonts bundled in the application remain the property of their respective authors and are governed by their original licenses (including Apache License 2.0 and SIL Open Font License 1.1).

Committer is an independent application and is not affiliated with, endorsed by, or sponsored by GitHub, Inc.

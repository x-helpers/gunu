# gunu Versioning Guide

gunu uses a **commercial-style display version paired with a nautical codename**, backed strictly by **SemVer 2.0.0** underneath so `Cargo.toml`, Git tags, CI/CD release workflows, and the built-in update checker (`src/updater.rs`) remain 100% standard and deterministic.

---

## Update Channels

| Channel | Purpose | GitHub Release Flag | Display Example |
|---------|---------|---------------------|-----------------|
| **Harbor** *(Stable)* | Tested, day-to-day releases. | *Latest* (not pre-release) | `gunu 1.0 — Keel` |
| **Open Sea** *(Beta / RC)* | New features and testing before a Harbor release. | *Pre-release* | `gunu 1.0-b9 — Keel` |
| **Storm** *(Experimental / Nightly — planned)* | Fast continuous-integration builds for testing bleeding-edge work. | *Pre-release* (future) | — |

---

## Display Name vs. Technical SemVer Mapping

`Cargo.toml` and Git tags always use strict SemVer. The friendly label (`1.0-b9 — Keel`) and channel name (**Harbor** / **Open Sea**) are presentation labels used in the UI and GitHub Release titles.

| Channel | Display Name (UI / Release Title) | `Cargo.toml` | Git Tag | GitHub Pre-release |
|---------|-----------------------------------|--------------|---------|--------------------|
| **Open Sea** *(Beta)* | `gunu 1.0-b9 — Keel` | `1.0.0-beta.9` | `v1.0.0-beta.9` | Yes |
| **Open Sea** *(RC)* | `gunu 1.0-rc1 — Keel` | `1.0.0-rc.1` | `v1.0.0-rc.1` | Yes |
| **Harbor** *(Stable)* | `gunu 1.0 — Keel` | `1.0.0` | `v1.0.0` | No (*Latest*) |
| **Harbor** *(Patch)* | `gunu 1.0.1 — Keel` | `1.0.1` | `v1.0.1` | No |
| **Open Sea** *(Next minor)* | `gunu 1.1-b1 — Bowline` | `1.1.0-beta.1` | `v1.1.0-beta.1` | Yes |
| **Harbor** *(Stable)* | `gunu 1.1 — Bowline` | `1.1.0` | `v1.1.0` | No |

---

## Mandatory Technical Rules

1. **Always use a dot before the pre-release number in SemVer:** write `beta.1`, `beta.2`, `beta.10`, `rc.1` (never `beta1` or `beta2`), ensuring numeric sorting works identically in Cargo and `src/updater.rs`.
2. **Strict precedence order:**
   ```text
   1.0.0-beta.1 < 1.0.0-beta.2 < 1.0.0-beta.10 < 1.0.0-rc.1 < 1.0.0 < 1.0.1 < 1.1.0-beta.1 < 1.1.0
   ```
3. **SemVer is the single source of truth for automation:**
   - `Cargo.toml` `version` and Git tags (`vX.Y.Z` or `vX.Y.Z-prerelease`) **never** include spaces, codenames, or channel words.
   - `src/branding.rs` reads `APP_VERSION` directly from `env!("CARGO_PKG_VERSION")`.
   - Friendly names (`1.0-b2 — Keel`) and channel labels (**Harbor** / **Open Sea**) are presentation-only.
   - Display pre-release versions always use the **hyphenated** short form (`1.0-b2`, `1.0-rc1`, `1.1-b1`), matching `branding::format_display_version` in `src/branding.rs` and kept consistent across `README.md`, `CLAUDE.md`, `design.md`, and `VERSIONING.md`.
4. **Release flags match the channel:**
   - **Harbor** releases (`X.Y.Z`) are published as **Latest** (`prerelease: false`).
   - **Open Sea** releases (`X.Y.Z-beta.N`, `X.Y.Z-rc.N`) are published as **Pre-release** (`prerelease: true`).

---

## Planned Nautical Codenames

| Minor / Major Line | Codename | Meaning |
|--------------------|----------|---------|
| `1.0` | **Keel** | Structural foundation of the browser |
| `1.1` | **Bowline** | Classic, reliable knot |
| `1.2` | **Starboard** | Right side of a ship looking forward |
| `1.3` | **Compass** | Navigation and orientation |
| `2.0` | **Galleon** *(or **Armada**)* | Reserved for major architecture shifts (e.g. native UI overhaul) |

---

## How a version is made

Every push to `main` that changes more than Markdown files becomes a release, without a tag made by hand
(`.github/workflows/build.yml`):

1. **The number.** `packaging/next_version.sh` takes the version of `Cargo.toml`, or the next number after its newest tag: `v1.0.0-beta.9` is followed by `v1.0.0-beta.10`. The program is built with that number (`packaging/set_version.sh`); `Cargo.toml` stays as it is. To start another line of versions, write its first one in `Cargo.toml`, for example `1.0.0` or `1.1.0-beta.1`.
2. **The checks.** Clippy and the tests on Windows and Linux. If one fails, nothing is published.
3. **The text.** `packaging/release_notes.py` writes it from the commits since the last release. So the first line of a commit says what changed for the person who uses the browser, after `feat:`, `fix:` or `perf:` (anything else goes under *Other changes*), and a list with `- ` in the commit has the details.
4. **The files.** The Windows installer and portable version, the Linux AppImage and unpacked folder, the program alone for copies that update themselves, `SHA256SUMS.txt` and an attestation: `gh attestation verify <file> --repo x-helpers/gunu`.

Files for macOS, Linux on ARM64 and the `.deb` come from `release.yml`, started by hand. They are not published.

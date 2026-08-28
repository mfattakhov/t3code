---
name: nightly-build
description: Build a local desktop artifact from the current commit, versioned so the app reads it as a nightly. Use when asked to build a nightly, cut a dmg, or produce an installable artifact after a port or a fix.
---

# Nightly build

## Version rule

`<base>-<sha12>-nightly.<YYYYMMDD>`, e.g. `0.0.34-b13b0c17ecef-nightly.20260824`.

- **base** — the version in `apps/server/package.json` with its patch bumped by one, so the artifact sorts above the release it replaces.
- **sha12** — `git rev-parse --short=12 HEAD`. The built commit rides in the version, so an installed app names its own source.
- **date** — today, `YYYYMMDD`.

`resolveDesktopUpdateChannel` in `scripts/build-desktop-artifact.ts` matches exactly this shape. Any other version builds a `latest`-channel artifact instead: product name `T3 Code`, release icon, and an installed app that collides with the developer's real one.

## Build

Commit first — the sha in the version has to be the code in the artifact.

Run `rustup update stable` before building: `native/resource-monitor` compiles against the current stable toolchain, and a stale one fails minutes into the build rather than up front.

The version goes in twice — `--build-version` for Electron, `APP_VERSION` for the web bundle. Set it once and pass both:

```bash
export PATH="$PWD/node_modules/.bin:$PATH"   # the script spawns `vp`; without this it dies on `spawn vp ENOENT`
export APP_VERSION="0.0.34-$(git rev-parse --short=12 HEAD)-nightly.$(date +%Y%m%d)"
node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 \
  --build-version "$APP_VERSION"
```

`--build-version` alone names the artifact and picks the update channel, while Settings → About renders whatever Vite baked in from `APP_VERSION` — falling back to `apps/web/package.json`, which still holds the last release. Skip the export and the About row reads `0.0.33` on a nightly built from any commit, so the running app cannot name its own source. Only the release workflow rewrites that package.json; a local build has the export and nothing else.

Run it in the background: a full build takes several minutes, and piping it through `tail` hides progress until it ends. `--help` carries the platform, target, and signing flags; local builds stay unsigned.

## After the build

The artifact lands in `release/` as `T3-Code-<version>-<arch>.dmg`. Confirm the filename carries `-nightly.` — that is the channel check, visible without opening anything.

Confirm the Claude plugin shim was unpacked: `test -x "<app>/Contents/Resources/app.asar.unpacked/apps/server/dist/claude-plugin/bin/t3"` (mount the dmg or use the staged `.app` under `release/`). The `t3:handoff` skill spawns that file as a plain process, so a packed-only copy means the skill shows in the picker and does nothing.

Confirm the About row too, before handing the dmg over: `grep -rl "<sha12>" apps/web/dist/assets` finds the baked version, and finding nothing means the build ran without `APP_VERSION` and the sha will be invisible in the UI.

Hand the path to the developer and let them install it. Installing replaces the app they are running you from.

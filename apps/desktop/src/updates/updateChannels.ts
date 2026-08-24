import type { DesktopUpdateChannel } from "@t3tools/contracts";

// CI nightlies use `-nightly.<date>.<run-number>`; local builds use
// `-<sha>-nightly.<date>` so the built commit rides in the version itself.
const NIGHTLY_VERSION_PATTERN = /(-nightly\.\d{8}\.\d+|-[0-9a-f]{7,40}-nightly\.\d{8})$/;

export function isNightlyDesktopVersion(version: string): boolean {
  return NIGHTLY_VERSION_PATTERN.test(version);
}

export function resolveDefaultDesktopUpdateChannel(appVersion: string): DesktopUpdateChannel {
  return isNightlyDesktopVersion(appVersion) ? "nightly" : "latest";
}

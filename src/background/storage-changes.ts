// storage.onChanged reactions: settings / rules / ui / history edits made by
// the pages re-apply the alarm, protection flags, nav mode and menus.
import { dedupeHistory } from "../app/core.ts";
import { DEFAULTS } from "../app/core.ts";
import type { ProtectionRule, Settings, UiPrefs } from "../app/types.ts";
import { createContextMenus, rebuildHistoryMenu } from "./context-menus.ts";
import { ensureExpiryAlarm } from "./expiry.ts";
import { ensureKeepAliveAlarm, keepAliveSettingChanged, restartKeepAlive, syncKeepAliveMenu } from "./keep-alive.ts";
import { invalidateNavMode, navMode } from "./nav-mode.ts";
import { applyAutoDiscardable, syncProtectMenu } from "./protection.ts";
import { ensureAlarm } from "./snooze.ts";
import { withHistory } from "./tab-history.ts";
import { rebuildTagMenu, syncTagMenu } from "./tags.ts";
import { applyToolbarIcon } from "./toolbar-icon.ts";

export async function onStorageChanged(
  changes: { [key: string]: chrome.storage.StorageChange },
  area: string,
): Promise<void> {
  if (area !== "local") {
    return;
  }
  if (changes.ui) {
    invalidateNavMode(); // mode dropdown / showExperimental may have changed it
    // switching to compact: dedupe once (newest occurrence wins) so compact's
    // move-cursor-to-first-occurrence never lands on a stale duplicate
    if ((await navMode()) === "compact") {
      await withHistory((hist) => (new Set(hist.stack).size === hist.stack.length ? null : dedupeHistory(hist)));
    }
  }
  if (changes.settings) {
    // StorageChange values are `unknown`; "settings" is only ever written as Settings (saveState).
    // A cleared store (Settings → Delete all) sends old values only: the pass must still finish
    // (the keepAlive branch below clears a sweep with no marks left), so no new value reads as the defaults
    const previous = changes.settings.oldValue as Partial<Settings> | undefined;
    const next = (changes.settings.newValue as Settings | undefined) ?? DEFAULTS.settings;
    // recreate only when the interval actually changed — any settings save hits this
    if (previous?.checkIntervalMinutes !== next.checkIntervalMinutes) {
      await ensureAlarm(next);
    }
    if (keepAliveSettingChanged(previous, next)) {
      await createContextMenus(); // the checkbox item exists only while enabled
      if (next.keepAliveEnabled) {
        await restartKeepAlive();
      }
      await ensureKeepAliveAlarm();
    }
  }
  if (changes.keepAlive) {
    // options-page edits (remove, interval override, an expiry) and the panel's marks
    await ensureKeepAliveAlarm();
    await ensureExpiryAlarm();
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await syncKeepAliveMenu(active);
  }
  if (changes.protectionRules) {
    // StorageChange values are `unknown`; "protectionRules" is only ever written as ProtectionRule[]
    await applyAutoDiscardable((changes.protectionRules.newValue as ProtectionRule[] | undefined) ?? []);
    await ensureExpiryAlarm(); // a Settings-set expiry, or the last temporary rule gone
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await syncProtectMenu(active);
  }
  // `ui` is written by every panel chip click: rebuild a menu only when a key it reads moved (a change
  // record without both values — first write, a cleared store — counts as moved)
  const uiMoved = (...keys: (keyof UiPrefs)[]): boolean => {
    const before = changes.ui?.oldValue as Partial<UiPrefs> | undefined;
    const after = changes.ui?.newValue as Partial<UiPrefs> | undefined;
    return changes.ui !== undefined && (!before || !after || keys.some((key) => before[key] !== after[key]));
  };
  if (uiMoved("toolbarIcon")) {
    // a refused icon must not skip the menu rebuilds below
    await applyToolbarIcon().catch((error) => console.debug("toolbar icon not applied", error));
  }
  if (changes.tabHistory || uiMoved("historyNav", "showExperimental")) {
    await rebuildHistoryMenu();
  }
  if (changes.tags || uiMoved("showExperimental", "tagPickOrder", "tagSort")) {
    await rebuildTagMenu(); // the list changed, or the experimental opt-in / picker order moved
  } else if (changes.tagPages) {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await syncTagMenu(active);
  }
}

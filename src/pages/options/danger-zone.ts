// Destructive buttons: restore defaults, delete everything (each behind a confirm()) and
// forgetting the undo history (no confirm).
// (Clear protected sites / keep-alive marks live in their own cards, with Restore.)
import { DEFAULTS } from "../../app/core.ts";
import { clearRemovalTrash, editSearchHistory, localStore, saveState } from "../../app/storage.ts";
import { getElementById } from "../../lib/dom.ts";
import { flashSaved, render } from "./page-state.ts";
import { applyTheme } from "./ui-prefs.ts";

// "Delete restore data" only makes sense while an undo stack has something in it
export async function renderDangerZone(): Promise<void> {
  const {
    keepAliveTrash = [],
    protectionTrash = [],
    parkedTrash = [],
    tagTrash = [],
    tabNamesTrash = [],
  } = await localStore.get(["keepAliveTrash", "protectionTrash", "parkedTrash", "tagTrash", "tabNamesTrash"]);
  getElementById<HTMLButtonElement>("delete-restore-data").disabled =
    keepAliveTrash.length === 0 &&
    protectionTrash.length === 0 &&
    parkedTrash.length === 0 &&
    tagTrash.length === 0 &&
    tabNamesTrash.length === 0;
}

export function initDangerZone(): void {
  // no confirm: the data is only undo history, and the button is dead while there is none
  getElementById("delete-restore-data").addEventListener("click", async () => {
    await clearRemovalTrash();
    flashSaved();
    render(); // only trash keys changed — the storage listener does not re-render for those
  });

  // resets settings + appearance only — rules, keep-alive marks and parked windows deliberately untouched
  getElementById("restore-defaults").addEventListener("click", async () => {
    if (
      !confirm(
        "Restore all settings to their defaults? Protected sites, keep-alive marks, parked windows and tags are kept; the remembered searches are deleted.",
      )
    ) {
      return;
    }
    await saveState(structuredClone({ settings: DEFAULTS.settings, ui: DEFAULTS.ui }));
    await editSearchHistory((list) => (list.length > 0 ? [] : undefined)); // a reset leaves no typed text behind
    applyTheme(DEFAULTS.ui.theme);
    flashSaved();
    render();
  });

  getElementById("danger").addEventListener("click", async () => {
    if (
      !confirm(
        "Delete all Taboom data — settings, protected sites, keep-alive marks, parked windows, tags, window names and colors, tab history and undo data?",
      )
    ) {
      return;
    }
    await chrome.storage.local.clear();
    await saveState(structuredClone(DEFAULTS));
    render();
  });
}

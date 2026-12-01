// The toolbar icon color picked in Settings (ui.toolbarIcon), applied at every worker init and
// whenever the choice changes.
import { IS_DEV } from "../app/env.ts";
import { loadState } from "../app/storage.ts";
import { resolveToolbarIconColor, toolbarIconPaths } from "../app/toolbar-icon.ts";
import { setActionIcon } from "../lib/platform/action-icon.ts";

// Always set, the stock color included: that is what brings the manifest's icon back after the
// choice is removed (Restore defaults)
export async function applyToolbarIcon(): Promise<void> {
  const { ui } = await loadState();
  await setActionIcon(toolbarIconPaths(resolveToolbarIconColor(ui.toolbarIcon, IS_DEV)));
}

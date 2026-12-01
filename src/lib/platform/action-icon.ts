// The extension's icon where a browser lets it change at run time: the toolbar button, and
// Firefox's sidebar (its header and the sidebar picker). The icon on the browser's extensions
// page comes from the manifest and cannot follow.
import { sidebarAction } from "./capabilities.ts";

// The browser keeps none of this across a restart or an extension reload: call it at every start
export async function setActionIcon(path: Record<number, string>): Promise<void> {
  await chrome.action.setIcon({ path });
  const sidebar = __FIREFOX__ ? sidebarAction() : undefined;
  await sidebar?.setIcon({ path });
}

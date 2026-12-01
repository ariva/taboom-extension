// Settings → Customizations: the toolbar icon color, a radio per color drawn as its moon.
import { IS_DEV } from "../../app/env.ts";
import { TOOLBAR_ICON_COLORS, resolveToolbarIconColor, toolbarIconPaths } from "../../app/toolbar-icon.ts";
import type { AppState } from "../../app/types.ts";
import { getElementById, mustQuery } from "../../lib/dom.ts";
import { saveUiPatch } from "./ui-prefs.ts";

export function initToolbarIconPicker(): void {
  const picker = getElementById("toolbarIcon");
  for (const color of TOOLBAR_ICON_COLORS) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "toolbarIcon";
    radio.value = color;
    // the stored choice is always the picked color, the build's default too: a dev build's
    // default differs, so "absent" could not mean the same pick on both
    radio.addEventListener("change", () => saveUiPatch({ toolbarIcon: color }));
    const moon = document.createElement("img");
    moon.src = toolbarIconPaths(color)[32];
    moon.alt = ""; // the color name next to it is the label
    moon.width = 32;
    moon.height = 32;
    label.append(radio, moon, color.charAt(0).toUpperCase() + color.slice(1));
    picker.append(label);
  }
}

export function renderToolbarIconPicker(state: AppState): void {
  const color = resolveToolbarIconColor(state.ui.toolbarIcon, IS_DEV);
  mustQuery<HTMLInputElement>(getElementById("toolbarIcon"), `input[value="${color}"]`).checked = true;
}

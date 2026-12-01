// The toolbar button's icon color, chosen in Settings: which color a stored choice means and
// where that color's files are. Pure — the worker applies it (background/toolbar-icon.ts).

// picker order; "yellow" is the manifest's icon, "blue" the one a dev build starts with
export const TOOLBAR_ICON_COLORS = [
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
  "blue",
  "green",
  "teal",
  "grey",
  "white", // white moon, black border: reads on a dark and on a light toolbar
  "black", // no border: for light toolbars
] as const;
export type ToolbarIconColor = (typeof TOOLBAR_ICON_COLORS)[number];

// `stored` is ui.toolbarIcon as read from storage: absent until the user picks, and anything a
// later version no longer ships reads as absent. A dev build then shows blue, so the unpacked
// copy and the store copy are told apart at a glance
export function resolveToolbarIconColor(stored: unknown, isDev: boolean): ToolbarIconColor {
  const known = TOOLBAR_ICON_COLORS.find((color) => color === stored);
  return known ?? (isDev ? "blue" : "yellow");
}

// root-relative: setIcon resolves a bare path against the worker's own directory
export function toolbarIconPaths(color: ToolbarIconColor): { 16: string; 32: string } {
  const folder = color === "yellow" ? "/icons" : `/icons/colors/${color}`;
  return { 16: `${folder}/icon16.png`, 32: `${folder}/icon32.png` };
}

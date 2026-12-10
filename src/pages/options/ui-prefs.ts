// Appearance + behaviour prefs (state.ui): fills the fields, hides the ones whose feature
// flag is off, applies the theme, and persists each change through one merge point.
import { applyExperimental, featureEnabled, resolveColorScheme, resolveNavMode } from "../../app/core.ts";
import { clampSearchHistoryLimit, SEARCH_HISTORY_DEFAULT, trimSearches } from "../../app/search-history.ts";
import { editSearchHistory, loadState, saveState } from "../../app/storage.ts";
import type { AppState, FeatureName, UiPrefs } from "../../app/types.ts";
import { getElementById, mustQuery } from "../../lib/dom.ts";
import { capabilities } from "../../lib/platform/capabilities.ts";
import { isBeingTyped } from "../../lib/ui/typing.ts";
import { clampFontSize, FONT_SIZE_STEPS, stepFontSize } from "./model.ts";
import { flashSaved, getFeatures } from "./page-state.ts";

export function renderUiPrefs(state: AppState): void {
  const FEATURES = getFeatures();
  renderZoom(state.ui.fontSize ?? 1);
  getElementById("density").value = state.ui.density ?? "comfortable";
  getElementById("sortDirMode").value = state.ui.sortDirMode ?? "default";
  getElementById("groupByWindowTabsOrder").value = state.ui.groupByWindowTabsOrder ?? "same-as-window";
  getElementById("searchEmptyFilter").value = state.ui.searchEmptyFilter ?? "keep";
  const historyLimit = getElementById("searchHistoryLimit");
  if (!isBeingTyped(historyLimit)) {
    historyLimit.value = String(state.ui.searchHistoryLimit ?? SEARCH_HISTORY_DEFAULT); // mid-typing the text stays
  }
  getElementById("panelView").checked = (state.ui.panelView ?? "shared") === "shared"; // the toggle stands for the stored mode
  getElementById("tagPickOrder").value = state.ui.tagPickOrder ?? "stored";
  getElementById("theme").value = state.ui.theme ?? "auto";
  getElementById("showExperimental").checked = state.ui.showExperimental ?? false;
  getElementById("hideUpdateBanner").checked = state.ui.hideUpdateBanner ?? false;
  getElementById("windowNamesEnabled").checked = state.ui.windowNamesEnabled ?? true;
  getElementById("onExtensionUpdate").value = state.ui.onExtensionUpdate ?? "banner";
  getElementById("experimental_fuzzySearch").checked = state.ui.experimental_fuzzySearch ?? true;

  const appliedFeatures = applyExperimental(FEATURES, state.ui.showExperimental ?? false);
  getElementById("historyNav-label").hidden = !featureEnabled(appliedFeatures, "OPTIONS_NAVIGATION_STACK");
  getElementById("windowNamesEnabled-label").hidden = !featureEnabled(appliedFeatures, "WINDOW_NAMES");
  getElementById("askBeforePark-label").hidden = !featureEnabled(appliedFeatures, "PARKED_WINDOWS");
  getElementById("snoozeOnStartup-label").hidden = !featureEnabled(appliedFeatures, "SNOOZE_ON_STARTUP");
  // the restore banner this picks never shows where a panel cannot be reopened in another window (Firefox)
  getElementById("onExtensionUpdate-label").hidden = !capabilities.panelInAnyWindow;
  // The dropdown shows the EFFECTIVE mode, not the raw stored value: a stored
  // mode whose flag got disabled falls back (traditional ↔ compact, disabled
  // when neither is available). The stored preference itself is NOT rewritten,
  // so re-enabling the flag restores the user's original choice.
  const mode = resolveNavMode(appliedFeatures, state.ui);
  getElementById("historyNav").value = mode === "off" ? "disabled" : mode;
  // modes whose feature flag is off aren't offered
  for (const [value, flag] of [
    ["traditional", "NAVIGATION_TRADITIONAL_STACK"],
    ["compact", "NAVIGATION_COMPACT_STACK"],
  ] satisfies [string, FeatureName][]) {
    mustQuery(document, `#historyNav option[value="${value}"]`).hidden = !featureEnabled(appliedFeatures, flag);
  }
  getElementById("searchEmptyFilter-label").hidden = !featureEnabled(appliedFeatures, "SEARCH_AUTO_SELECT_ALL");
  getElementById("searchHistoryLimit-label").hidden = !featureEnabled(appliedFeatures, "SEARCH_HISTORY");
  // offered only when experimental features are on AND FUZZY_SEARCH is enabled
  // BECAUSE of that opt-in (raw flag off, resolved flag on) — once the flag
  // ships enabled the pref is ignored and the toggle goes away
  getElementById("experimental_fuzzySearch-label").hidden = !(
    (state.ui.showExperimental ?? false) &&
    !featureEnabled(FEATURES, "FUZZY_SEARCH") &&
    featureEnabled(appliedFeatures, "FUZZY_SEARCH")
  );
  const allowExperimental = featureEnabled(appliedFeatures, "ALLOW_EXPERIMENTAL");
  getElementById("showExperimental-label").hidden = !allowExperimental;
  getElementById("experimental-warning").hidden = !(allowExperimental && (state.ui.showExperimental ?? false));
  getElementById("perf-section").hidden = !featureEnabled(appliedFeatures, "SHOW_PERFORMANCE_INFO");
  applyTheme(state.ui.theme);
}

// Zoom control: presets dropdown, −/+ stepping through the presets, and a free rem
// input behind "Custom…" for anything in between. The (possibly hidden) custom input
// always holds the current value — it is what the buttons step from.
function renderZoom(fontSize: number) {
  const custom = !FONT_SIZE_STEPS.includes(fontSize);
  getElementById("fontSize").value = custom ? "custom" : String(fontSize);
  getElementById("fontSize-custom-box").hidden = !custom;
  const customInput = getElementById("fontSize-custom");
  if (!isBeingTyped(customInput)) {
    customInput.value = String(fontSize); // mid-typing the text stays (see renderSettings)
  }
  getElementById("fontSize-dec").disabled = stepFontSize(fontSize, -1) === fontSize;
  getElementById("fontSize-inc").disabled = stepFontSize(fontSize, 1) === fontSize;
  // CSS zoom, not a root font-size: this page sizes things in px, and zoom scales
  // those too — same feel as Ctrl+/−
  document.documentElement.style.zoom = String(fontSize);
}

function initZoom() {
  const select = getElementById<HTMLSelectElement>("fontSize");
  const entries = [
    ...FONT_SIZE_STEPS.map((step) => [String(step), `${Math.round(step * 100)}%`]),
    ["custom", "Custom…"],
  ];
  select.replaceChildren(
    ...entries.map(([value, label]) => {
      const option = document.createElement("option");
      option.value = value ?? "";
      option.textContent = label ?? "";
      return option;
    }),
  );
  const commit = async (value: number) => {
    renderZoom(value);
    await saveUiPatch({ fontSize: value });
  };
  const input = getElementById("fontSize-custom");
  select.addEventListener("change", () => {
    if (select.value === "custom") {
      getElementById("fontSize-custom-box").hidden = false;
      input.focus();
      return;
    }
    void commit(Number(select.value));
  });
  input.addEventListener("change", () => commit(clampFontSize(input.value)));
  for (const [id, direction] of [
    ["fontSize-dec", -1],
    ["fontSize-inc", 1],
  ] as const) {
    getElementById(id).addEventListener("click", () => commit(stepFontSize(Number(input.value), direction)));
  }
}

// light-dark() colors resolve via color-scheme, so forcing it flips the palette
export function applyTheme(theme: string | undefined) {
  document.documentElement.style.colorScheme = resolveColorScheme(theme);
}

// Single merge point for ui writes: re-reads right before writing so a
// concurrent writer (the side panel persisting filter/scope/sort) is far less
// likely to be clobbered by a whole-object overwrite from a stale read.
// the single merge point for ui writes from this page; a key set to undefined leaves the stored object
export async function saveUiPatch(patch: Partial<UiPrefs>): Promise<void> {
  const state = await loadState();
  const merged = Object.fromEntries(
    Object.entries({ ...state.ui, ...patch }).filter(([, value]) => value !== undefined),
  );
  await saveState({ ui: merged as unknown as UiPrefs }); // `as`: Object.fromEntries widens the keys; every required one came from the stored ui
  flashSaved();
}

// element id doubles as the ui key; parse cleans the raw value, apply gives
// immediate feedback before the write round-trips
type UiValue = string | number | boolean;
interface UiField {
  id: keyof UiPrefs;
  prop: "value" | "checked";
  parse?: (value: UiValue) => UiValue; // the raw field value → the stored one (a number, a mode name)
  apply?: (value: UiValue, input: HTMLInputElement) => void;
}
const UI_FIELDS: UiField[] = [
  { id: "density", prop: "value" },
  { id: "sortDirMode", prop: "value" },
  { id: "groupByWindowTabsOrder", prop: "value" },
  { id: "searchEmptyFilter", prop: "value" },
  {
    id: "searchHistoryLimit",
    prop: "value",
    parse: clampSearchHistoryLimit,
    // the field shows what was stored (a typed 5000 reads 1000), and a smaller limit cuts the
    // remembered list at once — 0 deletes it: off means nothing is kept
    apply: (limit, input) => {
      input.value = String(limit);
      void editSearchHistory((list) => trimSearches(list, Number(limit)));
    },
  },
  {
    id: "panelView",
    prop: "checked",
    parse: (on) => (on ? "shared" : "independent"), // a toggle in Settings, a mode name in storage
  },
  { id: "tagPickOrder", prop: "value" },
  { id: "theme", prop: "value", apply: (v) => applyTheme(String(v)) },
  { id: "historyNav", prop: "value" },
  { id: "showExperimental", prop: "checked" },
  { id: "hideUpdateBanner", prop: "checked" },
  { id: "windowNamesEnabled", prop: "checked" },
  { id: "onExtensionUpdate", prop: "value" },
  { id: "experimental_fuzzySearch", prop: "checked" },
];

export function initUiPrefs(): void {
  initZoom();
  for (const { id, prop, parse, apply } of UI_FIELDS) {
    getElementById(id).addEventListener("change", async () => {
      const input = getElementById(id);
      const raw = input[prop];
      const value = parse ? parse(raw) : raw;
      apply?.(value, input);
      await saveUiPatch({ [id]: value });
    });
  }
}

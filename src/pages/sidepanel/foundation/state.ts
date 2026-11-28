// The panel's single mutable state, its types, and the small predicates derived
// from it alone that many features read.
import { featureEnabled } from "../../../app/core.ts";
import type {
  FocusHint,
  FeatureName,
  Features,
  KeepAliveTab,
  NavMode,
  ParkedWindow,
  ProtectionRule,
  TabName,
  Tag,
  TagPage,
  UiPrefs,
} from "../../../app/types.ts";
import { capabilities } from "../../../lib/platform/capabilities.ts";
import type { DerivedTabs, SortDir, WindowMaps, WindowMetaMap } from "../model/index.ts";

// every tab the panel holds comes from chrome.tabs.query/create — those always
// carry an id (only foreign-session tabs lack one), so ids flow into chrome.*
// calls and messages without a check at every use
export type PanelTab = chrome.tabs.Tab & { id: number };

type TabGroup = chrome.tabGroups.TabGroup;

// key of one list group: window id / tab-group id (numbers), title / domain /
// url (strings); the collapse sets also hold "tg:<id>" keys of nested tab-group runs
export type GroupKey = number | string;

// the single mutable state of the panel — see `state` below for the field notes
export interface PanelState {
  query: string;
  // filter/scope/sort stay `string` like the model's view types: they arrive
  // unvalidated from the DOM and storage
  filter: string; // FilterName
  scope: string; // ScopeName
  sort: string; // SortName
  sortDir: SortDir;
  ui: UiPrefs;
  rules: ProtectionRule[];
  keepAlive: KeepAliveTab[];
  keepAliveEnabled: boolean;
  tagPagesKeepFragment: boolean;
  showDisabledInPanel: boolean;
  features: Features;
  rawFeatures: Features;
  navMode: NavMode;
  allTabs: PanelTab[];
  derived: DerivedTabs;
  visible: PanelTab[];
  fullVisible: PanelTab[];
  collapsedGroups: Set<GroupKey>;
  searchCollapsedGroups: Set<GroupKey>;
  selected: Set<number>;
  cursor: number;
  cursorGroup: string | null; // the keyboard cursor on a group header (its data-group-key); then cursor is -1
  currentWindowId: number | null; // null until the first refresh() resolves
  panelWindowId: number | null; // the window this panel lives in (chrome.windows.getCurrent), read on the first refresh()
  focusHint: FocusHint | null; // shown as current instead of Chrome's focus record while it lives (model/focus-intent.ts)
  activeTabId: number | null; // active tab of the current window as of the last refresh()
  filterBeforeSearch: string | null; // the filter a search replaced by All (toolbar-events setQuery); null = the user's own choice is showing
  filterBeforeParked: string | null; // the filter the Parked scope replaced by All; back when a live scope is picked again
  filterBeforeAudio: string | null; // TAB_AUDIO: the filter showing when the audio chip was picked; back when the chip goes (render/data.ts)
  followCurrent: boolean;
  revealCurrent: boolean; // after the next render: the current row at the top of the list (reveal.ts "start")
  pendingScroll: number | null;
  windowMeta: WindowMetaMap;
  tabGroups: Map<number, TabGroup>;
  // PARKED_WINDOWS: in the Parked windows scope allTabs / tabGroups / windowMeta hold the
  // parked snapshot as synthetic rows (negative ids) — these keep the live ones for the
  // surfaces that must stay live there (quick launch, duplicates, move targets)
  liveTabs: PanelTab[];
  liveTabGroups: Map<number, TabGroup>;
  liveWindowMeta: WindowMetaMap;
  parked: ParkedWindow[];
  parkedTrashCount: number;
  // TAGS: the tag list, the tagged pages, the undo count and the Tags chip's ticked ids
  tags: Tag[];
  tagPages: TagPage[];
  tagFilter: Set<string>;
  tabNames: TabName[]; // TAB_NAMES: storage.local.tabNames — the custom names the rows show
  pendingUiWrites: Set<string>; // JSON of each ui object this panel wrote and has not seen echoed yet
  tabsById: Map<number, PanelTab>; // shown ∪ live tabs by id, rebuilt per refresh (ids never collide: parked rows are negative)
  liveWindowMaps: WindowMaps; // windowMaps over the live set, computed once per refresh (labels, menus, quick launch)
}

// the single mutable state of the panel — handlers write here, render reads
export const state: PanelState = {
  query: "",
  filter: "all",
  scope: "all-windows",
  sort: "recent",
  sortDir: "desc", // current sort's direction state (see SORT_DIRECTIONS)
  ui: {} as UiPrefs, // placeholder until init / refresh() assign the persisted prefs
  rules: [],
  keepAlive: [], // storage.local.keepAlive — marks the Alive view and row menu read
  keepAliveEnabled: false, // settings.keepAliveEnabled as of the last refresh()
  tagPagesKeepFragment: true, // settings.tagPagesKeepFragment as of the last refresh()
  showDisabledInPanel: true, // settings.showDisabledInPanel as of the last refresh(): off tags / paused marks struck through
  // placeholder until main.ts assigns the loaded flags right after its top-level await
  // (awaiting them here would queue main.ts's state read behind the fetch);
  // experimental-resolved copy, refreshed in refresh()
  features: {} as Features,
  // the flags exactly as loaded (before the experimental opt-in), static per load —
  // same placeholder-then-assign as `features`
  rawFeatures: {} as Features,
  navMode: "off", // "off" | "compact" | "traditional" — resolved in refresh()
  allTabs: [],
  derived: new Map(), // per-tab {host, haystack, protected} — rebuilt each refresh
  visible: [], // rows the user can interact with (excludes collapsed groups)
  fullVisible: [], // before collapsing — header counts + empty-state check
  collapsedGroups: new Set(), // group keys collapsed in a grouped sort (session only)
  // collapse state WITHIN a search: each search starts fully expanded (matches
  // must be visible), but groups can then be folded without touching the
  // pre-search collapse state — same split as searchScrollByFilter
  searchCollapsedGroups: new Set(),
  selected: new Set(),
  cursor: -1,
  cursorGroup: null,
  currentWindowId: null, // until the first refresh() resolves
  panelWindowId: null,
  // the window this or another panel asked Chrome to focus, or proved focused by a press in it
  // (ops/focus-ask.ts, input/live-updates.ts): Chrome's record lags on Linux workspace switches
  focusHint: null,
  activeTabId: null,
  // a row activated from the list: on the next event-driven re-render the minimal scroll
  // keeps it on screen (recent sort moves it to the top) without the list jumping under the click
  // Settings "Switch to the All filter": the search shows All, the end of the search brings this
  // back — the user never chose All, storage never saw it, and every panel of a shared view
  // ends the search on the same filter (T-0151)
  filterBeforeSearch: null,
  filterBeforeParked: null,
  filterBeforeAudio: null,
  followCurrent: false,
  // the active tab changed outside the panel (keyboard history command, Ctrl+Tab), the panel
  // opened, or the view changed (filter / scope / sort): the current row — with its Split or
  // group header — goes to the top of the list, as far as the scroll range allows
  revealCurrent: false,
  pendingScroll: null, // scrollTop to apply after the next render (filter/search switches)
  windowMeta: new Map(), // windowId → { name, color } from windowProfiles (WINDOW_NAMES)
  tabGroups: new Map(), // groupId → { title, color, collapsed } from chrome.tabGroups
  liveTabs: [],
  liveTabGroups: new Map(),
  liveWindowMeta: new Map(),
  parked: [], // storage.local.parkedWindows
  parkedTrashCount: 0, // forgotten parked windows waiting in parkedTrash
  tags: [], // storage.local.tags
  tagPages: [], // storage.local.tagPages
  tabNames: [],
  tagFilter: new Set(), // session only: the ticked tags of the Tags chip (empty = any tagged tab)
  pendingUiWrites: new Set(),
  tabsById: new Map(),
  liveWindowMaps: { indexes: new Map(), dotColors: new Map(), names: new Map() },
};

// TAB_GROUPS flag + API present (permission granted, Chrome supports it)
export function tabGroupsActive(): boolean {
  return featureEnabled(state.features, "TAB_GROUPS") && capabilities.tabGroups;
}

// nested tab-group sub-headers make sense only while the list mirrors the
// real strip — grouped tabs are contiguous runs there
export function nestedTabGroupsActive(): boolean {
  return tabGroupsActive() && (state.ui.groupByWindowTabsOrder ?? "same-as-window") === "same-as-window";
}

// WINDOW_NAMES resolved flag + user toggle — every naming surface gates on this
export function namesActive(): boolean {
  return featureEnabled(state.features, "WINDOW_NAMES") && (state.ui.windowNamesEnabled ?? true);
}

// KEEP_ALIVE resolved flag + the options checkbox — row menu item and Alive view gate on this
export function keepAliveActive(): boolean {
  return featureEnabled(state.features, "KEEP_ALIVE") && state.keepAliveEnabled;
}

// window pinning rides the names feature but has its own kill switch
// the Duplicates view of the quick launch
export function duplicatesActive(): boolean {
  return featureEnabled(state.features, "DUPLICATES");
}

export function pinActive(): boolean {
  return namesActive() && featureEnabled(state.features, "WINDOW_PIN");
}

// PARKED_WINDOWS resolved flag — Park window… items, the Parked windows scope, the Settings checkbox
export function parkedActive(): boolean {
  return featureEnabled(state.features, "PARKED_WINDOWS");
}

// TAGS resolved flag — Tag URL ▸ in the row menu, the Tags chip, the badges, the quick launch view
export function tagsActive(): boolean {
  return featureEnabled(state.features, "TAGS");
}

// TAB_AUDIO resolved flag — the row's 🔊 / 🔇 as a mute toggle, Mute / Unmute in the row menu, the
// 🔊 filter chip and the :audio search token
export function audioActive(): boolean {
  return featureEnabled(state.features, "TAB_AUDIO");
}

// TAB_NAMES: custom names in place of tab titles (the row menu's Rename tab…, Settings → Tab names)
export function tabNamesActive(): boolean {
  return featureEnabled(state.features, "TAB_NAMES");
}

// SPLIT_VIEW resolved flag — the row menu's Split view / Unsplit items
export function splitActive(): boolean {
  return featureEnabled(state.features, "SPLIT_VIEW");
}

// the list shows parked snapshots instead of live tabs
export function parkedScope(): boolean {
  return parkedActive() && state.scope === "parked-windows";
}

// every row id an action may name: the shown set (the parked snapshot in the Parked scope) plus
// the live tabs the quick launch still offers there; outside that scope the two are one list.
// Id spaces never collide — parked rows are negative, live ids positive
export function actionableTabs(): PanelTab[] {
  return parkedScope() ? [...state.allTabs, ...state.liveTabs] : state.allTabs;
}

// the one id → tab lookup (a shown row or a live tab), no scan per call
export function tabById(tabId: number): PanelTab | undefined {
  return state.tabsById.get(tabId);
}

// sorts that only exist while their feature flag is on (option hidden + a
// stored preference falls back to the window grouping)
export const FLAG_GATED_SORTS: Record<string, FeatureName> = {
  "group-tabgroup": "TAB_GROUPS",
  "group-title": "GROUP_BY_TITLE",
  "group-domain": "GROUP_BY_DOMAIN",
  "group-url": "GROUP_BY_URL",
  "group-tag": "TAGS",
};

// flag-gated sort selected while its flag is off: fall back to the window
// grouping for display — the stored preference is not rewritten
export function effectiveSort(): string {
  const flag = FLAG_GATED_SORTS[state.sort];
  if (flag && !featureEnabled(state.features, flag)) {
    return "window";
  }
  return state.sort;
}

// the collapse set in effect: searches get their own (fresh per search)
export function activeCollapsedSet(): Set<GroupKey> {
  return state.query ? state.searchCollapsedGroups : state.collapsedGroups;
}

// in-window reorder only makes sense while the list mirrors the real tab
// strip: Group by window with the "Same as window" tab order
export function reorderActive(): boolean {
  return effectiveSort() === "window" && (state.ui.groupByWindowTabsOrder ?? "same-as-window") === "same-as-window";
}

// The group lines the keyboard cursor stops on: the header of any grouping and the tab-group line
// inside a window's rows (a split pair's line has nothing to fold or tick, so it is none).
export const HEADER_STOPS = ".group-header, .tabgroup-header:not(.split-header)";
// the one of them under the cursor (state.cursorGroup names it by its data-group-key)
export const CURSOR_HEADER = ".group-header.cursor, .tabgroup-header.cursor";

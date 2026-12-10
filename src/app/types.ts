// Shared domain types for the app modules, service worker and pages.
// Types only — nothing here exists at runtime.

import type { ToolbarIconColor } from "./toolbar-icon.ts";

// ---------- persisted state (chrome.storage.local) ----------

export interface Settings {
  autoSnoozeEnabled: boolean;
  inactivityMinutes: number;
  checkIntervalMinutes: number;
  excludePinned: boolean;
  excludeAudible: boolean;
  minAwakePerWindow: number;
  // keep-it-alive: periodic reload of marked pages (KEEP_ALIVE flag)
  keepAliveEnabled: boolean;
  keepAliveMinutes: number; // default reload interval; an entry's own `minutes` overrides it
  askBeforePark: boolean; // PARKED_WINDOWS: confirm "Park window…" (the dialog's "Don't ask again" clears it)
  tagPagesKeepFragment: boolean; // TAGS: a tagged page keeps its #fragment (hash-routed pages are one page per route)
  showDisabledInPanel: boolean; // the side panel shows disabled tags and paused keep-alive marks struck through instead of hiding them
  snoozeOnStartupSeconds: number; // SNOOZE_ON_STARTUP: one "Snooze inactive tabs now" pass this long after a browser start; 0 = never
}

// one keep-it-alive mark (storage.local.keepAlive[]): keyed by page url without
// the fragment — tab ids do not survive a browser restart, the address does
export interface KeepAliveTab {
  url: string; // a pattern (tag-patterns.ts vocabulary): an address, a host and its subdomains, or a * glob
  title: string;
  minutes: number; // settings.keepAliveMinutes as it was when marked; editable per mark
  paused?: boolean; // absent = reloads run; the mark stays listed either way
  reloadAll?: boolean; // absent = one tab per reload (pinned first, else first found); true = every open tab on the page
  nextReload: number; // ms timestamp the sweep compares against
  expiresAt?: number; // a temporary mark: ignored from this time on and dropped by the expiry sweep; absent = permanent
}

// one undoable removal from a list (keep-alive marks, protection rules): Settings → Restore
// pops the newest; the stack is capped, never expires — src/app/removal-trash.ts
export interface Removal<T> {
  at: number; // ms timestamp of the removal
  items: T[];
}
export type KeepAliveRemoval = Removal<KeepAliveTab>;

// ---------- tags (storage.local.tags[] + tagPages[]) ----------
// A tag is a colored label; a tagged-page entry carries tag ids. Keyed by page address
// (tagPageKey) — like keep-alive, so a tag survives a restart and covers every tab on that
// page, parked copies included — with its #fragment when settings.tagPagesKeepFragment says so
// (then the entry is exact; one without a # covers every fragment) — or by a site / glob
// pattern (tagPagePatternFromInput) that covers every page under it.

export interface Tag {
  id: string;
  name: string; // unique, case-insensitive (tagNameError)
  color: string; // a chrome.tabGroups color name (TAG_COLORS); unknown reads grey
  disabled?: boolean; // absent = on; off = kept with its pages in Settings, invisible everywhere else
}

export interface TagPage {
  url: string; // tagPageKey of the page, a host, *.host, or an address with * (matchesTagPage)
  tagIds: string[]; // may be empty: a Settings rule keeps its row after its last tag is taken off
  disabled?: boolean; // absent = on; off = kept in Settings, covers no tab until switched on
}

// Settings → Tags header sort: a view order every tag list follows (dropdowns, pickers, quick
// launch); the stored list order stays what drag changes. Absent = stored order
export type TagSortKey = "color" | "name" | "pages";
export interface TagSort {
  key: TagSortKey;
  dir: "asc" | "desc";
}

// Settings → Tagged pages header sort: by address, by first tag (as the chips show it) or by
// open-tab count; the stored order (the order entries were added) is the default. Only the table follows it
export type TagPageSortKey = "url" | "tags" | "tabs";
export interface TagPageSort {
  key: TagPageSortKey;
  dir: "asc" | "desc";
}

// Settings → Tags → "Tags order in pickers": how every tag list the user picks from is ordered
// (the Tag URL… checklist, the Tags ▾ picker, the quick launch view, the page menu, the Add-page dropdown)
export type TagPickOrder = "stored" | "name" | "used" | "table";

// one undoable tag removal: whole tags (and the page ids they took with them) or whole pages
export interface TagRemoval {
  tags: Tag[];
  pages: TagPage[];
}

// ---------- custom tab names (storage.local.tabNames[]) ----------
// A rule names the tabs its pattern covers (tag-patterns vocabulary): the side panel shows the
// name in place of the tab's title (the browser's own tab strip cannot be renamed without a
// content script). The first enabled rule in stored order wins — Settings drag order matters.
export interface TabName {
  id: string;
  pattern: string; // a page address, a host, *.host or a * glob (matchesTagPage)
  name: string;
  createdAt: number;
  disabled?: boolean; // absent = on; off = kept in Settings, names nothing until switched on
}

// ---------- parked windows (storage.local.parkedWindows[]) ----------
// A parked window is a closed window kept as data: its tabs in strip order, its tab
// groups and its identity (name / color / pin), enough to rebuild it. Tabs carry no ids —
// only addresses survive a close.

export interface ParkedTab {
  url: string;
  title: string;
  pinned?: boolean; // absent = not pinned
  active?: boolean; // absent = not the window's active tab
  group?: number; // index into ParkedWindow.groups; absent = ungrouped
}

export interface ParkedGroup {
  title: string;
  color: string; // chrome.tabGroups color name
  collapsed?: boolean; // absent = expanded
}

export interface ParkedWindow {
  id: string; // our own id — the chrome window id dies with the window
  parkedAt: number; // ms timestamp
  name?: string; // custom window name as it was (WINDOW_NAMES)
  color?: string;
  pinnedWindow?: boolean;
  tabs: ParkedTab[];
  groups: ParkedGroup[];
}

// "host"  → exact hostname match, e.g. "mail.google.com"
// "domain"→ "*.github.com" matches github.com and any subdomain
// "url"   → one exact address, e.g. "https://app.example.com/board?id=1"
export interface ProtectionRule {
  id: string;
  type: "host" | "domain" | "url";
  pattern: string;
  createdAt: number;
  disabled?: boolean; // absent = on; off = kept in Settings, protects nothing until switched on (the panel strikes its badge through)
  expiresAt?: number; // a temporary rule: ignored from this time on and dropped by the expiry sweep; absent = permanent
}

// legacy installs stored true/false instead of the mode name
export type HistoryNav = "disabled" | "traditional" | "compact" | boolean;

// mode actually in effect after feature flags are applied (see resolveNavMode)
export type NavMode = "off" | "traditional" | "compact";

export interface UiPrefs {
  defaultFilter: string;
  scope: string;
  sort: string;
  quickLaunchGroupOrder: string[];
  groupByWindowTabsOrder: "recent" | "same-as-window" | "title-asc" | "title-desc";
  sortDirMode: "default" | "remember";
  sortDirections: Record<string, string>;
  fontSize: number;
  density: "comfortable" | "compact";
  theme: "auto" | "light" | "dark";
  historyNav: HistoryNav;
  searchEmptyFilter: "keep" | "all";
  searchHistoryLimit: number; // SEARCH_HISTORY: how many searches the panel remembers (0–1000); 0 = none, and none are kept
  hideUpdateBanner: boolean;
  windowNamesEnabled: boolean;
  onExtensionUpdate: "auto" | "banner" | "none";
  panelView: "shared" | "independent"; // do open side panels follow a filter / scope / sort change made elsewhere
  showExperimental: boolean;
  // not in DEFAULTS: experimental_-prefixed opt-out, read as true when absent (FUZZY_SEARCH)
  experimental_fuzzySearch?: boolean;
  tagSort?: TagSort; // not in DEFAULTS: absent = no table sort (the stored tag order)
  tagPageSort?: TagPageSort; // not in DEFAULTS: absent = the tagged-pages table in stored order
  tagPickOrder: TagPickOrder;
  toolbarIcon?: ToolbarIconColor; // not in DEFAULTS: absent = the build's own icon (resolveToolbarIconColor)
}

// shape returned by loadState() and of DEFAULTS
export interface AppState {
  schemaVersion: number;
  settings: Settings;
  protectionRules: ProtectionRule[];
  ui: UiPrefs;
}

// ---------- storage schemas: every key the extension keeps, per area ----------

// chrome.storage.local — see createStorage() in lib/storage.ts, instances in app/storage.ts
export interface LocalStorageSchema {
  schemaVersion: number;
  // settings / ui may lack keys added after they were written — loadState() merges DEFAULTS in
  settings: Partial<Settings>;
  protectionRules: ProtectionRule[];
  protectionTrash: Removal<ProtectionRule>[];
  ui: Partial<UiPrefs>;
  keepAlive: KeepAliveTab[];
  keepAliveTrash: KeepAliveRemoval[];
  parkedWindows: ParkedWindow[];
  parkedTrash: Removal<ParkedWindow>[]; // forgotten parked windows, newest last — Restore last removal
  tags: Tag[];
  tagPages: TagPage[];
  tagTrash: Removal<TagRemoval>[]; // removed tags / tagged pages, newest last — Restore last removal
  tabNames: TabName[];
  tabNamesTrash: Removal<TabName>[]; // removed name rules, newest last — Restore last removal
  searchHistory: string[]; // SEARCH_HISTORY: the side panel's searches, newest first (app/search-history.ts)
  windowProfiles: WindowProfiles;
  tabHistory: TabHistory;
  perfMetrics: PerfMetrics;
  perfSnapshots: PerfSnapshot[];
  // version of a pending extension update (runtime.onUpdateAvailable), and the one the user dismissed
  updateAvailable: string;
  dismissedUpdate: string;
}

// chrome.storage.session — wiped by Chrome on browser restart
export interface SessionStorageSchema {
  wakeTimes: WakeTimes;
  windowSessionMap: WindowSessionMap;
  // when this browser session's worker first built the window map — a profile written after
  // it belongs to a window of this session (see refreshWindowProfiles)
  identitySessionStart: number;
  // the search text of the shared view (ui.panelView): a session thing, not a preference — a new
  // panel in the same browser session opens with it, a browser start begins clean
  sharedSearch: string;
  sharedTagFilter: string[]; // the Tags chip's ticked tag ids of the shared view, the same way
  // the window a panel last asked Chrome to focus (or proved focused by a press in it): every
  // panel shows it as current while Chrome's own focus record may lag (see model/focus-intent.ts)
  focusHint: FocusHint;
}

export interface FocusHint {
  windowId: number;
  at: number; // Date.now() of the ask
}

// ---------- feature flags (features.json at extension root) ----------

export type FeatureName = keyof typeof import("../../features.json");

export interface FeatureFlag {
  enabled: boolean;
  experimental?: boolean;
}

// partial: a failed features.json fetch yields {} and unknown flags read as disabled
export type Features = Partial<Record<FeatureName, FeatureFlag>>;

// ---------- tabs (structural subsets of chrome.tabs.Tab the pure logic reads) ----------

export type SnoozeTab = Pick<
  chrome.tabs.Tab,
  "id" | "windowId" | "active" | "discarded" | "status" | "pinned" | "audible" | "url" | "lastAccessed" | "splitViewId"
>;

export type SearchableTab = Pick<chrome.tabs.Tab, "title" | "url">;

export type FingerprintTab = Pick<chrome.tabs.Tab, "url" | "pinned">;

// tabId → ms timestamp of a manual wake (storage.session.wakeTimes)
export type WakeTimes = Record<number, number>;

// ---------- tab activation history ----------

export interface TabHistory {
  stack: number[];
  cursor: number;
}

// ---------- performance metrics ----------

export interface PerfMetric {
  count: number;
  avg: number;
  min: number;
  max: number;
  last: number;
}

export type PerfMetrics = Record<string, PerfMetric>;

// storage.local.perfSnapshots[]: metrics frozen at a point in time (options page)
export interface PerfSnapshot {
  at: number;
  metrics: PerfMetrics;
}

// ---------- window identity ----------

export interface WindowBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

// content signature of one window, see buildFingerprint()
export interface WindowFingerprint {
  pinned: string[];
  urls: string[];
  tabCount: number;
  bounds: WindowBounds | null;
  updatedAt: number;
}

// storage.local.windowProfiles[logicalId]: last fingerprint + per-window flags.
// Fingerprint fields are optional — stored data is read defensively.
export interface WindowProfile extends Partial<WindowFingerprint> {
  chromeWindowId?: number;
  panelOpen?: boolean;
  name?: string;
  color?: string;
  pinnedWindow?: boolean; // "pinnedWindow", not "pinned" — the fingerprint already owns that key
}

// storage.local.windowProfiles: logicalId → profile
export type WindowProfiles = Record<string, WindowProfile>;

// storage.session.windowSessionMap: chromeWindowId → logicalId
export type WindowSessionMap = Record<number, string>;

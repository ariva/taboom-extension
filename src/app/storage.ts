import { moveItemTo } from "../lib/list.ts";
import { createStorage } from "../lib/storage.ts";
import { DEFAULTS } from "./core.ts";
import {
  keepAliveEntry,
  nextReloadAt,
  restoreKeepAliveRemoval,
  setKeepAlivePaused,
  unmarkKeepAlive,
} from "./keep-alive.ts";
import {
  addParkedTabs,
  removeParkedTabs,
  removeParkedTabsByUrl,
  removeParkedWindow,
  removedParkedSlice,
  renameParkedGroup,
  renameParkedWindow,
  restoreParkedRemoval,
} from "./parked.ts";
import { restoreRuleRemoval } from "./protection-rules.ts";
import { recordRemoval } from "./removal-trash.ts";
import { restoreTabNameRemoval } from "./tab-names.ts";
import {
  createTag,
  moveTagTo,
  newTagId,
  recolorTag,
  removeTagPages,
  removeTags,
  renameTag,
  renameTagPage,
  restoreTagRemoval,
  setPageEnabled,
  setPageTags,
  setTagEnabled,
  togglePageTags,
} from "./tags.ts";
import type {
  AppState,
  Features,
  KeepAliveTab,
  LocalStorageSchema,
  ParkedTab,
  ParkedWindow,
  ProtectionRule,
  SessionStorageSchema,
  Tag,
  TabName,
  TagPage,
  TagRemoval,
} from "./types.ts";

// the only doors to chrome.storage — keys and value types come from the schemas
export const localStore = createStorage<LocalStorageSchema>("local");
export const sessionStore = createStorage<SessionStorageSchema>("session");

// features.json at extension root is the single source of truth — flip flags
// there while developing, then reload. Pass a features object to skip the fetch.
// A failed fetch (hectic startup, the files swapped under an update) rejects: the
// caller decides what fail-closed means — a page boots with {} (every flag off until
// its next load), the worker answers {} for that one call and fetches again next time.
export async function loadFeatures(testFeatures?: Features): Promise<Features> {
  if (testFeatures) {
    return testFeatures;
  }
  const response = await fetch(chrome.runtime.getURL("features.json"));
  return await response.json();
}

// One targeted read of the state keys with defaults merged in — not get(null),
// which would also deserialize perfMetrics/perfSnapshots/tabHistory every call.
// Add migrateState() dispatch here when schemaVersion 2 exists.
export async function loadState(): Promise<AppState> {
  const raw = await localStore.get(["settings", "protectionRules", "ui"]);
  return {
    schemaVersion: 1,
    settings: { ...DEFAULTS.settings, ...(raw.settings ?? {}) },
    protectionRules: raw.protectionRules ?? [],
    ui: { ...DEFAULTS.ui, ...(raw.ui ?? {}) },
  };
}

export async function saveState(patch: Partial<AppState>): Promise<void> {
  await localStore.set(patch);
}

// Pause / resume the marks behind these pages (options row checkbox, side panel row
// menu). Either way the schedule restarts from now. False when nothing changed.
export async function pauseKeepAlive(urls: (string | undefined)[], paused: boolean): Promise<boolean> {
  const { keepAlive = [] } = await localStore.get("keepAlive");
  const now = Date.now();
  let next: typeof keepAlive | undefined;
  for (const url of urls) {
    const entry = keepAliveEntry(next ?? keepAlive, url);
    if (entry) {
      next = setKeepAlivePaused(next ?? keepAlive, entry.url, paused, nextReloadAt(entry.minutes, now)) ?? next;
    }
  }
  if (!next) {
    return false;
  }
  await localStore.set({ keepAlive: next });
  return true;
}

// the one door for dropping marks: what leaves the list lands in the trash, so
// Settings → Restore can undo any removal (row, menu, worker, Clear all), newest first
async function writeRemoval(next: (keepAlive: KeepAliveTab[]) => KeepAliveTab[] | undefined): Promise<boolean> {
  const { keepAlive = [], keepAliveTrash = [] } = await localStore.get(["keepAlive", "keepAliveTrash"]);
  const remaining = next(keepAlive);
  if (!remaining) {
    return false;
  }
  const removed = keepAlive.filter((entry) => !remaining.includes(entry));
  await localStore.set({
    keepAlive: remaining,
    keepAliveTrash: recordRemoval(keepAliveTrash, removed, Date.now()),
  });
  return true;
}

// Drop the marks behind these pages (options Remove, side panel menus, worker unmark). False when none matched.
export function removeKeepAlive(urls: (string | undefined)[]): Promise<boolean> {
  return writeRemoval((keepAlive) => unmarkKeepAlive(keepAlive, urls));
}

// Settings → Keep Tabs Alive: the row edits (interval, tabs, address) and Add — applied to the
// stored list, so a sweep re-arm or a mark made elsewhere between the render and the edit survives.
// False when the edit changed nothing.
export async function editKeepAlive(edit: (list: KeepAliveTab[]) => KeepAliveTab[] | undefined): Promise<boolean> {
  const { keepAlive = [] } = await localStore.get("keepAlive");
  const next = edit(keepAlive);
  if (!next) {
    return false;
  }
  await localStore.set({ keepAlive: next });
  return true;
}

// Settings → Delete restore data: every undo stack at once (parked windows / groups / tabs included)
export function clearRemovalTrash(): Promise<void> {
  return localStore.set({ keepAliveTrash: [], protectionTrash: [], parkedTrash: [], tagTrash: [], tabNamesTrash: [] });
}

// Options "Clear all". False when the list was already empty.
export function clearKeepAlive(): Promise<boolean> {
  return writeRemoval((keepAlive) => (keepAlive.length === 0 ? undefined : []));
}

// Options "Restore last removal". False when the trash is empty.
export async function restoreKeepAlive(): Promise<boolean> {
  const { keepAlive = [], keepAliveTrash = [] } = await localStore.get(["keepAlive", "keepAliveTrash"]);
  const restored = restoreKeepAliveRemoval(keepAlive, keepAliveTrash, Date.now());
  if (!restored) {
    return false;
  }
  await localStore.set(restored);
  return true;
}

// The one door for dropping protection rules (chip ✕, Clear all, menu "Remove site
// protection", panel Unprotect): what leaves the list lands in the trash for Settings →
// Restore. Resolves to the rules now in force so the worker can reapply tab flags.
// Every protectionRules write in a context runs through one chain: the context menu toggle
// and a panel message land in the worker together, both read the list, the second write drops
// the first rule. Chains are per context — a Settings write racing the worker is still
// last-writer-wins (chrome.storage has no transactions), the window is a storage round trip.
let ruleChain: Promise<unknown> = Promise.resolve();
function queuedRules<T>(work: () => Promise<T>): Promise<T> {
  const run = ruleChain.then(work);
  ruleChain = run.catch(() => {}); // one failure must not jam the queue
  return run;
}

// Add / replace rules (worker protect paths, Settings Add row and chip edit). `edit` returns the
// new list or undefined for no change; an equal list (same rules, same order) is not written.
// Resolves with the list as stored afterwards.
export function editProtectionRules(
  edit: (rules: ProtectionRule[]) => ProtectionRule[] | undefined,
): Promise<ProtectionRule[]> {
  return queuedRules(async () => {
    const { protectionRules = [] } = await localStore.get("protectionRules");
    const next = edit(protectionRules);
    if (
      !next ||
      (next.length === protectionRules.length && next.every((rule, index) => rule === protectionRules[index]))
    ) {
      return protectionRules;
    }
    await localStore.set({ protectionRules: next });
    return next;
  });
}

export function dropProtectionRules(keep: (rules: ProtectionRule[]) => ProtectionRule[]): Promise<ProtectionRule[]> {
  return queuedRules(async () => {
    const { protectionRules = [], protectionTrash = [] } = await localStore.get(["protectionRules", "protectionTrash"]);
    const remaining = keep(protectionRules);
    const removed = protectionRules.filter((rule) => !remaining.includes(rule));
    if (removed.length === 0) {
      return protectionRules;
    }
    await localStore.set({
      protectionRules: remaining,
      protectionTrash: recordRemoval(protectionTrash, removed, Date.now()),
    });
    return remaining;
  });
}

// Options "Restore last removal" (Protected Sites). False when the trash is empty.
export function restoreProtectionRules(): Promise<boolean> {
  return queuedRules(restoreProtectionRulesNow);
}

async function restoreProtectionRulesNow(): Promise<boolean> {
  const { protectionRules = [], protectionTrash = [] } = await localStore.get(["protectionRules", "protectionTrash"]);
  const restored = restoreRuleRemoval(protectionRules, protectionTrash);
  if (!restored) {
    return false;
  }
  await localStore.set(restored);
  return true;
}

// ---------- remembered searches: the only writer of storage.local.searchHistory ----------

// The panel's record / remove / clear and Settings' trim all go through here with a pure edit
// (app/search-history.ts). False when the edit changes nothing: no write, no storage event
export async function editSearchHistory(edit: (list: string[]) => string[] | undefined): Promise<boolean> {
  const { searchHistory = [] } = await localStore.get("searchHistory");
  const next = edit(searchHistory);
  if (!next) {
    return false;
  }
  await localStore.set({ searchHistory: next });
  return true;
}

// ---------- custom tab names: the only writers of storage.local.tabNames ----------

// the row menu's Rename tab and the Settings row edits / Add / drag. False when nothing changed
export async function editTabNames(edit: (list: TabName[]) => TabName[] | undefined): Promise<boolean> {
  const { tabNames = [] } = await localStore.get("tabNames");
  const next = edit(tabNames);
  if (!next) {
    return false;
  }
  await localStore.set({ tabNames: next });
  return true;
}

// the one door for dropping name rules (a row's Remove, Remove all, a blank rename): what leaves
// lands in the trash for Settings → Restore. False when nothing left
export async function dropTabNames(keep: (list: TabName[]) => TabName[]): Promise<boolean> {
  const { tabNames = [], tabNamesTrash = [] } = await localStore.get(["tabNames", "tabNamesTrash"]);
  const remaining = keep(tabNames);
  const removed = tabNames.filter((rule) => !remaining.includes(rule));
  if (removed.length === 0) {
    return false;
  }
  await localStore.set({ tabNames: remaining, tabNamesTrash: recordRemoval(tabNamesTrash, removed, Date.now()) });
  return true;
}

// Options "Restore last removal" (Tab names). False when the trash is empty.
export async function restoreTabNames(): Promise<boolean> {
  const { tabNames = [], tabNamesTrash = [] } = await localStore.get(["tabNames", "tabNamesTrash"]);
  const restored = restoreTabNameRemoval(tabNames, tabNamesTrash);
  if (!restored) {
    return false;
  }
  await localStore.set(restored);
  return true;
}

// ---------- parked windows: the only writers of storage.local.parkedWindows ----------

// a new parked window — the worker's park step (after the snapshot, before the window closes) and
// the panel's Park tab ▸ New parked window… (before the tabs close)
export async function addParkedWindow(parked: ParkedWindow): Promise<void> {
  const { parkedWindows = [] } = await localStore.get("parkedWindows");
  await localStore.set({ parkedWindows: [...parkedWindows, parked] });
}

// one read-edit-write for every list edit; false when the edit changed nothing
async function editParked(edit: (list: ParkedWindow[]) => ParkedWindow[] | undefined): Promise<boolean> {
  const { parkedWindows = [] } = await localStore.get("parkedWindows");
  const next = edit(parkedWindows);
  if (!next) {
    return false;
  }
  await localStore.set({ parkedWindows: next });
  return true;
}

export function renameParkedGroupTitle(id: string, groupIndex: number, title: string): Promise<boolean> {
  return editParked((list) => renameParkedGroup(list, id, groupIndex, title));
}

export function renameParkedWindowName(id: string, name: string): Promise<boolean> {
  return editParked((list) => renameParkedWindow(list, id, name));
}

// live tabs moved into a parked window (Park tab ▸) — written before they close
export function appendParkedTabs(id: string, tabs: ParkedTab[]): Promise<boolean> {
  return editParked((list) => addParkedTabs(list, id, tabs));
}

// tabs moved into a live window (or forgotten one by one) leave the snapshot — not a removal, no trash
export function dropParkedTabsByUrl(id: string, urls: string[]): Promise<boolean> {
  return editParked((list) => removeParkedTabsByUrl(list, id, urls));
}

// Remove parked tab / group: the removed slice lands in the trash as its own entry, so Restore
// last removed can put it back into its window. False when nothing matched.
export async function removeParkedTabsToTrash(id: string, indexes: number[]): Promise<boolean> {
  const { parkedWindows = [], parkedTrash = [] } = await localStore.get(["parkedWindows", "parkedTrash"]);
  const parked = parkedWindows.find((entry) => entry.id === id);
  const slice = parked ? removedParkedSlice(parked, indexes) : undefined;
  const remaining = slice ? removeParkedTabs(parkedWindows, id, indexes) : undefined;
  if (!slice || !remaining) {
    return false;
  }
  await localStore.set({ parkedWindows: remaining, parkedTrash: recordRemoval(parkedTrash, [slice], Date.now()) });
  return true;
}

// Remove parked window: the one door that drops one on purpose — it lands in the trash for Undo remove
export async function forgetParkedWindow(id: string): Promise<boolean> {
  const { parkedWindows = [], parkedTrash = [] } = await localStore.get(["parkedWindows", "parkedTrash"]);
  const remaining = removeParkedWindow(parkedWindows, id);
  if (!remaining) {
    return false;
  }
  const removed = parkedWindows.filter((parked) => !remaining.includes(parked));
  await localStore.set({ parkedWindows: remaining, parkedTrash: recordRemoval(parkedTrash, removed, Date.now()) });
  return true;
}

export async function restoreParkedWindows(): Promise<boolean> {
  const { parkedWindows = [], parkedTrash = [] } = await localStore.get(["parkedWindows", "parkedTrash"]);
  const restored = restoreParkedRemoval(parkedWindows, parkedTrash);
  if (!restored) {
    return false;
  }
  await localStore.set(restored);
  return true;
}

// ---------- tags: the only writers of storage.local.tags / tagPages ----------

// the created tag (the row menu applies it at once), undefined when the name is taken / invalid
export async function addTag(name: string, color: string): Promise<Tag | undefined> {
  const { tags = [] } = await localStore.get("tags");
  const made = createTag(tags, name, color, newTagId());
  if (!made) {
    return undefined;
  }
  await localStore.set({ tags: made.tags });
  return made.tag;
}

// rename / recolor / switch on or off; false when nothing changed (same value, unknown id, name clash)
export async function editTag(
  id: string,
  patch: { name?: string; color?: string; enabled?: boolean },
): Promise<boolean> {
  const { tags = [] } = await localStore.get("tags");
  let next: Tag[] | undefined;
  if (patch.name !== undefined) {
    next = renameTag(tags, id, patch.name);
  }
  if (patch.color !== undefined) {
    next = recolorTag(next ?? tags, id, patch.color) ?? next;
  }
  if (patch.enabled !== undefined) {
    next = setTagEnabled(next ?? tags, id, patch.enabled) ?? next;
  }
  if (!next) {
    return false;
  }
  await localStore.set({ tags: next });
  return true;
}

// Settings drag reorder; false when the drop changes nothing
export async function reorderTags(draggedId: string, targetId: string): Promise<boolean> {
  const { tags = [] } = await localStore.get("tags");
  const next = moveTagTo(tags, draggedId, targetId);
  if (!next) {
    return false;
  }
  await localStore.set({ tags: next });
  return true;
}

// Settings drag reorder of the tagged page rules (display order: the # column); false when the drop changes nothing
export function reorderTagPages(draggedUrl: string, targetUrl: string): Promise<boolean> {
  return editPages((pages) => moveItemTo(pages, (page) => page.url, draggedUrl, targetUrl));
}

async function editPages(edit: (pages: TagPage[]) => TagPage[] | undefined): Promise<boolean> {
  const { tagPages = [] } = await localStore.get("tagPages");
  const next = edit(tagPages);
  if (!next) {
    return false;
  }
  await localStore.set({ tagPages: next });
  return true;
}

// row menu / page context menu: one tag on or off over these pages
export function toggleTagOnPages(urls: string[], tagId: string, on: boolean): Promise<boolean> {
  return editPages((pages) => togglePageTags(pages, urls, tagId, on));
}

// Settings → Tagged pages: a page's whole tag set (empty keeps the rule without tags; Remove drops it)
export function setPageTagIds(url: string, tagIds: string[]): Promise<boolean> {
  return editPages((pages) => setPageTags(pages, url, tagIds));
}

// Settings → Tagged pages: one tag on or off the page's STORED set (the chip ✕, the picker tick) —
// a tag added from the panel between the render and the click survives; an emptied entry stays
// (togglePageTags drops it, which is the menus' rule, not this card's)
export function setPageTag(url: string, tagId: string, on: boolean): Promise<boolean> {
  return editPages((pages) => {
    const current = pages.find((page) => page.url === url)?.tagIds ?? [];
    const next = on ? (current.includes(tagId) ? current : [...current, tagId]) : current.filter((id) => id !== tagId);
    return setPageTags(pages, url, next);
  });
}

// Settings → Tagged pages: the address edit, one write (tags and switch travel with the entry)
export function renameStoredTagPage(from: string, to: string): Promise<boolean> {
  return editPages((pages) => renameTagPage(pages, from, to));
}

// Settings → Tagged pages: the entry's on / off switch; false when nothing changed
export function editTagPage(url: string, patch: { enabled: boolean }): Promise<boolean> {
  return editPages((pages) => setPageEnabled(pages, url, patch.enabled));
}

// the one door for dropping tags or tagged pages: what leaves lands in the trash for Undo / Restore
async function writeTagRemoval(
  next: (tags: Tag[], pages: TagPage[]) => { tags: Tag[]; pages: TagPage[]; removed: TagRemoval } | undefined,
): Promise<boolean> {
  const { tags = [], tagPages = [], tagTrash = [] } = await localStore.get(["tags", "tagPages", "tagTrash"]);
  const result = next(tags, tagPages);
  if (!result) {
    return false;
  }
  await localStore.set({
    tags: result.tags,
    tagPages: result.pages,
    tagTrash: recordRemoval(tagTrash, [result.removed], Date.now()),
  });
  return true;
}

export function removeTagsToTrash(ids: string[]): Promise<boolean> {
  return writeTagRemoval((tags, pages) => removeTags(tags, pages, ids));
}

export function removeTagPagesToTrash(urls: string[]): Promise<boolean> {
  return writeTagRemoval((tags, pages) => {
    const removed = removeTagPages(pages, urls);
    return removed ? { tags, ...removed } : undefined;
  });
}

// Settings "Remove all tags": tags and pages go together as one undoable action
export function clearTags(): Promise<boolean> {
  return writeTagRemoval((tags, pages) =>
    tags.length === 0 && pages.length === 0 ? undefined : { tags: [], pages: [], removed: { tags, pages } },
  );
}

export async function restoreTags(): Promise<boolean> {
  const { tags = [], tagPages = [], tagTrash = [] } = await localStore.get(["tags", "tagPages", "tagTrash"]);
  const restored = restoreTagRemoval(tags, tagPages, tagTrash);
  if (!restored) {
    return false;
  }
  await localStore.set(restored);
  return true;
}

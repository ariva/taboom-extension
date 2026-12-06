// Context menus of the tab list: row menu, tab-group menu, window header menu, and the
// item builders they share with the windows popover's menus.
import { isUrlRule, protectingRules } from "../../../app/core.ts";
import { EXPIRY_CHOICES } from "../../../app/expiry.ts";
import type { RuleKind } from "../../../app/protection-rules.ts";
import { pluralize } from "../../../app/plural.ts";
import { keepAliveEntries, keepAliveKindLabel, keepAliveOpenUrl } from "../../../app/keep-alive.ts";
import { parkedGroupRef, parkedNewestFirst, parkedRef, parkedWindowLabel } from "../../../app/parked.ts";
import { pauseKeepAlive, removeKeepAlive } from "../../../app/storage.ts";
import type { KeepAliveTab, UiPrefs } from "../../../app/types.ts";
import { askDialog } from "../../../lib/ui/ask-dialog.ts";
import {
  clearCtxMenu,
  ctxAppend,
  ctxDivider,
  ctxItem,
  ctxSubmenu,
  ctxTitle,
  showCtxMenu,
} from "../../../lib/ui/context-menu.ts";
import {
  actionIds,
  closeTabs,
  copyUrls,
  duplicateTabs,
  keepAlive,
  pinTabs,
  muteTabs,
  protectTabs,
  protectUrls,
  snooze,
  unprotectTabs,
  wake,
} from "../ops/actions.ts";
import { renameTab } from "../ops/tab-name-ops.ts";
import { TAB_GROUP_COLORS, WINDOW_DOT_COLORS, windowGroupName } from "../model/index.ts";
import { refresh, render } from "../foundation/scheduler.ts";
import {
  actionableTabs,
  keepAliveActive,
  namesActive,
  parkedActive,
  parkedScope,
  pinActive,
  state,
  tabNamesActive,
  tabById,
  tabGroupsActive,
  tagsActive,
  audioActive,
} from "../foundation/state.ts";
import type { PanelTab } from "../foundation/state.ts";
import { moveTabsToGroup, startRenameTabGroup, ungroupTabs, updateTabGroup } from "../ops/tab-group-ops.ts";
import { persistUiPrefs } from "../input/toolbar-events.ts";
import { moveTabsToParked, parkTabsAsNew, parkWindowPrompt } from "../ops/parked-ops.ts";
import { openParkedGroupMenu, openParkedTabMenu, openParkedWindowMenu } from "./parked-menus.ts";
import { appendTagItems } from "./tag-menu.ts";
import { appendSplitItems } from "./split-menu.ts";
import {
  focusWindow,
  moveTabsToWindow,
  orderedWindowIds,
  setWindowColor,
  setWindowPin,
  startRenameWindow,
  windowLabel,
} from "../ops/window-ops.ts";

type TabGroup = chrome.tabGroups.TabGroup;

// the five bulk-bar actions as menu items over an explicit id set
// alwaysCount: window menus say "Close 1 tab" even for a lone tab — bare
// "Close" on a window header reads as "close the window"; the row menu keeps
// bare labels (the clicked tab is unambiguous there)
export function appendCtxActions(ids: number[], alwaysCount = false): void {
  // filter(Boolean) drops the misses — TS cannot see that through the Boolean constructor
  const targets = ids.map((id) => tabById(id)).filter(Boolean) as PanelTab[];
  // run(hours): a duration makes the rule temporary (the single-row submenu); no hours = Always
  type Action = [label: string, run: (hours?: number) => void, durations?: true];
  const canMute = audioActive() && targets.some((tab) => tab.mutedInfo?.muted !== true);
  const canUnmute = audioActive() && targets.some((tab) => tab.mutedInfo?.muted === true);
  const actions: Action[] = [
    ["Snooze", () => snooze(ids)],
    ["Wake", () => wake(ids)],
    // Pin/Unpin only when they would do something for at least one target tab
    ...(targets.some((tab) => !tab.pinned) ? [["Pin", () => pinTabs(ids, true)] satisfies Action] : []),
    ...(targets.some((tab) => tab.pinned) ? [["Unpin", () => pinTabs(ids, false)] satisfies Action] : []),
    // TAB_AUDIO, same rule: Mute also on a silent tab (ahead of the sound), Unmute only where something is muted
    ...(canMute ? [["Mute", () => muteTabs(ids, true)] satisfies Action] : []),
    ...(canUnmute ? [["Unmute", () => muteTabs(ids, false)] satisfies Action] : []),
    ["Close", () => closeTabs(ids)],
  ];
  const suffix = ` ${pluralize(ids.length, "tab")}`;
  // a selection or a window menu protects permanently: one click over many tabs stays one click
  const single = ids.length === 1 && !alwaysCount;
  // protection is its own section under Close: rules outlive the tab, the actions above do not.
  // One row toggles per rule kind — a live host / domain rule covering it turns Protect domain ▸
  // into Unprotect domain, an address rule turns Protect URL ▸ into Unprotect URL (each kind on its
  // own: a page under a domain rule can still get its exact-address rule). A selection or a window
  // keeps the bulk items, Unprotect among them only while a rule covers one of its tabs
  const covering = single ? protectingRules(targets[0]?.url, state.rules) : [];
  const kindItems = (kind: RuleKind, label: string, protect: (hours?: number) => void): Action =>
    covering.some((rule) => isUrlRule(rule) === (kind === "url"))
      ? [`Unprotect ${label}`, () => unprotectTabs(ids, kind)]
      : [`Protect ${label}`, protect, true];
  const protection: Action[] = single
    ? [
        kindItems("host", "domain", (hours) => protectTabs(ids, hours)),
        kindItems("url", "URL", (hours) => protectUrls(ids, hours)),
      ]
    : [
        ["Protect domain", (hours) => protectTabs(ids, hours), true],
        ["Protect URL", (hours) => protectUrls(ids, hours), true],
        ...(ids.some((id) => state.derived.get(id)?.protected)
          ? [["Unprotect", () => unprotectTabs(ids)] satisfies Action]
          : []),
      ];
  const append = ([label, run, durations]: Action): void => {
    if (single && durations) {
      appendWithDurations(label, run);
    } else {
      ctxAppend(ctxItem(ids.length > 1 || alwaysCount ? label + suffix : label, () => run()));
    }
  };
  actions.forEach(append);
  ctxAppend(ctxDivider());
  protection.forEach(append);
}

// Protect / Keep alive on a single row (T-0157): the parent click is the permanent action, as
// before; its submenu offers Always and the seven durations of a temporary rule or mark
function appendWithDurations(label: string, run: (hours?: number) => void): void {
  const { btn, submenu } = ctxSubmenu(label, () => run());
  submenu.classList.add("durations"); // the tests tell it from the Move-to and Tag submenus
  submenu.append(
    ctxItem("Always (default)", () => run()),
    ctxDivider(),
  );
  for (const choice of EXPIRY_CHOICES) {
    submenu.append(ctxItem(choice.label, () => run(choice.hours)));
  }
  ctxAppend(btn, submenu);
}

// a list menu stays open across renders (a title tick, a favicon) while every row it names is
// still there; the first missing one closes it — its actions would hit the wrong tabs
function rowsStillThere(ids: number[]): () => boolean {
  return () => {
    const present = new Set(actionableTabs().map((tab) => tab.id));
    return ids.every((id) => present.has(id));
  };
}

export function openRowMenu(event: MouseEvent, tabId: number): void {
  if (parkedRef(tabId)) {
    openParkedTabMenu(event, tabId); // Parked windows scope: a snapshot row, not a tab
    return;
  }
  const ids = actionIds(tabId);
  // live sets: in the Parked windows scope the list shows snapshots, but this menu serves the quick
  // launch's live rows there too, and its Move-to targets are live windows either way
  const sourceWindows = new Set(ids.map((id) => tabById(id)?.windowId));
  const maps = state.liveWindowMaps; // computed once per refresh
  clearCtxMenu();
  const clicked = tabById(tabId);
  // the title reads as the row does: a custom name (TAB_NAMES) over the tab's own title
  const shownTitle = state.derived.get(tabId)?.name ?? clicked?.title;
  ctxAppend(ctxTitle(ids.length > 1 ? `${ids.length} tabs selected` : shownTitle || "Tab"), ctxDivider());
  // one tab's name only: a selection shares no name
  if (tabNamesActive() && ids.length === 1) {
    ctxAppend(ctxItem("Rename tab…", () => renameTab(tabId)));
  }
  ctxAppend(ctxItem(ids.length > 1 ? `Copy ${ids.length} URLs` : "Copy URL", () => copyUrls(ids)));
  ctxAppend(ctxItem(ids.length > 1 ? `Duplicate ${ids.length} tabs` : "Duplicate tab", () => duplicateTabs(ids)));
  appendCtxActions(ids);
  // single tab only: one right-click over a big selection must never mark hundreds
  // of pages for periodic reloads (bulk unmark goes through Settings)
  if (keepAliveActive() && ids.length === 1) {
    ctxAppend(ctxDivider()); // keep-alive is its own section
    // unmarked → Keep alive domain / URL (the tag items' order and scopes); covered → per covering
    // mark (a page mark and a domain mark can both cover the tab) one toggle for its state —
    // running → Pause (the mark stays), paused → Resume — and its own, separately named Remove
    const marks = keepAliveEntries(state.keepAlive, clicked?.url);
    if (marks.length === 0) {
      appendWithDurations("Keep alive domain", (hours) => keepAlive(ids, true, "site", hours));
      appendWithDurations("Keep alive URL", (hours) => keepAlive(ids, true, undefined, hours));
    }
    for (const mark of marks) {
      ctxAppend(...markItems(mark));
    }
  }
  if (tagsActive()) {
    ctxAppend(ctxDivider());
    appendTagItems(ids, event, () => openRowMenu(event, tabId)); // Tag URL…: the checklist picker over the clicked tab or the selection
  }
  ctxAppend(ctxDivider());
  const { btn, submenu } = ctxSubmenu(ids.length > 1 ? `Move ${ids.length} tabs to` : "Move tab to");
  ctxAppend(btn, submenu);
  for (const windowId of orderedWindowIds(maps)) {
    // single tab: its own window is a pointless target; a mixed selection
    // keeps every window (part of it may live elsewhere)
    if (ids.length === 1 && sourceWindows.has(windowId)) {
      continue;
    }
    const name = windowGroupName(windowId, {
      currentWindowId: state.currentWindowId,
      indexes: maps.indexes,
      names: maps.names,
    });
    submenu.append(ctxItem(name, () => moveTabsToWindow(ids, windowId)));
  }
  submenu.append(ctxItem("New window", () => moveTabsToWindow(ids, null)));
  if (tabGroupsActive()) {
    const groupMenu = ctxSubmenu(ids.length > 1 ? `Move ${ids.length} tabs to group` : "Move to group");
    ctxAppend(groupMenu.btn, groupMenu.submenu);
    for (const [groupId, group] of state.liveTabGroups) {
      const item = ctxItem(group.title || "(unnamed group)", () => moveTabsToGroup(ids, groupId));
      const dot = document.createElement("span");
      dot.className = "win-dot";
      dot.style.background = TAB_GROUP_COLORS[group.color] ?? "#5f6368";
      item.prepend(dot);
      groupMenu.submenu.append(item);
    }
    groupMenu.submenu.append(
      ctxItem("New group…", async () => {
        // name first — Cancel moves nothing, an empty name makes an unnamed group
        const title = await askDialog({ message: "New group name", input: { placeholder: "Group name" } });
        if (typeof title !== "string") {
          return;
        }
        moveTabsToGroup(ids, null, title.trim());
      }),
    );
    const grouped = ids.filter((id) => (tabById(id)?.groupId ?? -1) !== -1);
    if (grouped.length > 0) {
      ctxAppend(ctxItem("Remove from group", () => ungroupTabs(grouped)));
    }
  }
  // parked windows as targets (newest first), or a new one: the tab closes and waits in that snapshot
  if (parkedActive()) {
    const parkMenu = ctxSubmenu(ids.length > 1 ? `Park ${ids.length} tabs` : "Park tab");
    ctxAppend(parkMenu.btn, parkMenu.submenu);
    for (const index of parkedNewestFirst(state.parked)) {
      const parked = state.parked[index];
      if (parked) {
        parkMenu.submenu.append(ctxItem(parkedWindowLabel(parked), () => moveTabsToParked(ids, parked)));
      }
    }
    parkMenu.submenu.append(ctxItem("New parked window…", () => parkTabsAsNew(ids)));
  }
  appendSplitItems(ids, clicked);
  showCtxMenu(event, undefined, { staysWhile: rowsStillThere(ids) });
}

const WINDOW_TAB_ORDERS: [UiPrefs["groupByWindowTabsOrder"], string][] = [
  ["recent", "Recently used"],
  ["same-as-window", "Same as window"],
  ["title-asc", "Title sorted A-Z"],
  ["title-desc", "Title sorted Z-A"],
];

// human labels for WINDOW_DOT_COLORS, same order
const WINDOW_DOT_COLOR_NAMES = ["Red", "Teal", "Yellow", "Green", "Purple", "Pink", "Gray", "Gold"];

// Alive view row for a mark with no open tab: nothing to activate or move, so the
// menu is the mark itself — open the page, pause / resume, stop keeping it
export function openMarkMenu(event: MouseEvent, mark: KeepAliveTab): void {
  clearCtxMenu();
  ctxAppend(ctxTitle(mark.title || mark.url), ctxDivider());
  const openUrl = keepAliveOpenUrl(mark.url); // "" for a glob: no one address to open
  if (openUrl !== "") {
    ctxAppend(ctxItem("Open", () => chrome.tabs.create({ url: openUrl })));
  }
  ctxAppend(...markItems(mark));
  showCtxMenu(event);
}

// the two items of a covering mark — a toggle per state (running → Pause, paused → Resume) and
// Remove — named after the mark's kind, so a domain mark's pause reads as the domain's; the mark
// itself on hover (what gets paused or removed). They act on the mark by its own url: through the
// tab's url the writers reach the first covering mark only, not this one
function markItems(mark: KeepAliveTab): HTMLButtonElement[] {
  const kind = keepAliveKindLabel(mark.url);
  const paused = mark.paused ?? false;
  const toggle = ctxItem(`${paused ? "Resume" : "Pause"} keep-alive (${kind})`, async () => {
    await pauseKeepAlive([mark.url], !paused);
    refresh(true);
  });
  const drop = ctxItem(`Remove ${kind} from keep-alive`, async () => {
    await removeKeepAlive([mark.url]);
    refresh(true);
  });
  toggle.title = drop.title = mark.url;
  return [toggle, drop];
}

export function openTabGroupMenu(
  event: MouseEvent,
  groupId: number,
  startRename: (groupId: number) => void = startRenameTabGroup,
): void {
  if (parkedGroupRef(groupId)) {
    openParkedGroupMenu(event, groupId); // Parked windows scope: a snapshot's group, not a Chrome group
    return;
  }
  const group = state.liveTabGroups.get(groupId); // live: the quick launch's Groups view opens this in the Parked scope too
  if (!group) {
    return;
  }
  // the shown members (a search narrows them) — or, while the list shows parked windows, the whole group
  const members = parkedScope() ? state.liveTabs : state.fullVisible;
  const ids = members.filter((tab) => tab.groupId === groupId).map((tab) => tab.id);
  clearCtxMenu();
  ctxAppend(ctxTitle(group.title || "(unnamed group)"), ctxDivider());
  ctxAppend(ctxItem("Rename group…", () => startRename(groupId)));
  const color = ctxSubmenu("Group color");
  ctxAppend(color.btn, color.submenu);
  for (const [colorName, hex] of Object.entries(TAB_GROUP_COLORS)) {
    // colorName[0]!: color names are non-empty; `as`: TAB_GROUP_COLORS is keyed by Chrome's color names
    const item = ctxItem(colorName.charAt(0).toUpperCase() + colorName.slice(1), () =>
      updateTabGroup(groupId, { color: colorName as TabGroup["color"] }),
    );
    const dot = document.createElement("span");
    dot.className = "win-dot";
    dot.style.background = hex;
    item.prepend(dot);
    if (colorName === group.color) {
      item.classList.add("current");
    }
    color.submenu.append(item);
  }
  ctxAppend(
    ctxItem(group.collapsed ? "Expand in tab strip" : "Collapse in tab strip", () =>
      updateTabGroup(groupId, { collapsed: !group.collapsed }),
    ),
    ctxItem(`Ungroup ${pluralize(ids.length, "tab")}`, () => ungroupTabs(ids)),
  );
  if (ids.length > 0) {
    ctxAppend(ctxDivider());
    appendCtxActions(ids, true);
  }
  showCtxMenu(event, undefined, { staysWhile: () => state.liveTabGroups.has(groupId) && rowsStillThere(ids)() });
}

// Rename + Window color entries (shared by the header menu and the
// windows-list menu)
export function appendWindowIdentityItems(
  windowId: number,
  startRename: (windowId: number) => void = startRenameWindow,
): void {
  // "Pin window" — pinned windows sort to the top of the windows list
  if (pinActive()) {
    const isPinned = state.liveWindowMeta.get(windowId)?.pinnedWindow ?? false; // live window ids only (parked windows have their own menu)
    ctxAppend(ctxItem(isPinned ? "Unpin window" : "Pin window", () => setWindowPin(windowId, !isPinned)));
  }
  ctxAppend(ctxItem("Rename window…", () => startRename(windowId)));
  const color = ctxSubmenu("Window color");
  ctxAppend(color.btn, color.submenu);
  const currentColor = state.liveWindowMeta.get(windowId)?.color;
  WINDOW_DOT_COLORS.forEach((swatch, index) => {
    const item = ctxItem(WINDOW_DOT_COLOR_NAMES[index] ?? swatch, () => setWindowColor(windowId, swatch));
    const dot = document.createElement("span");
    dot.className = "win-dot";
    dot.style.background = swatch;
    item.prepend(dot);
    if (swatch === currentColor) {
      item.classList.add("current");
    }
    color.submenu.append(item);
  });
  const auto = ctxItem("Auto", () => setWindowColor(windowId, null));
  if (!currentColor) {
    auto.classList.add("current");
  }
  color.submenu.append(auto);
}

// window group header: same actions over the window's selected tabs — or every
// visible tab when nothing in it is selected — plus a "Change order" dropdown
// driving ui.groupByWindowTabsOrder (current one marked)
export function openWindowHeaderMenu(event: MouseEvent, windowId: number): void {
  if (parkedRef(windowId)) {
    openParkedWindowMenu(event, windowId); // Parked windows scope: the header is a parked window
    return;
  }
  const windowTabs = state.fullVisible.filter((tab) => tab.windowId === windowId);
  const selectedHere = windowTabs.filter((tab) => state.selected.has(tab.id));
  const ids = (selectedHere.length > 0 ? selectedHere : windowTabs).map((tab) => tab.id);
  if (ids.length === 0) {
    return;
  }
  clearCtxMenu();

  // header: window display name (custom name or "Window #N")
  ctxAppend(ctxTitle(windowLabel(windowId)), ctxDivider());

  // window-identity section (WINDOW_NAMES feature only)
  if (namesActive()) {
    // "Focus window" — bring that window to front (pointless on the current one)
    if (windowId !== state.currentWindowId) {
      ctxAppend(ctxItem("Focus window", () => focusWindow(windowId)));
    }
    // "Rename window…" + "Window color ▸" (palette swatches + Auto)
    appendWindowIdentityItems(windowId);
    ctxAppend(ctxDivider());
  }
  if (parkedActive()) {
    // "Park window…" — snapshot + close, confirmed; the window reappears under Parked windows
    ctxAppend(
      ctxItem("Park window…", () => parkWindowPrompt(windowId)),
      ctxDivider(),
    );
  }

  // "Snooze / Wake / Protect / Unprotect / Close" — the five bulk-bar actions
  // over the window's selection (or all its visible tabs)
  appendCtxActions(ids, true);
  ctxAppend(ctxDivider());

  // "Tabs Order ▸" — within-window order for the window grouping
  // (Recently used / Same as window / Title A-Z / Title Z-A, current marked)
  const { btn, submenu } = ctxSubmenu("Tabs Order");
  ctxAppend(btn, submenu);
  const current = state.ui.groupByWindowTabsOrder ?? "same-as-window";
  for (const [value, label] of WINDOW_TAB_ORDERS) {
    const item = ctxItem(label, () => {
      state.ui = { ...state.ui, groupByWindowTabsOrder: value };
      persistUiPrefs(); // options page follows through the storage listener
      render(false);
    });
    if (value === current) {
      item.classList.add("current");
    }
    submenu.append(item);
  }

  showCtxMenu(event, undefined, { staysWhile: rowsStillThere(ids) });
}

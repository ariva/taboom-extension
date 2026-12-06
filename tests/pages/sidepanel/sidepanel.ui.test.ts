import assert from "node:assert/strict";
import { test } from "vitest";
import type { LocalStorageSchema } from "../../../src/app/types.ts";
import type { ChromeMockOptions } from "../../helpers/chrome-mock.ts";
import { byId, q, qa } from "../../helpers/dom.ts";
import {
  loadPage,
  makeChrome,
  RAW_FEATURES,
  TEST_EXPERIMENTAL,
  TEST_FEATURES,
  tick,
  FIREFOX,
} from "../../helpers/ui.ts";

const AUTO_ALL_ON = TEST_FEATURES.SEARCH_AUTO_SELECT_ALL?.enabled === true;
const KEEP_ALIVE_ON = TEST_FEATURES.KEEP_ALIVE?.enabled === true;
const DUPLICATES_ON = TEST_FEATURES.DUPLICATES?.enabled === true;
const PARKED_ON = TEST_FEATURES.PARKED_WINDOWS?.enabled === true;
const TAGS_ON = TEST_FEATURES.TAGS?.enabled === true;
const TAB_NAMES_ON = TEST_FEATURES.TAB_NAMES?.enabled === true;
const TAB_AUDIO_ON = TEST_FEATURES.TAB_AUDIO?.enabled === true;
// the duration submenu of Protect domain / Protect URL / Keep alive domain / Keep alive URL (T-0157)
const DURATIONS = ["Always (default)", "1 hour", "2 hours", "3 hours", "6 hours", "12 hours", "1 day", "1 week"];
// split view needs Chrome's API (tabs.createSplit): absent on Firefox, whatever the flag says
const SPLIT_ON = TEST_FEATURES.SPLIT_VIEW?.enabled === true && !FIREFOX;

const NOW = Date.now();
const tabs: NonNullable<ChromeMockOptions["tabs"]> = [
  {
    id: 1,
    windowId: 1,
    index: 0,
    active: true,
    discarded: false,
    pinned: false,
    audible: false,
    url: "https://github.com/pr/1",
    title: "My Pull Request",
    lastAccessed: NOW,
  },
  {
    id: 2,
    windowId: 1,
    index: 1,
    active: false,
    discarded: true,
    pinned: false,
    audible: false,
    url: "https://youtube.com/watch",
    title: "Some Video",
    lastAccessed: NOW - 3_600_000,
  },
  {
    id: 3,
    windowId: 2,
    index: 0,
    active: true,
    discarded: false,
    pinned: true,
    audible: false,
    url: "https://mail.google.com/inbox",
    title: "Inbox",
    lastAccessed: NOW - 60_000,
  },
];

const calls: string[] = [];
const messages: object[] = [];
const groups: Partial<chrome.tabGroups.TabGroup>[] = [
  { id: 7, title: "work", color: "blue", collapsed: false, windowId: 1 },
];
const chrome = makeChrome({
  tabs,
  calls,
  sentMessages: messages,
  groups,
  stored: {
    protectionRules: [{ id: "r1", type: "host", pattern: "mail.google.com" }],
    ui: { defaultFilter: "all", scope: "all-windows", sort: "recent", theme: "dark", density: "compact" },
  },
});
loadPage("src/pages/sidepanel/index.html", chrome);
// the boot render must reveal the current row (opening the panel with the active tab far down)
const bootScrolled: string[] = [];
window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
  bootScrolled.push(this.className);
};
await import("../../../src/pages/sidepanel/main.ts");
await tick();
await tick();

// A lookup that must hit (a .find() result, a list item, a parent, a sibling): a miss fails the test with a
// readable message — the untyped original threw a TypeError at the same spot.
function must<T>(found: T | null | undefined): T {
  if (found == null) {
    throw new Error("test: expected node / value is missing");
  }
  return found;
}

// a cross-window row click leaves the asked window current until Chrome reports a real focus
// change — one after the settle window (model/focus-intent.ts): put the fixture's window 1 back
async function focusBackToWindowOne(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await chrome.windows.onFocusChanged.fire(1);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

// own-property stand-ins for two prototype methods (happy-dom has no popover engine), deleted after use
type Shadowable = Omit<HTMLElement, "matches" | "hidePopover"> & {
  matches?: (selectors: string) => boolean;
  hidePopover?: () => void;
};

test("UI - Sidepanel - Renders one row per tab with filter counts", () => {
  assert.equal(document.querySelectorAll(".row").length, 3);
  const counts = qa(document, "#filters .count").map((el) => el.textContent);
  assert.deepEqual(counts, ["3", "2", "1", "1"], "all/awake/snoozed/protected");
});

test("UI - Sidepanel - Opening the panel scrolls the current row into view", () => {
  assert.ok(
    bootScrolled.some((c) => c.includes("current")),
    "first render reveals the current row (nearest, no jump to top)",
  );
});

test("UI - Sidepanel - Current window's active tab is marked, other window's is not", () => {
  const current = document.querySelector(".row.active-tab.current");
  assert.ok(current, "row 1 has .current (windowId 1 = last focused)");
  assert.match(current.textContent, /My Pull Request/);
  const other = qa(document, ".row.active-tab:not(.current)");
  assert.equal(other.length, 1);
  assert.match(must(other[0]).textContent, /Inbox/);
});

test("UI - Sidepanel - A tab Chrome restored but never loaded (status unloaded) shows as snoozed", async () => {
  // Chrome: a session-restored tab whose load was deferred reports status "unloaded" with
  // discarded false — no memory held, reloads on activation: the same thing as snoozed to the user
  const inbox = must(tabs.find((tab) => tab.id === 3));
  const statusBefore = inbox.status;
  inbox.status = "unloaded";
  await chrome.tabs.onUpdated.fire(3, { title: "Inbox" });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const row = q(document, '.row[data-tab-id="3"]');
  assert.ok(row.classList.contains("snoozed"), "dimmed like a snoozed row");
  assert.ok(row.textContent.includes("⏸"), "the pause mark");
  assert.ok(
    qa(row, ".badge").some((el) => el.textContent === "snoozed"),
    "the snoozed badge",
  );
  assert.ok(row.querySelector('[data-action="snooze"]') === null, "nothing to snooze");
  assert.equal(q(document, '#filters button[data-filter="snoozed"] .count').textContent, "2", "counted as snoozed");
  inbox.status = statusBefore;
  await chrome.tabs.onUpdated.fire(3, { title: "Inbox" });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(!q(document, '.row[data-tab-id="3"]').classList.contains("snoozed"));
});

test("UI - Sidepanel - SPLIT_VIEW off: a pair Chrome made still shows as a block, but its menu offers no Unsplit", {
  skip: SPLIT_ON,
}, async () => {
  const ctx = byId("ctx-menu");
  const items = () => qa<HTMLButtonElement>(ctx, ".ctx-item").map((el) => el.textContent);
  Object.assign(must(tabs[0]), { splitViewId: 7 });
  Object.assign(must(tabs[1]), { splitViewId: 7 });
  await chrome.tabs.onUpdated.fire(1, { title: "My Pull Request" }); // a rendered prop: the panel refreshes
  await new Promise((resolve) => setTimeout(resolve, 200));
  const header = q(document, ".split-header");
  assert.equal(q(header, ".tg-title").textContent, "Split", "the state is Chrome's: shown whatever the flag");
  header.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!items().includes("Unsplit"), "Unsplit is the feature: off with the flag");
  assert.ok(items().includes("Close 2 tabs"));
  q(ctx, ".ctx-close").click();
  q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!items().some((label) => /Split|Unsplit/.test(label)), "the row menu offers nothing split-related");
  q(ctx, ".ctx-close").click();
  must(tabs[0]).splitViewId = -1;
  must(tabs[1]).splitViewId = -1;
  await chrome.tabs.onUpdated.fire(1, { title: "My Pull Request" });
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Badges: snoozed=warn, protected=ok, pinned plain", () => {
  assert.match(document.querySelector(".badge.warn")?.textContent ?? "", /snoozed/);
  assert.match(document.querySelector(".badge.ok")?.textContent ?? "", /protected/);
  const pinned = qa(document, ".badge").find((b) => b.textContent === "pinned");
  assert.ok(pinned && !pinned.classList.contains("ok") && !pinned.classList.contains("warn"));
});

test("UI - Sidepanel - Toolbar selects open the custom dropdown, not the native popup", async () => {
  const scope = byId<HTMLSelectElement>("scope");
  const dd = q(document, ".dd-pop");
  const down = new window.Event("mousedown", { bubbles: true, cancelable: true });
  scope.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, "native popup suppressed");
  assert.equal(dd.hidden, false, "custom list opens");
  const items = qa(dd, ".dd-item").map((el) => el.textContent);
  assert.deepEqual(
    items,
    ["All open windows", "Current window", ...(PARKED_ON ? ["Parked windows"] : [])],
    "scope options listed",
  );
  assert.ok(q(dd, ".dd-item.current").textContent === "All open windows", "current value marked");

  // picking an option updates the select and fires its change handler
  must(qa(dd, ".dd-item").find((el) => el.textContent === "Current window")).click();
  assert.equal(dd.hidden, true, "list closes on pick");
  assert.equal(scope.value, "current-window", "select value follows");
  assert.equal(document.querySelectorAll(".row").length, 2, "scope change applied (window 1 only)");

  // restore
  scope.dispatchEvent(new window.Event("mousedown", { bubbles: true, cancelable: true }));
  must(qa(dd, ".dd-item").find((el) => el.textContent === "All open windows")).click();
  assert.equal(scope.value, "all-windows");
  await tick();

  // hidden (flag-gated) sort options never appear in the custom list
  const sort = byId<HTMLSelectElement>("sort");
  sort.dispatchEvent(new window.Event("mousedown", { bubbles: true, cancelable: true }));
  const sortItems = qa(dd, ".dd-item").map((el) => el.textContent);
  const hiddenLabels = [...sort.options].filter((o) => o.hidden).map((o) => o.textContent);
  for (const label of hiddenLabels) {
    assert.ok(!sortItems.includes(label), `hidden option not offered: ${label}`);
  }
  document.dispatchEvent(new window.Event("mousedown", { bubbles: true })); // click-away closes
  assert.equal(dd.hidden, true, "outside mousedown closes the list");
});

test("UI - Sidepanel - UI prefs applied: dark theme + compact density", () => {
  assert.equal(document.documentElement.style.colorScheme, "dark");
  assert.ok(byId("tab-list").classList.contains("compact"));
});

// T-0152 D5: Firefox draws no clear button on type=search, so the box carries its own ✕ in
// both browsers (Chrome's WebKit one is hidden by CSS) — same look everywhere, one path to clear
test("UI - Sidepanel - The search box's own ✕ clears the search and gives the focus back to the box", () => {
  const search = byId<HTMLInputElement>("search");
  const clear = byId<HTMLButtonElement>("search-clear");
  assert.equal(clear.getAttribute("aria-label"), "Clear search");
  search.value = "xyz-nothing";
  search.dispatchEvent(new window.Event("input"));
  assert.ok(qa(document, ".row").length === 0, "the query is applied");
  clear.click();
  assert.equal(search.value, "", "the box is empty");
  assert.ok(qa(document, ".row").length > 0, "the list is back");
  assert.ok(document.activeElement === search, "typing can go on at once");
});

test("UI - Sidepanel - Search narrows list; no match shows empty state; Escape clears", () => {
  const counts = () => qa(document, "#filters .count").map((el) => el.textContent);
  const search = byId<HTMLInputElement>("search");
  search.value = "inbox";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(document.querySelectorAll(".row").length, 1);
  // active search: chips count the FOUND items (Inbox: awake + protected)
  assert.deepEqual(counts(), ["1", "1", "0", "1"], "counts follow search matches");

  search.value = "zzz-nothing";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(document.querySelectorAll(".row").length, 0);
  assert.match(q(document, ".empty").textContent, /No tabs match/);
  assert.deepEqual(counts(), ["0", "0", "0", "0"], "no matches: all chips zero");

  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.querySelectorAll(".row").length, 3);
  assert.deepEqual(counts(), ["3", "2", "1", "1"], "clearing search restores full counts");
});

test("UI - Sidepanel - Hidden-matches behavior: keep filter by default, switch to All when opted in", {
  skip: !AUTO_ALL_ON, // "SEARCH_AUTO_SELECT_ALL disabled in features.json"
}, async () => {
  const search = byId<HTMLInputElement>("search");
  const type = (value: string) => {
    search.value = value;
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
  };

  // default (searchEmptyFilter "keep"): flag alone must NOT jump
  q(document, '#filters button[data-filter="snoozed"]').click();
  type("inbox"); // Inbox is awake: 0 snoozed matches
  assert.equal(document.querySelectorAll(".row").length, 0, "default: filter kept");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // opt in via the Customization setting
  const { ui } = await chrome.storage.local.get("ui");
  await chrome.storage.local.set({ ui: { ...ui, searchEmptyFilter: "all" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce

  q(document, '#filters button[data-filter="snoozed"]').click();
  type("inbox");
  assert.equal(document.querySelectorAll(".row").length, 1, "match visible after auto-jump");
  assert.equal(
    q(document, '#filters button[data-filter="all"]').getAttribute("aria-pressed"),
    "true",
    "All filter auto-selected",
  );
  // T-0151: the search ends → the filter the search replaced is back, in every panel alike,
  // and storage never saw the auto-selected All
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(
    q(document, '#filters button[data-filter="snoozed"]').getAttribute("aria-pressed"),
    "true",
    "clearing the search restores the filter it replaced",
  );
  assert.equal((await chrome.storage.local.get("ui")).ui.defaultFilter, ui.defaultFilter, "not persisted");
  // a filter clicked during the search is the user's choice: the clear keeps it
  type("inbox");
  q(document, '#filters button[data-filter="all"]').click();
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(
    q(document, '#filters button[data-filter="all"]').getAttribute("aria-pressed"),
    "true",
    "a clicked filter stays after the clear",
  );

  await chrome.storage.local.set({ ui: { ...ui, searchEmptyFilter: "keep" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - SEARCH_AUTO_SELECT_ALL off: empty filter stays put during search", {
  skip: AUTO_ALL_ON, // "SEARCH_AUTO_SELECT_ALL enabled in features.json"
}, () => {
  const search = byId<HTMLInputElement>("search");
  q(document, '#filters button[data-filter="snoozed"]').click();
  search.value = "inbox"; // Inbox is awake: 0 snoozed matches
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(document.querySelectorAll(".row").length, 0, "no rows: filter kept");
  assert.equal(
    q(document, '#filters button[data-filter="snoozed"]').getAttribute("aria-pressed"),
    "true",
    "snoozed filter still selected",
  );
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  q(document, '#filters button[data-filter="all"]').click();
});

test("UI - Sidepanel - Snoozed filter shows only discarded tabs", () => {
  q(document, '#filters button[data-filter="snoozed"]').click();
  const rows = document.querySelectorAll(".row");
  assert.equal(rows.length, 1);
  assert.match(must(rows[0]).textContent, /Some Video/);
  q(document, '#filters button[data-filter="all"]').click();
});

test("UI - Sidepanel - Bulk bar appears on selection; Wake reloads only discarded tabs", async () => {
  assert.equal(byId("bulk-bar").hidden, false, "bar always visible");
  assert.equal(byId<HTMLButtonElement>("bulk-snooze").disabled, true, "actions disabled with no selection");
  // select all visible via the select-all checkbox
  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(byId<HTMLButtonElement>("bulk-snooze").disabled, false, "actions enabled with selection");
  assert.match(byId("bulk-count").textContent, /3 selected/);

  calls.length = 0;
  byId("bulk-wake").click();
  await tick();
  const reloads = calls.filter((c) => c.startsWith("tabs.reload"));
  assert.deepEqual(reloads, ["tabs.reload 2"], "only the discarded tab is reloaded");
  assert.ok(calls.includes("sendMessage tabs-woken"), "wake reported so the SW restarts its clock");
});

test("UI - Sidepanel - A press inside the panel corrects a stale current window until Chrome reports a focus change", async () => {
  const originalGetLastFocused = chrome.windows.getLastFocused;
  const currentRowId = () => must(qa(document, ".row").find((r) => r.classList.contains("current"))).dataset.tabId;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200)); // 150ms refresh debounce
  try {
    let asks = 0;
    chrome.windows.getLastFocused = async () => {
      asks++;
      return { id: 2 };
    };
    await chrome.windows.onFocusChanged.fire(2);
    await settle();
    assert.equal(currentRowId(), "3", "Chrome's record: window 2 (tab 3 is its active tab)");
    // a press in this panel proves its own window (1) holds the focus, whatever Chrome's record says
    // (after a Linux workspace switch Chrome keeps naming the window focused before)
    document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
    await settle();
    assert.equal(currentRowId(), "1", "the panel's own window is current");
    // another press changes nothing (no refresh churn), Chrome still disagrees
    asks = 0;
    document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
    await settle();
    assert.equal(asks, 0, "no refresh for a press that proves nothing new");
    // a focus change inside the settle window is the window manager's dance: the hint stays
    await chrome.windows.onFocusChanged.fire(2);
    await settle();
    assert.equal(currentRowId(), "1", "still the panel's own window");
    // one after it is the user moving focus for real: Chrome's record is trusted again
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await chrome.windows.onFocusChanged.fire(2);
    await settle();
    assert.equal(currentRowId(), "3");
  } finally {
    chrome.windows.getLastFocused = originalGetLastFocused;
    await chrome.windows.onFocusChanged.fire(1);
    await settle();
  }
});

test("UI - Sidepanel - The right-click that brings the panel's window forward opens no menu; the next one does", async () => {
  const originalGetLastFocused = chrome.windows.getLastFocused;
  const ctx = byId("ctx-menu");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200)); // 150ms refresh debounce
  const rightClick = (target: Element) => {
    const press: Event & { button?: number } = new window.Event("pointerdown", { bubbles: true });
    press.button = 2;
    target.dispatchEvent(press);
    target.dispatchEvent(new window.Event("contextmenu", { bubbles: true, cancelable: true }));
  };
  try {
    chrome.windows.getLastFocused = async () => ({ id: 2 });
    await chrome.windows.onFocusChanged.fire(2);
    await settle();
    // Chrome's record: window 2 holds the focus. The user right-clicks a row in THIS panel (window 1):
    // the press itself is the window switch, so the menu stays shut — the user aimed at the window
    rightClick(q(document, '.row[data-tab-id="3"]'));
    assert.equal(ctx.hidden, true, "no menu for the press that brought the window forward");
    await settle();
    assert.ok(q(document, '.row[data-tab-id="1"]').classList.contains("current"), "the panel's own window is current");
    // the window already focused: the next right-click is a real menu request
    rightClick(q(document, '.row[data-tab-id="3"]'));
    assert.equal(ctx.hidden, false, "the menu opens once the window holds the focus");
    q(ctx, ".ctx-close").click();
  } finally {
    chrome.windows.getLastFocused = originalGetLastFocused;
    await chrome.windows.onFocusChanged.fire(1);
    await settle();
  }
});

test("UI - Sidepanel - Activating a row on another window shows that window as current whatever Chrome's focus record says, and tells the other panels", async () => {
  const currentRowId = () => qa(document, ".row").find((r) => r.classList.contains("current"))?.dataset.tabId;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200)); // 150ms refresh debounce
  const originalGetLastFocused = chrome.windows.getLastFocused;
  try {
    calls.length = 0;
    must(qa(document, ".row").find((r) => r.dataset.tabId === "3")).click(); // tab 3 lives in window 2
    await tick();
    assert.ok(
      calls.some((c) => c.startsWith("storage.session.set") && c.includes('"focusHint":{"windowId":2')),
      "the ask is shared with the other panels",
    );
    // Chrome's record lands on a third window (the one last used on that workspace): the panel
    // keeps the window it asked for — its header is Current, its active tab the current row
    chrome.windows.getLastFocused = async () => ({ id: 9 });
    await chrome.windows.onFocusChanged.fire(9);
    await settle();
    assert.equal(currentRowId(), "3", "the asked window is current");
    // the user moves focus for real, after the settle window: Chrome's record rules again
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await chrome.windows.onFocusChanged.fire(9);
    await settle();
    assert.equal(currentRowId(), undefined, "window 9 has no tabs here: no current row");
    // another panel's ask arrives through storage.session: adopted here
    await chrome.storage.onChanged.fire({ focusHint: { newValue: { windowId: 2, at: Date.now() } } }, "session");
    await settle();
    assert.equal(currentRowId(), "3", "the other panel's asked window is current here too");
  } finally {
    chrome.windows.getLastFocused = originalGetLastFocused;
    await focusBackToWindowOne();
  }
});

test("UI - Sidepanel - Activating a row scrolls the current tab into view after re-render", async () => {
  const scrolled: string[] = [];
  window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.className);
  };
  // click a non-active row → activate() → event-driven refresh re-renders
  const listEl = byId("tab-list");
  listEl.scrollTop = 500; // pretend we're scrolled deep down
  const rows = qa(document, ".row");
  must(rows.find((r) => !r.classList.contains("current"))).click();
  await tick();
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200)); // 150ms debounce
  // a click in the list: no jump — the position stays, the row is only revealed (nearest)
  assert.equal(listEl.scrollTop, 500, "no scroll reset under the click");
  assert.ok(
    scrolled.some((c) => c.includes("current")),
    "the activated row revealed",
  );
  // a plain event-driven refresh must NOT autoscroll
  listEl.scrollTop = 500;
  scrolled.length = 0;
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(listEl.scrollTop, 500, "no follow without user activation");
  assert.equal(scrolled.length, 0);
  await focusBackToWindowOne();
});

test("UI - Sidepanel - Active tab switched outside the panel (keyboard history) reveals the new current row", async () => {
  const scrolled: string[] = [];
  window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.className);
  };
  const listEl = byId("tab-list");
  listEl.scrollTop = 500; // the newly active row is far below the viewport
  // Ctrl+Shift+, in the worker: same window, a different tab becomes active
  must(tabs.find((tab) => tab.id === 1)).active = false;
  must(tabs.find((tab) => tab.id === 2)).active = true;
  try {
    await chrome.tabs.onActivated.fire({ tabId: 2, windowId: 1 });
    await new Promise((resolve) => setTimeout(resolve, 200)); // 150ms debounce
    assert.ok(
      scrolled.some((c) => c.includes("current")),
      "new current row scrolled into view",
    );
    assert.equal(listEl.scrollTop, 500, "nearest reveal only: no jump to top");
  } finally {
    must(tabs.find((tab) => tab.id === 2)).active = false;
    must(tabs.find((tab) => tab.id === 1)).active = true;
    await chrome.tabs.onActivated.fire({ tabId: 1, windowId: 1 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    listEl.scrollTop = 0;
  }
});

// regression guard: [hidden] must actually hide even when author CSS sets a
// display value (.icon-btn is inline-flex, footer is flex) — asserts COMPUTED style
test("UI - Sidepanel - [hidden] beats author display rules (computed style)", () => {
  const btn = byId("collapse-all");
  btn.hidden = true;
  assert.equal(window.getComputedStyle(btn).display, "none", "hidden icon-btn not displayed");
  btn.hidden = false;
  assert.notEqual(window.getComputedStyle(btn).display, "none");

  const bar = byId("bulk-bar");
  assert.notEqual(window.getComputedStyle(bar).display, "none", "bulk bar always visible");
  assert.equal(window.getComputedStyle(bar).flexWrap, "wrap", "narrow panel: buttons wrap, not crop");
  bar.hidden = true;
  assert.equal(window.getComputedStyle(bar).display, "none");
  bar.hidden = false;
});

test("UI - Sidepanel - Scroll position is per filter; search starts at top and restores", async () => {
  const list = byId("tab-list");
  const filter = (name: string) => q(document, `#filters button[data-filter="${name}"]`).click();
  // a filter switch restores the saved position, then reveals the current row when the
  // new view holds it (minimal scroll — the stub records the call, the position stays)
  const scrolled: string[] = [];
  window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.className);
  };

  filter("all");
  list.scrollTop = 120;
  filter("awake");
  assert.equal(list.scrollTop, 0, "fresh filter starts at top");
  assert.ok(
    scrolled.some((c) => c.includes("current")),
    "the current tab is awake: revealed in the Awake view",
  );
  list.scrollTop = 60;
  filter("all");
  assert.equal(list.scrollTop, 120, "all-filter position restored");
  scrolled.length = 0;
  filter("snoozed");
  assert.equal(scrolled.length, 0, "the current tab is not snoozed: nothing to reveal there");
  filter("awake");
  assert.equal(list.scrollTop, 60, "awake-filter position restored");

  const search = byId<HTMLInputElement>("search");
  search.value = "zzz";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(list.scrollTop, 0, "search resets to top");
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(list.scrollTop, 60, "clearing search restores filter position");
});

// covers the delegated #tab-list click dispatch + template variant pruning
test("UI - Sidepanel - Row action buttons dispatch per-tab actions without activating", async () => {
  q(document, '#filters button[data-filter="all"]').click(); // previous test leaves "awake"
  const row = (id: number) => q(document, `.row[data-tab-id="${id}"]`);

  // template prunes per row: no snooze on discarded, one protect variant kept
  assert.ok(row(2).querySelector('[data-action="snooze"]') === null, "no snooze button on discarded tab");
  assert.ok(row(1).querySelector('[data-icon="protect"]'), "unprotected tab keeps protect icon");
  assert.ok(row(1).querySelector('[data-icon="unprotect"]') === null);
  assert.ok(row(3).querySelector('[data-icon="unprotect"]'), "protected tab keeps unprotect icon");
  assert.equal(q(row(3), '[data-action="toggle-protect"]').title, "Unprotect site");
  assert.equal(q(row(1), '[data-action="toggle-protect"]').title, "Protect site");

  calls.length = 0;
  q(row(1), 'input[type="checkbox"]').click();
  await tick();
  assert.match(byId("bulk-count").textContent, /1 selected/, "checkbox selects only its tab");

  q(row(1), '[data-action="snooze"]').click();
  await tick();
  assert.ok(calls.includes("sendMessage snooze-tabs"), "snooze message sent");

  q(row(1), '[data-action="toggle-protect"]').click();
  await tick();
  assert.ok(calls.includes("sendMessage toggle-site-protection"), "protect message sent");

  q(row(1), '[data-action="close"]').click();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.remove 1")),
    "close removes the tab",
  );

  // none of the above may fall through to row activation
  assert.ok(!calls.some((c) => c.startsWith("windows.update")), "button clicks never activate the row");
});

test("UI - Sidepanel - Own ui-prefs storage echo is ignored; foreign ui change re-renders", async () => {
  calls.length = 0;
  q(document, '#filters button[data-filter="awake"]').click();
  const firstRow = document.querySelector(".row");
  assert.ok(firstRow, "filter click rendered");

  // deliver the storage echo of exactly what the click persisted
  const lastSet = calls.filter((c) => c.startsWith("storage.set")).at(-1);
  const { ui }: Pick<LocalStorageSchema, "ui"> = JSON.parse(must(lastSet).slice("storage.set ".length));
  await chrome.storage.onChanged.fire({ ui: { newValue: ui } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200)); // past the 150ms debounce
  assert.ok(document.querySelector(".row") === firstRow, "own echo: no second render");

  // a change written elsewhere (e.g. options page) must still re-render
  await chrome.storage.onChanged.fire({ ui: { newValue: { ...ui, density: "comfortable" } } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(document.querySelector(".row") !== firstRow, "foreign ui change re-renders");

  q(document, '#filters button[data-filter="all"]').click();
});

// in-search scroll positions live in their own per-filter map: switching
// filters mid-search remembers positions within the results, while the
// pre-search positions survive untouched and come back once the search clears
test("UI - Sidepanel - Mid-search filter positions are separate from pre-search ones", () => {
  const list = byId("tab-list");
  const filter = (name: string) => q(document, `#filters button[data-filter="${name}"]`).click();
  const search = byId<HTMLInputElement>("search");
  const type = (value: string) => {
    search.value = value;
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
  };

  filter("awake");
  list.scrollTop = 77;
  filter("all"); // saves awake→77
  list.scrollTop = 150;

  type("e"); // entering search saves all→150, results start at top
  assert.equal(list.scrollTop, 0, "search starts at top");
  list.scrollTop = 40; // scroll within search results
  filter("awake"); // in-search: all→40 saved; awake not visited in this search yet
  assert.equal(list.scrollTop, 0, "first mid-search visit of a filter starts at top");
  list.scrollTop = 15;
  filter("all"); // in-search: awake→15 saved
  assert.equal(list.scrollTop, 40, "in-search position remembered per filter");

  type(""); // clearing restores the PRE-search position of the current filter
  assert.equal(list.scrollTop, 150, "pre-search position survives mid-search filter clicks");
  filter("awake");
  assert.equal(list.scrollTop, 77, "other filter's pre-search position intact too");
});

test("UI - Sidepanel - History dropdown caret flips with the popover toggle event", () => {
  const btn = byId("hist-list-btn");
  const pop = byId("history-pop");
  assert.ok(btn.querySelector(".caret-closed") && btn.querySelector(".caret-open"), "both variants present");

  const toggle = (newState: string) => {
    const event: Event & { newState?: string } = new window.Event("toggle");
    event.newState = newState;
    pop.dispatchEvent(event);
  };
  toggle("open");
  assert.ok(btn.classList.contains("open"), "open state flips caret up");
  assert.equal(btn.title, "Hide Navigation History");
  toggle("closed");
  assert.ok(!btn.classList.contains("open"), "closed state flips caret back down");
  assert.equal(btn.title, "Show Navigation History");
});

test("UI - Sidepanel - Long-press on a history arrow opens the popover instead of navigating", async () => {
  const back = byId<HTMLButtonElement>("hist-back");
  const pop = byId("history-pop");
  back.disabled = false; // gesture wiring under test, not the disabled logic
  const pointer = (type: string, button = 0) => {
    const event: Event & { button?: number } = new window.Event(type, { bubbles: true });
    event.button = button;
    back.dispatchEvent(event);
  };

  // hold past the threshold → release opens the popover, click is swallowed
  calls.length = 0;
  pointer("pointerdown");
  await new Promise((resolve) => setTimeout(resolve, 550));
  pointer("pointerup");
  await tick();
  assert.ok(pop.querySelector(".hist-head"), "popover filled on long-press release");
  back.click();
  assert.ok(!calls.includes("sendMessage history-back"), "hold's click does not navigate");

  // quick click (no hold) still navigates
  pointer("pointerdown");
  pointer("pointerup");
  back.click();
  await tick();
  assert.ok(calls.includes("sendMessage history-back"), "plain click still goes back");
});

test("UI - Sidepanel - Open history popover live-refreshes when the trail changes", async () => {
  const pop: Shadowable = byId("history-pop");
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2], cursor: 1 } });
  pop.matches = () => true; // simulate :popover-open (no popover engine in happy-dom)
  await chrome.storage.onChanged.fire({ tabHistory: {} }, "local");
  await tick();
  assert.equal(pop.querySelectorAll(".hist-row").length, 2, "rows refilled from the new trail");
  assert.match(q(pop, ".hist-row.current").textContent, /Some Video|2/, "cursor row marked");

  pop.matches = () => false; // closed popover: no refill
  pop.textContent = "";
  await chrome.storage.onChanged.fire({ tabHistory: {} }, "local");
  await tick();
  assert.equal(pop.querySelectorAll(".hist-row").length, 0, "closed popover left alone");
  delete pop.matches;
});

test("UI - Sidepanel - Focus transitions close the popup and announce themselves", async () => {
  const pop: Shadowable = byId("history-pop");
  const hides: number[] = [];
  pop.hidePopover = () => hides.push(1);
  calls.length = 0;
  window.dispatchEvent(new window.Event("blur"));
  await tick();
  assert.equal(hides.length, 1, "popup closed on focus loss");
  assert.ok(calls.includes("sendMessage sidebar-no-focus"), "focus loss announced");

  window.dispatchEvent(new window.Event("focus"));
  await tick();
  assert.ok(calls.includes("sendMessage sidebar-focused"), "focus gain announced");
  assert.equal(hides.length, 1, "gaining focus closes nothing");
  delete pop.hidePopover;
});

test("UI - Sidepanel - Navigation mode switch closes an open history popup", async () => {
  const pop: Shadowable = byId("history-pop");
  const hides: number[] = [];
  pop.hidePopover = () => hides.push(1);
  await chrome.storage.onChanged.fire(
    { ui: { oldValue: { historyNav: "traditional" }, newValue: { historyNav: "compact" } } },
    "local",
  );
  await tick();
  assert.equal(hides.length, 1, "mode change hides the popup");

  await chrome.storage.onChanged.fire(
    { ui: { oldValue: { historyNav: "compact", theme: "dark" }, newValue: { historyNav: "compact", theme: "light" } } },
    "local",
  );
  await tick();
  assert.equal(hides.length, 1, "unrelated ui change leaves it open");
  delete pop.hidePopover;
});

test("UI - Sidepanel - Right-click on an arrow with open popup closes it", async () => {
  const back = byId<HTMLButtonElement>("hist-back");
  const pop: Shadowable = byId("history-pop");
  back.disabled = false;
  const hides: number[] = [];
  pop.matches = () => true; // popup open at gesture start
  pop.hidePopover = () => hides.push(1);
  pop.textContent = "sentinel";
  const pointer = (type: string, button: number) => {
    const event: Event & { button?: number } = new window.Event(type, { bubbles: true });
    event.button = button;
    back.dispatchEvent(event);
  };
  pointer("pointerdown", 2);
  pop.matches = () => false; // light dismiss closed it mid-gesture
  pointer("pointerup", 2);
  await tick();
  assert.equal(hides.length, 1, "gesture closes, not reopens");
  assert.equal(pop.textContent, "sentinel", "popup not refilled");

  // popup closed at gesture start: right-click opens as before
  pointer("pointerdown", 2);
  pointer("pointerup", 2);
  await tick();
  assert.ok(pop.querySelector(".hist-head"), "opens when it was closed");
  delete pop.matches;
  delete pop.hidePopover;
});

test("UI - Sidepanel - History entry X sends history-remove with the entry's index", async () => {
  const pop: Shadowable = byId("history-pop");
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2], cursor: 1 } });
  pop.matches = () => true; // "open" so the storage echo fills the rows
  await chrome.storage.onChanged.fire({ tabHistory: {} }, "local");
  await tick();
  const items = pop.querySelectorAll(".hist-item");
  assert.equal(items.length, 2, "one item per entry, each with its X");

  calls.length = 0;
  q(must(items[0]), ".hist-x").click(); // newest-first: top item is stack index 1
  await tick();
  assert.ok(calls.includes("sendMessage history-remove"), "remove message sent");
  pop.matches = () => false;
  delete pop.matches;
});

test("UI - Sidepanel - Escape with open history popover leaves the search alone", () => {
  const search = byId<HTMLInputElement>("search");
  search.value = "abc";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  const pop: Shadowable = byId("history-pop");
  pop.matches = () => true; // happy-dom has no :popover-open — simulate "open"
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(search.value, "abc", "search untouched while popover open (Esc closes popover natively)");
  pop.matches = () => false;
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(search.value, "", "next Escape clears the search as usual");
  delete pop.matches;
});

test("UI - Sidepanel - Scope and sort changes reset scroll and forget saved positions", () => {
  const list = byId("tab-list");
  const filter = (name: string) => q(document, `#filters button[data-filter="${name}"]`).click();
  const select = (id: string, value: string) => {
    const el = byId<HTMLSelectElement>(id);
    el.value = value;
    el.dispatchEvent(new window.Event("change", { bubbles: true }));
  };

  filter("all");
  list.scrollTop = 130;
  select("scope", "current-window");
  assert.equal(list.scrollTop, 0, "scope switch starts at top");

  list.scrollTop = 90;
  filter("awake"); // saves all→90 in the new scope
  filter("all");
  assert.equal(list.scrollTop, 90, "positions saved after the switch still work");

  select("sort", "title");
  assert.equal(list.scrollTop, 0, "sort switch also resets");
  filter("awake");
  assert.equal(list.scrollTop, 0, "old positions forgotten after sort change");

  select("sort", "recent");
  select("scope", "all-windows");
  assert.equal(list.scrollTop, 0, "switching back also resets");
});

test("UI - Sidepanel - Update nudge: dismissible, silent for the same version, back for a newer one", async () => {
  const banner = byId("update-banner");
  await chrome.storage.local.set({ updateAvailable: "9.9.9" });
  await chrome.storage.onChanged.fire({ updateAvailable: {} }, "local");
  await tick();
  assert.equal(banner.hidden, false, "nudge shows");
  assert.match(
    byId("update-restart").textContent,
    /Update 9\.9\.9 ready — click to update or restart Taboom/,
    "text tells the user to click",
  );
  assert.match(
    byId("update-restart").title,
    /restart Taboom and apply the update/,
    "restart tooltip explains the click",
  );
  assert.match(byId("update-dismiss").title, /Closes this notice/, "dismiss tooltip explains the close");

  calls.length = 0;
  byId("update-dismiss").click();
  await tick();
  assert.ok(!calls.includes("runtime.reload"), "dismiss must not restart the extension");
  await chrome.storage.onChanged.fire({ dismissedUpdate: {} }, "local"); // storage echo
  await tick();
  assert.equal(banner.hidden, true, "dismiss hides the nudge");
  const { dismissedUpdate } = await chrome.storage.local.get("dismissedUpdate");
  assert.equal(dismissedUpdate, "9.9.9", "dismissed version remembered");

  await chrome.storage.onChanged.fire({ updateAvailable: {} }, "local"); // same version again
  await tick();
  assert.equal(banner.hidden, true, "same version never re-nudges");

  await chrome.storage.local.set({ updateAvailable: "9.9.10" });
  await chrome.storage.onChanged.fire({ updateAvailable: {} }, "local");
  await tick();
  assert.equal(banner.hidden, false, "a newer version nudges again");

  // clicking the banner text is what applies the update
  calls.length = 0;
  byId("update-restart").click();
  await tick();
  assert.ok(calls.includes("runtime.reload"), "banner click restarts the extension to apply the update");
  await chrome.storage.local.remove(["updateAvailable", "dismissedUpdate"]);
});

test("UI - Sidepanel - Update nudge: ui.hideUpdateBanner suppresses it entirely", async () => {
  const banner = byId("update-banner");
  const { ui } = await chrome.storage.local.get("ui");
  await chrome.storage.local.set({ updateAvailable: "9.9.11", ui: { ...ui, hideUpdateBanner: true } });
  await chrome.storage.onChanged.fire({ updateAvailable: {}, ui: {} }, "local");
  await tick();
  assert.equal(banner.hidden, true, "option keeps the nudge hidden");
  await chrome.storage.local.set({ ui: { ...ui, hideUpdateBanner: false } });
  await chrome.storage.onChanged.fire({ ui: {} }, "local");
  await tick();
  assert.equal(banner.hidden, false, "clearing the option shows it again");
  await chrome.storage.local.remove(["updateAvailable", "dismissedUpdate"]);
  await chrome.storage.onChanged.fire({ updateAvailable: {} }, "local");
  await tick();
});

test("UI - Sidepanel - Search highlights the found tokens in the list", async () => {
  const search = byId<HTMLInputElement>("search");
  search.value = "pull";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  const marks = qa(document, ".row .title mark").map((m) => m.textContent);
  assert.deepEqual(marks, ["Pull"], "matched token wrapped in <mark>, original casing kept");
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  assert.ok(document.querySelector(".row mark") === null, "no marks without a search");
});

test("UI - Sidepanel - Row hover shows the full URL in the custom tip", async () => {
  const row = q(document, ".row");
  assert.ok(row.dataset.tip?.startsWith("https://"), "row carries its url as tip");
  row.dispatchEvent(new window.Event("mouseover", { bubbles: true }));
  const tip = byId("hover-tip");
  assert.equal(tip.hidden, false, "tip visible on row hover");
  assert.equal(tip.textContent, row.dataset.tip, "tip text = tab url");
  byId("tab-list").dispatchEvent(new window.Event("mouseleave"));
  assert.equal(tip.hidden, true);
});

test("UI - Sidepanel - Hover tip highlights the searched tokens inside the URL", async () => {
  const search = byId<HTMLInputElement>("search");
  search.value = "github";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  const row = q(document, ".row");
  row.dispatchEvent(new window.Event("mouseover", { bubbles: true }));
  const tip = byId("hover-tip");
  assert.equal(tip.hidden, false);
  const marks = qa(tip, "mark").map((m) => m.textContent);
  assert.deepEqual(marks, ["github"], "matched token marked inside the tip URL");
  assert.equal(tip.textContent, row.dataset.tip, "full url still shown");
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  // rows were rebuilt by the render — hover the fresh one, not the detached ref
  q(document, ".row").dispatchEvent(new window.Event("mouseover", { bubbles: true }));
  assert.equal(tip.querySelectorAll("mark").length, 0, "no marks without a search");
});

test("UI - Sidepanel - Fuzzy checkbox by the search box drives experimental_fuzzySearch", async () => {
  const label = byId("fuzzy-label");
  // visible only when the experimental opt-in itself flipped the flag on
  const offered =
    TEST_EXPERIMENTAL && RAW_FEATURES.FUZZY_SEARCH?.enabled !== true && TEST_FEATURES.FUZZY_SEARCH?.enabled === true;
  assert.equal(label.hidden, !offered, "visible only via the experimental opt-in");
  if (!offered) {
    return;
  }
  const box = byId<HTMLInputElement>("fuzzy-toggle");
  assert.equal(box.checked, true, "defaults on");
  calls.length = 0;
  box.checked = false;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("storage.set") && c.includes('"experimental_fuzzySearch":false')),
    "pref persisted from the sidepanel",
  );
  box.checked = true;
  box.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
});

test("UI - Sidepanel - Closing one tab keeps the rest of the selection", async () => {
  // clean slate — earlier tests may leave scope/filter narrowed
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const scope = byId<HTMLSelectElement>("scope");
  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  q(document, '#filters button[data-filter="all"]').click();
  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.match(byId("bulk-count").textContent, /3 selected/);

  // row X close: only the closed tab leaves the selection
  q(document, '.row[data-tab-id="3"] [data-action="close"]').click();
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.remove 3")),
    "close issued",
  );
  assert.match(byId("bulk-count").textContent, /2 selected/, "others still selected");

  // tab closed outside the panel: stale id pruned on refresh, rest survives
  const external = tabs.splice(1, 1)[0]!; // tab id 2 disappears from chrome
  await chrome.tabs.onRemoved.fire(2, {});
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  assert.match(byId("bulk-count").textContent, /1 selected/, "stale id pruned");

  tabs.splice(1, 0, external); // restore fixture
  byId("bulk-clear").click();
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Drag a tab onto another window's row moves it there", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  calls.length = 0;
  // tab 1 lives in window 1; tab 3 in window 2 — drop tab 1 anywhere on window 2's tabs
  rowOf(1).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  rowOf(3).dispatchEvent(new window.Event("dragover", { bubbles: true }));
  assert.ok(rowOf(3).classList.contains("drop-target"), "target row highlighted");
  rowOf(3).dispatchEvent(new window.Event("drop", { bubbles: true }));
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.move 1") && c.includes('"windowId":2')),
    "moved into window 2",
  );
  tabs[0]!.windowId = 1; // restore fixture
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Temporary protection / keep-alive (T-0157): duration submenus send hours, the parent click none; temporary badges and the time left in the tip", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const HOUR = 3_600_000;
  const open = () => rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const submenuOf = (label: string) => {
    const parent = must(qa(menu, ".ctx-item").find((el) => el.textContent === `${label} ▸`));
    return must(parent.nextElementSibling as HTMLElement | null);
  };
  open();
  const protectDomain = submenuOf("Protect domain");
  assert.deepEqual(
    qa(protectDomain, ".ctx-item").map((el) => el.textContent),
    DURATIONS,
  );
  assert.ok(
    q(protectDomain, ".ctx-item").nextElementSibling?.classList.contains("ctx-divider"),
    "a divider between Always and the durations",
  );
  must(qa(protectDomain, ".ctx-item").find((el) => el.textContent === "6 hours")).click();
  await tick();
  await tick();
  assert.deepEqual(messages.at(-1), { type: "protect-hosts", hosts: ["github.com"], hours: 6 });
  open();
  must(qa(submenuOf("Protect URL"), ".ctx-item").find((el) => el.textContent === "1 day")).click();
  await tick();
  await tick();
  assert.deepEqual(messages.at(-1), { type: "protect-urls", urls: ["https://github.com/pr/1"], hours: 24 });
  open();
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Protect domain ▸")).click();
  await tick();
  await tick();
  assert.deepEqual(messages.at(-1), { type: "protect-hosts", hosts: ["github.com"] }, "the parent itself = Always");
  assert.equal(menu.hidden, true, "the parent click runs the action and closes the menu");
  if (KEEP_ALIVE_ON) {
    open();
    must(qa(submenuOf("Keep alive domain"), ".ctx-item").find((el) => el.textContent === "1 week")).click();
    await tick();
    await tick();
    assert.deepEqual(messages.at(-1), { type: "keep-alive-set", tabIds: [1], kept: true, scope: "site", hours: 168 });
  }
  // the worker wrote temporary entries: the badges say so, the tip adds the time left
  const now = Date.now();
  await chrome.storage.local.set({
    protectionRules: [{ id: "temp", type: "host", pattern: "github.com", expiresAt: now + 5 * HOUR + 30 * 60_000 }],
    keepAlive: [
      { url: "https://github.com/pr/1", title: "PR", minutes: 25, nextReload: now + HOUR, expiresAt: now + 2 * HOUR },
    ],
  });
  await chrome.storage.onChanged.fire({ protectionRules: {}, keepAlive: {} }, "local");
  await settle();
  const labels = () => qa(rowOf(1), ".badge").map((el) => el.textContent);
  assert.ok(labels().includes("temporary protected"), `badge: ${labels().join(", ")}`);
  assert.ok(!labels().includes("protected"));
  assert.match(rowOf(1).dataset.tipBadges ?? "", /"temporary protected · 5h 29m left","ok"/);
  if (KEEP_ALIVE_ON) {
    assert.ok(labels().includes("temporary keep alive"), `badge: ${labels().join(", ")}`);
    assert.match(rowOf(1).dataset.tipBadges ?? "", /"temporary keep alive · 1h 59m left","ok"/);
  }
  // a permanent rule beside a temporary one: plain "protected"; an expired one (not swept yet): nothing
  await chrome.storage.local.set({
    protectionRules: [
      { id: "temp", type: "host", pattern: "github.com", expiresAt: now + HOUR },
      { id: "forever", type: "url", pattern: "https://github.com/pr/1" },
    ],
  });
  await chrome.storage.onChanged.fire({ protectionRules: {} }, "local");
  await settle();
  assert.ok(labels().includes("protected") && !labels().includes("temporary protected"), "permanent wins");
  await chrome.storage.local.set({
    protectionRules: [{ id: "temp", type: "host", pattern: "github.com", expiresAt: now - 1 }],
    keepAlive: [],
  });
  await chrome.storage.onChanged.fire({ protectionRules: {}, keepAlive: {} }, "local");
  await settle();
  assert.ok(!labels().some((label) => /protected|keep alive/.test(label)), "expired: no badge");
  // a disabled rule (Settings → On unticked): "protected" struck through while the panel shows disabled things, nothing otherwise
  await chrome.storage.local.set({
    protectionRules: [{ id: "off", type: "host", pattern: "github.com", disabled: true }],
  });
  await chrome.storage.onChanged.fire({ protectionRules: {} }, "local");
  await settle();
  const offBadge = must(qa(rowOf(1), ".badge").find((el) => el.textContent === "protected"));
  assert.ok(offBadge.classList.contains("off"), "disabled: the badge stays, struck through");
  assert.match(rowOf(1).dataset.tipBadges ?? "", /"protected","ok off"/);
  await chrome.storage.local.set({ settings: { showDisabledInPanel: false } });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  assert.ok(!labels().includes("protected"), "setting off: hidden");
  await chrome.storage.local.set({ settings: {} });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  await chrome.storage.local.set({ protectionRules: [{ id: "r1", type: "host", pattern: "mail.google.com" }] });
  await chrome.storage.onChanged.fire({ protectionRules: {} }, "local");
  await settle();
});

test("UI - Sidepanel - Right-click row offers move-to-window menu (selection-aware)", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(menu.hidden, false, "menu opens on row right-click");
  const items = qa(menu, ".ctx-item").map((el) => el.textContent);
  assert.deepEqual(
    items,
    [
      ...(TAB_NAMES_ON ? ["Rename tab…"] : []), // a single tab's name, before Copy URL
      "Copy URL",
      "Duplicate tab",
      "Snooze",
      "Wake",
      "Pin",
      ...(TAB_AUDIO_ON ? ["Mute"] : []),
      "Close",
      // protection is its own section under Close; Protect / Keep alive open a duration submenu
      // (its items follow the parent in the DOM)
      "Protect domain ▸",
      ...DURATIONS,
      "Protect URL ▸",
      ...DURATIONS,
      // no Unprotect: nothing protects this tab (row 3, mail.google.com, gets it — see the actions test)
      // KEEP_ALIVE: the setting defaults to on, so the experimental pass shows the mark item
      ...(KEEP_ALIVE_ON ? ["Keep alive domain ▸", ...DURATIONS, "Keep alive URL ▸", ...DURATIONS] : []),
      // TAGS: the two picker entries (a new tag is made inside the picker)
      ...(TAGS_ON ? ["Tag domain…", "Tag URL…"] : []),
      "Move tab to ▸",
      "Window #2",
      "New window",
      // TAB_GROUPS: move-to-group submenu (fixture has one group) — flag on in
      // shipped+experimental; the disabled pass hides it
      ...(TEST_FEATURES.TAB_GROUPS?.enabled === true ? ["Move to group ▸", "work", "New group…"] : []),
      // PARKED_WINDOWS: nothing parked yet, so the only target is a new parked window
      ...(PARKED_ON ? ["Park tab ▸", "New parked window…"] : []),
      // SPLIT_VIEW: the row below (Inbox: pinned, other window — brought over on split) as a
      // partner; nothing above the first row. Recently used order is 1, 3, 2
      ...(SPLIT_ON ? ["Split with next tab (next window)"] : []),
    ],
    "bulk actions first, then the Move-to dropdown (own window excluded)",
  );
  const submenu = q(menu, ".ctx-submenu:not(.tags):not(.durations)"); // TAGS adds its own submenu before Move tab to
  assert.equal(submenu.hidden, true, "move targets folded by default");
  const moveToggle = must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith("Move tab to")));
  moveToggle.dispatchEvent(new window.Event("mouseenter"));
  assert.equal(submenu.hidden, true, "not yet — hover-intent delay");
  await new Promise((resolve) => setTimeout(resolve, 600)); // > SUBMENU_HOVER_DELAY_MS (500)
  assert.equal(submenu.hidden, false, "hover auto-expands the dropdown after the delay");
  assert.equal(q(moveToggle, ".ctx-caret").textContent, "▾", "caret shows expanded state");
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Snooze")).dispatchEvent(
    new window.Event("mouseover", { bubbles: true }),
  );
  assert.equal(submenu.hidden, false, "hovering plain actions keeps it expanded");
  assert.equal(q(moveToggle, ".ctx-caret").textContent, "▾", "caret stays expanded");
  moveToggle.click();
  assert.equal(submenu.hidden, true, "click folds it");
  moveToggle.click();
  assert.equal(submenu.hidden, false, "click again expands the dropdown");
  assert.equal(menu.hidden, false, "menu itself stays open");

  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Window #2")).click();
  await tick();
  await tick();
  assert.equal(menu.hidden, true, "menu closes after picking");
  assert.ok(
    calls.some((c) => c.startsWith("tabs.move 1") && c.includes('"windowId":2')),
    "move issued to the picked window",
  );
  tabs[0]!.windowId = 1;

  // bulk: right-clicking a selected row moves the whole selection to a new window
  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const moveBtn = qa(menu, ".ctx-item").find((el) => el.textContent.startsWith("Move 3 tabs to"));
  assert.ok(moveBtn, "dropdown label counts the selection");
  moveBtn.click();
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "New window")).click();
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("windows.create") && c.includes('"tabId":')),
    "new window around first tab",
  );
  assert.ok(
    calls.some((c) => c.startsWith("tabs.move") && c.includes('"windowId":900')),
    "rest follow into it",
  );
  assert.equal(must(tabs.find((tab) => tab.id === 3)).pinned, true, "pinned tab stays pinned across the window move");
  for (const tab of tabs) {
    tab.windowId = tab.id === 3 ? 2 : 1; // restore fixture
  }
  byId("bulk-clear").click();
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Context menu actions act on the clicked tab / whole selection", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const pick = (label: string) => must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith(label))).click();

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Snooze");
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage snooze-tabs"), "snooze via service worker");
  assert.equal(menu.hidden, true, "menu closes after action");

  calls.length = 0;
  rowOf(2).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Wake");
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.reload 2")),
    "wake reloads the discarded tab",
  );

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Protect domain");
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage protect-hosts"), "protect domain via service worker");

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Protect URL");
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage protect-urls"), "protect exact url via service worker");

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Pin");
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"pinned":true')),
    "pin via tabs.update",
  );

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!qa(menu, ".ctx-item").some((el) => el.textContent === "Pin"), "pinned tab: no Pin entry");
  pick("Unpin");
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"pinned":false')),
    "unpin via tabs.update",
  );
  must(tabs.find((t) => t.id === 1)).pinned = false; // restore fixture

  // a single row toggles per rule kind: a host rule covers Inbox, so its menu offers Unprotect domain
  // in place of Protect domain ▸ (Protect URL ▸ stays: no address rule yet); row 1 has neither
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(
    !qa(menu, ".ctx-item").some((el) => el.textContent?.startsWith("Unprotect")),
    "unprotected tab: no Unprotect entry of any kind",
  );
  rowOf(3).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const inboxItems = qa(menu, ".ctx-item").map((el) => el.textContent);
  assert.ok(inboxItems.includes("Unprotect domain"), "host rule: Unprotect domain");
  assert.ok(!inboxItems.includes("Protect domain ▸"), "…in place of Protect domain");
  assert.ok(inboxItems.includes("Protect URL ▸"), "no address rule: Protect URL stays");
  assert.ok(!inboxItems.includes("Unprotect"), "no plain Unprotect on a single row");
  calls.length = 0;
  pick("Unprotect domain");
  await tick();
  await tick();
  assert.deepEqual(messages.at(-1), { type: "unprotect-urls", urls: ["https://mail.google.com/inbox"], kind: "host" });
  // an address rule on row 1: Unprotect URL in place of Protect URL ▸, Protect domain ▸ stays
  await chrome.storage.local.set({
    protectionRules: [
      { id: "r1", type: "host", pattern: "mail.google.com" },
      { id: "u1", type: "url", pattern: "https://github.com/pr/1" },
    ],
  });
  await chrome.storage.onChanged.fire({ protectionRules: {} }, "local");
  await new Promise((resolve) => setTimeout(resolve, 250));
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const prItems = qa(menu, ".ctx-item").map((el) => el.textContent);
  assert.ok(prItems.includes("Unprotect URL") && !prItems.includes("Protect URL ▸"), "address rule: Unprotect URL");
  assert.ok(prItems.includes("Protect domain ▸"), "no host rule: Protect domain stays");
  pick("Unprotect URL");
  await tick();
  assert.deepEqual(messages.at(-1), { type: "unprotect-urls", urls: ["https://github.com/pr/1"], kind: "url" });
  await chrome.storage.local.set({ protectionRules: [{ id: "r1", type: "host", pattern: "mail.google.com" }] });
  await chrome.storage.onChanged.fire({ protectionRules: {} }, "local");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.ok(calls.includes("sendMessage unprotect-urls"), "unprotect via service worker");

  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Close");
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.remove 1")),
    "close removes only the clicked tab",
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Context menu Duplicate tab duplicates the clicked tab / whole selection", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const pick = (label: string) => must(qa(menu, ".ctx-item").find((el) => el.textContent === label)).click();
  const duplicated = () => calls.filter((call) => call.startsWith("tabs.duplicate"));
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Duplicate tab");
  await tick();
  await tick();
  assert.deepEqual(duplicated(), ["tabs.duplicate 1"], "the clicked tab only");

  byId<HTMLInputElement>("select-all").click();
  const count = document.querySelectorAll(".row").length;
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick(`Duplicate ${count} tabs`);
  await tick();
  await tick();
  assert.equal(duplicated().length, count, "one call per selected tab");
  assert.equal(document.querySelectorAll(".row input:checked").length, 0, "the selection is consumed, as by Pin");
});

test("UI - Sidepanel - Context menu Copy URL copies the clicked tab / whole selection, keeps the selection", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const pick = (label: string) => must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith(label))).click();
  const copied: string[] = [];
  // the test DOM has no clipboard; the page only needs writeText
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });

  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Copy URL");
  await tick();
  assert.deepEqual(copied, ["https://github.com/pr/1"], "clicked tab's url");
  assert.equal(byId("toast").textContent, "URL copied");
  assert.equal(menu.hidden, true, "menu closes after action");

  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  copied.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Copy 3 URLs");
  await tick();
  assert.equal(copied.length, 1, "one clipboard write");
  assert.deepEqual(copied[0]?.split("\n").sort(), [
    "https://github.com/pr/1",
    "https://mail.google.com/inbox",
    "https://youtube.com/watch",
  ]);
  assert.equal(byId("toast").textContent, "3 URLs copied");
  assert.equal(qa(document, ".row input:checked").length, 3, "copy is not an action on the tabs: selection survives");
  byId("bulk-clear").click();
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Context menu closes on selection change, outside click, window blur", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");

  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(menu.hidden, false, "menu open over the selection");
  byId("bulk-clear").click(); // unselect all = click outside + re-render
  assert.equal(menu.hidden, true, "unselecting closes the menu");

  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(menu.hidden, false);
  window.dispatchEvent(new window.Event("blur")); // clicked another window/tab
  assert.equal(menu.hidden, true, "focus loss closes the menu");
});

test("UI - Sidepanel - groupByWindowTabsOrder reorders tabs inside window groups", async () => {
  const select = byId<HTMLSelectElement>("sort");
  select.value = "window";
  select.dispatchEvent(new window.Event("change", { bubbles: true }));
  const titles = () => qa(document, ".row .title").map((el) => el.textContent);
  assert.deepEqual(titles(), ["My Pull Request", "⏸ Some Video", "Inbox"], "recent within window 1");

  const { ui } = await chrome.storage.local.get("ui");
  await chrome.storage.local.set({ ui: { ...ui, groupByWindowTabsOrder: "title-desc" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  assert.deepEqual(titles(), ["⏸ Some Video", "My Pull Request", "Inbox"], "titles Z-A within window 1");

  await chrome.storage.local.set({ ui: { ...ui, groupByWindowTabsOrder: "recent" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  select.value = "recent";
  select.dispatchEvent(new window.Event("change", { bubbles: true }));
});

test("UI - Sidepanel - Window header right-click: window-wide actions + Change order dropdown", async () => {
  const sort = byId<HTMLSelectElement>("sort");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  const menu = byId("ctx-menu");
  const header = document.querySelector('.group-header[data-window-id="1"]');
  assert.ok(header, "window header carries its windowId");
  header.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(menu.hidden, false, "menu opens on header right-click");
  const items = qa(menu, ".ctx-item").map((el) => el.textContent);
  const NAMES_ON = TEST_FEATURES.WINDOW_NAMES?.enabled === true;
  assert.deepEqual(
    items,
    [
      // WINDOW_NAMES puts focus/rename/color on top (+ 8 palette swatches and
      // Auto); Focus window only for non-current windows (header 1 IS current)
      ...(NAMES_ON
        ? [
            "Pin window",
            "Rename window…",
            "Window color ▸",
            "Red",
            "Teal",
            "Yellow",
            "Green",
            "Purple",
            "Pink",
            "Gray",
            "Gold",
            "Auto",
          ]
        : []),
      ...(PARKED_ON ? ["Park window…"] : []),
      "Snooze 2 tabs",
      "Wake 2 tabs",
      "Pin 2 tabs",
      ...(TAB_AUDIO_ON ? ["Mute 2 tabs"] : []),
      "Close 2 tabs", // both unpinned → no Unpin offered
      "Protect domain 2 tabs",
      "Protect URL 2 tabs", // no Unprotect: neither tab of window 1 is protected
      "Tabs Order ▸",
      "Recently used",
      "Same as window",
      "Title sorted A-Z",
      "Title sorted Z-A",
    ],
    "actions cover the window's visible tabs; order dropdown follows",
  );
  if (NAMES_ON) {
    // accordion: opening one submenu folds the other
    const toggles = qa(menu, ".ctx-item.ctx-move");
    const orderToggle = must(toggles.find((el) => el.textContent.startsWith("Tabs Order")));
    const colorToggle = must(toggles.find((el) => el.textContent.startsWith("Window color")));
    // the submenu each toggle folds / expands
    const submenuOf = (toggle: HTMLElement) => must<HTMLElement>(toggle.nextElementSibling as HTMLElement | null);
    orderToggle.dispatchEvent(new window.Event("mouseenter"));
    await new Promise((resolve) => setTimeout(resolve, 600)); // > SUBMENU_HOVER_DELAY_MS (500)
    assert.equal(submenuOf(orderToggle).hidden, false, "Tabs Order expands");
    colorToggle.dispatchEvent(new window.Event("mouseenter"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(submenuOf(colorToggle).hidden, false, "Window color expands");
    assert.equal(submenuOf(orderToggle).hidden, true, "Tabs Order folds (accordion)");
    colorToggle.click(); // fold again for the assertions below
  }
  const currentItems = qa(menu, ".ctx-item.current").map((el) => el.textContent);
  // WINDOW_NAMES: unset window color marks the "Auto" swatch current too
  assert.deepEqual(currentItems, [...(NAMES_ON ? ["Auto"] : []), "Recently used"], "current order highlighted");

  // picking an order persists ui.groupByWindowTabsOrder and reorders the group live
  calls.length = 0;
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Title sorted Z-A")).click();
  await tick();
  assert.equal(menu.hidden, true, "menu closes after picking");
  assert.ok(
    calls.some((c) => c.startsWith("storage.set") && c.includes('"groupByWindowTabsOrder":"title-desc"')),
    "option persisted — options page will mirror it",
  );
  const titles = qa(document, ".row .title").map((el) => el.textContent);
  assert.deepEqual(titles.slice(0, 2), ["⏸ Some Video", "My Pull Request"], "window 1 reordered Z-A");

  // reopening shows the new current selection
  q(document, '.group-header[data-window-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(
    qa(menu, ".ctx-item.current").map((el) => el.textContent),
    [...(NAMES_ON ? ["Auto"] : []), "Title sorted Z-A"],
    "highlight follows the stored option",
  );

  // restore fixture state
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Recently used")).click();
  await tick();

  // with a selection inside the window, header actions target only the selected tabs
  q(document, '.row[data-tab-id="1"] input').click(); // toggles checked + fires click
  q(document, '.group-header[data-window-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const actionLabels = qa(menu, ".ctx-item")
    .map((el) => el.textContent)
    .filter((t) => /^(Snooze|Wake|Protect domain|Protect URL|Unprotect|Close)( \d+ tabs?)?$/.test(t));
  assert.deepEqual(
    actionLabels,
    ["Snooze 1 tab", "Wake 1 tab", "Close 1 tab", "Protect domain 1 tab", "Protect URL 1 tab"],
    "1 of 2 selected — actions name the single-tab scope explicitly",
  );
  calls.length = 0;
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Close 1 tab")).click();
  await tick();
  await tick();
  assert.ok(calls.includes("tabs.remove 1"), "only the selected tab closed");
  byId("bulk-clear").click();
  await new Promise((resolve) => setTimeout(resolve, 200));

  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
});

test("UI - Sidepanel - Same-as-window mode: in-window drag reorder; cross-window drop keeps position", async () => {
  const sort = byId<HTMLSelectElement>("sort");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);

  // recency order: a same-window row is NOT a reorder target
  rowOf(1).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  rowOf(2).dispatchEvent(new window.Event("dragover", { bubbles: true }));
  assert.ok(!rowOf(2).classList.contains("drop-target"), "no in-window reorder outside same-as-window");
  rowOf(1).dispatchEvent(new window.Event("dragend", { bubbles: true }));

  const { ui } = await chrome.storage.local.get("ui");
  await chrome.storage.local.set({ ui: { ...ui, groupByWindowTabsOrder: "same-as-window" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce

  // in-window reorder: drop lands at the target row's strip position
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  rowOf(2).dispatchEvent(new window.Event("dragover", { bubbles: true }));
  assert.ok(rowOf(2).classList.contains("drop-target"), "same-window row is a valid target now");
  rowOf(2).dispatchEvent(new window.Event("drop", { bubbles: true }));
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.move 1") && c.includes('"windowId":1') && c.includes('"index":1')),
    "reordered to the target row's position",
  );

  // cross-window row drop: the new position is preserved, not appended
  calls.length = 0;
  rowOf(2).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  rowOf(3).dispatchEvent(new window.Event("drop", { bubbles: true }));
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.move 2") && c.includes('"windowId":2') && c.includes('"index":0')),
    "moved into window 2 at the drop row's position",
  );

  // restore fixture
  tabs[0]!.index = 0;
  tabs[1]!.windowId = 1;
  tabs[1]!.index = 1;
  await chrome.storage.local.set({ ui: { ...ui, groupByWindowTabsOrder: "recent" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
});

test("UI - Sidepanel - WINDOW_NAMES: named headers, custom dots, overview list, inline rename", {
  skip: !(TEST_FEATURES.WINDOW_NAMES?.enabled === true), // "WINDOW_NAMES disabled in features.json"
  timeout: 15_000, // two focus-settle waits (focusBackToWindowOne) on top of a long test
}, async () => {
  // third window named "Alpha" — proves the overview sorts others by name
  tabs.push({
    id: 99,
    windowId: 3,
    index: 0,
    active: true,
    discarded: false,
    pinned: false,
    audible: false,
    url: "https://alpha.example.com/",
    title: "Alpha Tab",
    lastAccessed: NOW,
  });
  await chrome.storage.session.set({ windowSessionMap: { 1: "w-t1", 2: "w-t2", 3: "w-t3" } });
  await chrome.storage.local.set({
    windowProfiles: {
      "w-t1": { chromeWindowId: 1, name: "Research", updatedAt: Date.now() },
      "w-t2": { chromeWindowId: 2, color: "#123456", updatedAt: Date.now() },
      "w-t3": { chromeWindowId: 3, name: "Alpha", updatedAt: Date.now() },
    },
  });
  const sort = byId<HTMLSelectElement>("sort");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce

  const labels = qa(document, ".group-header .group-label").map((el) => el.textContent);
  // sidebar groups: current first, then ABC by display name ("Alpha" < "Window #2")
  assert.deepEqual(labels, ["Research — Current #1", "Alpha", "Window #2"], "custom name on the header");
  const header2 = q(document, '.group-header[data-window-id="2"]');
  assert.equal(q(header2, ".win-dot").style.background, "#123456", "custom dot color");
  assert.ok(header2.querySelector(".group-menu-btn"), "⋯ window-actions button present");

  // windows popover (S2): button visible, rows with stats; click focuses
  const winBtn = byId<HTMLButtonElement>("win-list-btn");
  assert.equal(winBtn.hidden, false, "windows-list button visible with the flag on");
  winBtn.click(); // fills the popover (popovertarget handles show/hide natively)
  await tick();
  const pop = byId("windows-pop");
  // fixture has a Chrome group and a pinned tab → view switcher shows all three
  assert.deepEqual(
    qa(pop, ".win-view").map((el) => el.textContent),
    ["Windows (3)", "Groups (1)", "Pins (1)"],
    "view tabs with counts",
  );
  assert.match(q(pop, ".win-view.on").textContent, /Windows \(3\)/, "Windows selected by default");
  const rows = qa(pop, ".win-row");
  assert.deepEqual(
    rows.map((el) => q(el, ".win-title").textContent),
    ["Research — Current #1", "Alpha", "Window #2"],
    "current first, then others ABC by display name (Alpha before Window #2)",
  );
  assert.deepEqual(
    rows.map((el) => q(el, ".win-stats").textContent),
    ["2 tabs · 1 awake · 1 snoozed", "1 tab · 1 awake · 0 snoozed", "1 tab · 1 awake · 0 snoozed"],
  );
  assert.ok(must(rows[0]).classList.contains("current"), "current window row emphasized");
  assert.match(
    must(rows[0]).title,
    /Research — Current #1\n2 tabs · 1 awake · 1 snoozed\n0 pinned · 0 audible\nActive tab: My Pull Request/,
    "hover tooltip carries full name + stats + active tab",
  );
  calls.length = 0;
  must(rows[1]).click(); // "Alpha" = window 3
  await tick();
  assert.ok(calls.includes("windows.update 3"), "popover row click focuses the window");

  // right-click a popover row → the slim window-scoped menu (no tab actions)
  must(rows[2]).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const ctx = byId("ctx-menu");
  assert.equal(ctx.hidden, false, "window menu opens from a popover row");
  assert.equal(q(ctx, ".ctx-title").textContent, "Window #2", "menu header names the window");
  assert.deepEqual(
    qa(ctx, ".ctx-item").map((el) => el.textContent),
    [
      "Focus window",
      "Pin window",
      "Rename window…",
      "Window color ▸",
      "Red",
      "Teal",
      "Yellow",
      "Green",
      "Purple",
      "Pink",
      "Gray",
      "Gold",
      "Auto",
      ...(PARKED_ON ? ["Park window…"] : []),
    ],
    "only rename/color/focus — no bulk actions, no Tabs Order",
  );
  q(ctx, ".ctx-close").click();
  assert.equal(ctx.hidden, true, "corner X closes the menu");

  // each row carries a ⋯ trigger for the same menu (no right-click needed)
  const menuBtns = qa(pop, ".win-menu-btn");
  assert.equal(menuBtns.length, rows.length, "one ⋯ per window row");
  must(menuBtns[1]).click();
  assert.equal(ctx.hidden, false, "⋯ opens the window menu");

  // rename from the windows list edits IN the popover row, not the header
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename window…")).click();
  const listInput = pop.querySelector<HTMLInputElement>(".rename-input");
  assert.ok(listInput, "input replaces the row's name inside the popover");
  listInput.value = "Beta";
  calls.length = 0;
  listInput.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage window-rename"), "in-list rename sent to the service worker");
  document.body.click();

  // inline rename: ctx menu entry swaps the label for an input; Enter commits
  q(document, '.group-header[data-window-id="2"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const menu = byId("ctx-menu");
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Rename window…")).click();
  const input = document.querySelector<HTMLInputElement>(".rename-input");
  assert.ok(input, "label replaced by input");
  input.value = "Media";
  calls.length = 0;
  input.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage window-rename"), "rename sent to the service worker");

  // the Alpha row click above asked Chrome to focus window 3, which the panel shows as current
  // until a real focus change: window 1 back before the window labels are read
  await focusBackToWindowOne();
  // "Move tab to" targets follow the windows-list order: ABC by display name…
  const moveTargets = () => {
    q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    const names = qa(q(ctx, ".ctx-submenu:not(.tags):not(.durations)"), ".ctx-item").map((el) => el.textContent);
    document.body.click();
    return names;
  };
  assert.deepEqual(moveTargets(), ["Alpha", "Window #2", "New window"], "ABC, not Chrome's window order");

  // pin window 2 → sorts above Alpha despite the name; 📌 marker; Unpin label
  const { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  windowProfiles["w-t2"] = { ...windowProfiles["w-t2"], pinnedWindow: true };
  await chrome.storage.local.set({ windowProfiles });
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  winBtn.click(); // refill
  await tick();
  assert.deepEqual(
    qa(pop, ".win-row .win-title").map((el) => el.textContent),
    ["Research — Current #1", "Window #2", "Alpha"],
    "pinned window jumps above the ABC block, current stays first",
  );
  assert.ok(pop.querySelector('.win-row[data-window-id="2"] .win-pin'), "pinned row carries the marker");
  assert.deepEqual(moveTargets(), ["Window #2", "Alpha", "New window"], "…with pinned windows lifted above");
  winBtn.click(); // the menu's click-away closed the popover — reopen
  await tick();
  q(must(q(pop, '.win-row[data-window-id="2"]').parentElement), ".win-menu-btn").click();
  assert.ok(
    qa(ctx, ".ctx-item").some((el) => el.textContent === "Unpin window"),
    "menu offers Unpin for a pinned window",
  );
  document.body.click();

  // view switch closes an open window menu and cancels a rename in progress
  winBtn.click();
  await tick();
  const viewBtn = (name: string) => must(qa(pop, ".win-view").find((el) => el.textContent.startsWith(name)));
  q(pop, ".win-menu-btn").click();
  assert.equal(ctx.hidden, false, "⋯ opens the window menu");
  viewBtn("Groups").click();
  assert.equal(ctx.hidden, true, "view switch closes the window menu");
  viewBtn("Windows").click();
  q(pop, ".win-menu-btn").click();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename window…")).click();
  q<HTMLInputElement>(pop, ".rename-input").value = "Nope";
  calls.length = 0;
  const press = new window.Event("mousedown", { bubbles: true, cancelable: true });
  viewBtn("Groups").dispatchEvent(press);
  assert.equal(press.defaultPrevented, true, "press keeps focus — no blur-commit, no refill mid-press");
  assert.ok(pop.querySelector(".rename-input"), "rename survives the press, the click cancels it");
  viewBtn("Groups").click();
  await tick();
  await tick();
  assert.match(q(pop, ".win-view.on").textContent, /^Groups/, "view switched");
  assert.ok(!calls.includes("sendMessage window-rename"), "view switch cancels the rename, nothing sent");
  assert.ok(document.querySelector(".rename-input") === null, "rename input gone");
  document.body.click();

  // Groups view: group row navigates to the group's first tab
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();
  await tick();
  const groupRow = pop.querySelector('.win-row[data-tab-group-id="7"]');
  assert.ok(groupRow, "group listed");
  assert.equal(q(groupRow, ".win-title").textContent, "work");
  assert.ok(groupRow.querySelector(".tg-square"), "square marker");
  assert.equal(
    q(groupRow, ".win-stats").textContent,
    "0 tabs · 0 awake · 0 snoozed",
    "same stats shape as the Windows view",
  );

  // rename from the Groups view edits IN the popover row, like the Windows view
  q(must(groupRow.parentElement), ".win-menu-btn").click();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename group…")).click();
  const groupInput = pop.querySelector<HTMLInputElement>('.win-row[data-tab-group-id="7"] .rename-input');
  assert.ok(groupInput, "input replaces the group's name inside the popover");
  assert.equal(groupInput.value, "work");
  groupInput.value = "play";
  calls.length = 0;
  groupInput.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  assert.ok(calls.includes('tabGroups.update 7 {"title":"play"}'), "in-list group rename sent to Chrome");
  await chrome.tabGroups.update(7, { title: "work" }); // shared fixture — later tests pick "work"
  assert.match(q(pop, ".win-view.on").textContent, /^Groups/, "popover stays on Groups");
  assert.ok(pop.querySelector(".rename-input") === null, "input gone after commit");

  // bottom "+ New group…" row: inline name input. Esc / empty name create nothing…
  const newGroupInput = () => {
    q(pop, ".win-row.win-new").click();
    return pop.querySelector<HTMLInputElement>(".win-row.win-new .rename-input");
  };
  // assert.ok, not equal: a failing equal would inspect whole DOM nodes
  assert.ok(
    pop.querySelector(".win-item:last-child .win-row")?.classList.contains("win-new"),
    "new-group row sits at the bottom of the list",
  );
  calls.length = 0;
  const emptyName = newGroupInput();
  assert.ok(emptyName, "click swaps the label for a name input");
  emptyName.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("tabs.group")), "empty name: no group created");
  assert.ok(pop.querySelector(".win-row.win-new"), "row back in place");
  // …a name opens a background New Tab in the current window and groups THAT
  // (Chrome has no empty groups) — the active tab AND a sidebar selection are left alone
  const selectAllBox = byId<HTMLInputElement>("select-all");
  selectAllBox.checked = true;
  selectAllBox.dispatchEvent(new window.Event("change", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();
  calls.length = 0;
  const named = must(newGroupInput());
  named.value = "reading";
  named.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  assert.ok(calls.includes('tabs.create {"windowId":1,"active":false}'), "background New Tab in the current window");
  const created = must(tabs.find((t) => (t.id ?? 0) >= 1000));
  assert.ok(calls.includes(`tabs.group ${created.id} new`), "the new tab is what gets grouped");
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.group")),
    [`tabs.group ${created.id} new`],
    "nothing else grouped — not the active tab, not the selected tabs",
  );
  byId("bulk-clear").click();
  assert.ok(calls.includes('tabGroups.update 900 {"title":"reading"}'), "group named from the input");
  assert.match(q(pop, ".win-view.on").textContent, /^Groups/, "popover stays on Groups");
  tabs.splice(tabs.indexOf(created), 1); // restore fixture
  await chrome.tabs.onUpdated.fire(1, { groupId: -1 });
  await new Promise((resolve) => setTimeout(resolve, 200));

  // the press that ends an inline edit only ends the edit: clicking a group row to
  // commit the new-group name must not ALSO navigate to that group / close the popover
  const realHide = pop.hidePopover;
  pop.hidePopover = () => calls.push("hidePopover"); // what a group-row click does first
  const pressed = must(newGroupInput());
  pressed.value = "later";
  calls.length = 0;
  const workRow = q(pop, '.win-row[data-tab-group-id="7"]');
  workRow.dispatchEvent(new window.Event("mousedown", { bubbles: true }));
  pressed.dispatchEvent(new window.Event("blur"));
  workRow.dispatchEvent(new window.Event("mouseup", { bubbles: true }));
  workRow.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.group")),
    "the edit still commits",
  );
  assert.ok(!calls.includes("hidePopover"), "committing click does not activate the row under it");
  // …and only that one click is swallowed
  calls.length = 0;
  const workRowAgain = q(pop, '.win-row[data-tab-group-id="7"]');
  workRowAgain.dispatchEvent(new window.Event("mousedown", { bubbles: true }));
  workRowAgain.dispatchEvent(new window.Event("mouseup", { bubbles: true }));
  workRowAgain.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  assert.ok(calls.includes("hidePopover"), "next click works normally");
  pop.hidePopover = realHide;
  tabs.splice(
    tabs.findIndex((t) => (t.id ?? 0) >= 1000),
    1,
  ); // restore fixture
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();

  // drag a group row onto another: custom list order, saved by title; a rename keeps the slot
  groups.push({ id: 8, title: "alpha", color: "red", collapsed: false, windowId: 2 });
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();
  const groupTitles = () => qa(pop, ".win-row[data-tab-group-id] .win-title").map((el) => el.textContent);
  const groupRowOf = (id: number) => q(pop, `.win-row[data-tab-group-id="${id}"]`);
  assert.deepEqual(groupTitles(), ["alpha", "work"], "ABC until the user reorders");
  assert.equal(groupRowOf(8).draggable, true, "group rows are draggable");
  groupRowOf(8).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  const over = new window.Event("dragover", { bubbles: true, cancelable: true });
  groupRowOf(7).dispatchEvent(over);
  assert.equal(over.defaultPrevented, true, "another group row is a valid drop target");
  groupRowOf(7).dispatchEvent(new window.Event("drop", { bubbles: true, cancelable: true }));
  await tick();
  assert.deepEqual(groupTitles(), ["work", "alpha"], "dragged down: lands after the target");
  assert.deepEqual(
    (await chrome.storage.local.get("ui")).ui.quickLaunchGroupOrder,
    ["work", "alpha"],
    "order persisted by title",
  );
  q(must(groupRowOf(7).parentElement), ".win-menu-btn").click();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename group…")).click();
  const slotInput = q<HTMLInputElement>(pop, ".rename-input");
  slotInput.value = "beta";
  slotInput.dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();
  assert.deepEqual(groupTitles(), ["beta", "alpha"], "renamed group keeps its slot (ABC would flip them)");
  groups.pop(); // restore fixture
  await chrome.tabGroups.update(7, { title: "work" });

  // no groups: no Groups view (the first group comes from the row menu's "Move to group ▸ New group…")
  const savedGroups = groups.splice(0);
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  assert.deepEqual(
    qa(pop, ".win-view").map((el) => el.textContent),
    ["Windows (3)", "Pins (1)"],
    "Groups view gone with zero groups",
  );
  // one window: nothing to switch between windows — no Windows view, the popover opens on what is left
  const savedWindowIds = tabs.map((tab) => tab.windowId);
  for (const tab of tabs) {
    tab.windowId = 1;
  }
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  winBtn.click();
  await tick();
  assert.deepEqual(qa(pop, ".win-view").length, 0, "a single view is a heading, not a switcher");
  assert.equal(q(pop, ".win-tabs .muted").textContent, "Pins (1)", "opens on the only view left");
  // a title row like the ☰ menu's: the popover's name with Close beside it, the views below
  assert.equal(q(pop, ".win-head .win-heading").textContent, "Quick launch");
  assert.equal(q(pop, ".win-head .win-close").textContent, "Close");
  assert.ok(
    q(pop, ".win-head").compareDocumentPosition(q(pop, ".win-tabs")) & 4, // 4 = FOLLOWING (happy-dom has no Node global)
    "the view tabs sit under the title row",
  );
  assert.ok(pop.querySelector('.win-row[data-tab-id="3"]'), "the pinned tab is listed");
  assert.equal(winBtn.disabled, false, "button live while a view exists");
  // nothing to list at all: the ▦ button is disabled, its tooltip says why
  const pinnedTab = must(tabs.find((tab) => tab.id === 3));
  pinnedTab.pinned = false;
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(winBtn.disabled, true, "button disabled with one window and nothing else");
  assert.match(winBtn.title, /nothing to list/i);
  pinnedTab.pinned = true;
  tabs.forEach((tab, i) => {
    tab.windowId = savedWindowIds[i] ?? 1;
  });
  groups.push(...savedGroups);
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(winBtn.disabled, false, "button back once there is something to list");
  assert.equal(winBtn.title, "Windows list");
  winBtn.click();
  await tick();

  // Pins view: pinned tab row activates the tab
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Pins"))).click();
  await tick();
  const pinRow = pop.querySelector<HTMLElement>('.win-row[data-tab-id="3"]');
  assert.ok(pinRow, "pinned tab listed");
  assert.match(q(pinRow, ".win-title").textContent, /Inbox/);
  calls.length = 0;
  pinRow.click();
  await tick();
  await tick();
  assert.ok(calls.includes("windows.update 2"), "pin click focuses its window");
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 3") && c.includes('"active":true')),
    "…and activates the tab",
  );
  await focusBackToWindowOne(); // the pin click asked for window 2: window 1 current again before the order is read

  // sidebar list follows: pin window 3 too → its group lifts above window 2
  windowProfiles["w-t3"] = { ...windowProfiles["w-t3"], pinnedWindow: true };
  windowProfiles["w-t2"] = { ...windowProfiles["w-t2"], pinnedWindow: undefined };
  await chrome.storage.local.set({ windowProfiles });
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  assert.deepEqual(
    qa(document, ".group-header .group-label").map((el) => el.textContent),
    ["Research — Current #1", "Alpha", "Window #2"],
    "pinned window's group lifts above unpinned in the sidebar list",
  );
  assert.ok(
    document.querySelector('.group-header[data-window-id="3"] .win-pin'),
    "pinned group header carries the 📌 marker",
  );
  assert.ok(document.querySelector('.group-header[data-window-id="2"] .win-pin') === null, "unpinned header has none");

  // cleanup: profiles away, extra window gone, sort back
  tabs.splice(
    tabs.findIndex((t) => t.id === 99),
    1,
  );
  await chrome.storage.local.set({ windowProfiles: {} });
  await chrome.storage.session.set({ windowSessionMap: {} });
  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - Tab groups: move to group / new group / remove from group", {
  skip: !(TEST_FEATURES.TAB_GROUPS?.enabled === true), // "TAB_GROUPS disabled in features.json"
}, async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const pick = (label: string) => must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith(label))).click();

  // move tab 1 into the existing "work" group
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("work");
  await tick();
  await tick();
  assert.ok(calls.includes("tabs.group 1 7"), "grouped into the picked group");

  // grouped tab now offers Remove from group
  await chrome.tabs.onUpdated.fire(1, { groupId: 7 });
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  calls.length = 0;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("Remove from group");
  await tick();
  await tick();
  assert.ok(calls.includes("tabs.ungroup 1"), "ungrouped");

  // New group asks the name first in the in-page dialog; Cancel moves nothing
  await chrome.tabs.onUpdated.fire(1, { groupId: -1 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  calls.length = 0;
  globalThis.prompt = () => assert.fail("native prompt must not be used");
  const ask = byId<HTMLDialogElement>("ask-dialog");
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("New group…");
  assert.equal(ask.open, true, "dialog opens");
  assert.equal(q(ask, ".ask-message").textContent, "New group name");
  assert.ok(ask.querySelector(".ask-input"), "with a text input");
  q(ask, ".ask-cancel").click();
  await tick();
  await tick();
  assert.equal(ask.open, false, "Cancel closes it");
  assert.ok(!calls.some((c) => c.startsWith("tabs.group")), "cancelled dialog: no group created");

  // …a name + Enter creates the group around the tab, then titles it
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  pick("New group…");
  assert.equal(q<HTMLInputElement>(ask, ".ask-input").value, "", "input starts fresh on every open");
  q<HTMLInputElement>(ask, ".ask-input").value = "reading";
  q(ask, ".ask-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await tick();
  await tick();
  assert.equal(ask.open, false, "Enter confirms and closes");
  assert.ok(calls.includes("tabs.group 1 new"), "new group requested");
  assert.ok(calls.includes('tabGroups.update 900 {"title":"reading"}'), "new group named from the dialog");
  assert.ok(
    calls.indexOf("tabs.group 1 new") < calls.indexOf('tabGroups.update 900 {"title":"reading"}'),
    "group first, title after",
  );
  must(tabs.find((t) => t.id === 1)).groupId = -1; // restore fixture
  await chrome.tabs.onUpdated.fire(1, { groupId: -1 });
  await new Promise((resolve) => setTimeout(resolve, 200));
});

// ---------- keep-it-alive (T-0102) ----------

test("UI - Sidepanel - KEEP_ALIVE: row menu marks / unmarks the page, quick launch gains an Alive view", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  // setting switched off: no menu item, no view (on is the default)
  await chrome.storage.local.set({ settings: { keepAliveEnabled: false } });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!qa(menu, ".ctx-item").some((el) => el.textContent.startsWith("Keep alive")), "item hidden while off");

  await chrome.storage.local.set({ settings: { keepAliveEnabled: true } });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  calls.length = 0;
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Keep alive URL ▸")).click();
  await tick();
  assert.ok(calls.includes("sendMessage keep-alive-set"), "worker asked to mark the page");
  assert.deepEqual(messages.at(-1), { type: "keep-alive-set", tabIds: [1], kept: true }, "no scope = the page");
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Keep alive domain ▸")).click();
  await tick();
  assert.deepEqual(
    messages.at(-1),
    { type: "keep-alive-set", tabIds: [1], kept: true, scope: "site" },
    "Domain: scope site",
  );

  // the worker writes the mark; the panel follows storage
  await chrome.storage.local.set({
    keepAlive: [{ url: "https://github.com/pr/1", title: "My Pull Request", minutes: 25, nextReload: 1 }],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  assert.ok(
    qa(rowOf(1), ".badge").some((el) => el.textContent === "kept alive"),
    "marked row carries a badge like protected rows do",
  );
  assert.ok(!qa(rowOf(2), ".badge").some((el) => el.textContent === "kept alive"), "other rows: no badge");
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .filter((text) => /alive|mark/.test(text)),
    ["Pause keep-alive (URL)", "Remove URL from keep-alive"],
    "running mark: one toggle (disable = pause) plus remove, never Enable alongside; the items name the mark's kind",
  );
  const disableItem = must(qa(menu, ".ctx-item").find((el) => el.textContent === "Pause keep-alive (URL)"));
  assert.equal(disableItem.title, "https://github.com/pr/1", "hover: the mark itself");
  assert.ok(
    disableItem.previousElementSibling?.classList.contains("ctx-divider"),
    "keep-alive items sit in their own section, divider before",
  );
  rowOf(2).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .filter((text) => text.startsWith("Keep alive")),
    ["Keep alive domain ▸", "Keep alive URL ▸"],
    "other page: both marks offered, domain first like the tag items",
  );

  // a domain mark covering the row: the items say so, and name the domain on hover
  await chrome.storage.local.set({
    keepAlive: [{ url: "github.com", title: "github.com", minutes: 25, nextReload: 1, paused: true }],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const domainItems = qa(menu, ".ctx-item").filter((el) => /alive/.test(el.textContent));
  assert.deepEqual(
    domainItems.map((el) => el.textContent),
    ["Resume keep-alive (domain)", "Remove domain from keep-alive"],
  );
  assert.deepEqual(
    domainItems.map((el) => el.title),
    ["github.com", "github.com"],
  );
  // the reported bug: Resume on a domain mark changed nothing — the writer looked the mark up as a
  // page address and never found it; the item acts on the mark itself now
  must(domainItems.find((el) => el.textContent === "Resume keep-alive (domain)")).click();
  await tick();
  await tick();
  const { keepAlive: resumedDomain = [] } = await chrome.storage.local.get("keepAlive");
  assert.ok(!("paused" in (resumedDomain[0] ?? {})), "the domain mark itself is resumed");
  // two marks covering one tab: one pair of items per mark; the badge is live while one of them runs
  await chrome.storage.local.set({
    keepAlive: [
      { url: "https://github.com/pr/1", title: "My Pull Request", minutes: 25, nextReload: 1 },
      { url: "github.com", title: "github.com", minutes: 25, nextReload: 1, paused: true },
    ],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  const liveBadge = must(qa(rowOf(1), ".badge").find((el) => el.textContent === "kept alive"));
  assert.equal(liveBadge.classList.contains("off"), false, "one mark still running: a live badge");
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .filter((text) => /alive/.test(text)),
    [
      "Pause keep-alive (URL)",
      "Remove URL from keep-alive",
      "Resume keep-alive (domain)",
      "Remove domain from keep-alive",
    ],
    "both covering marks, each with its own toggle and remove",
  );
  await chrome.storage.local.set({
    keepAlive: [{ url: "https://github.com/pr/1", title: "My Pull Request", minutes: 25, nextReload: 1 }],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();

  // multi-selection: no keep-alive items at all — one right-click over a 1000-tab
  // selection must not be able to mark every page for periodic reloads
  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(
    qa(menu, ".ctx-item").some((el) => el.textContent === "Copy 3 URLs"),
    "menu is the selection menu",
  );
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .filter((text) => /alive|mark/.test(text)),
    [],
    "selection menu offers no keep-alive action, marked or not",
  );
  selectAll.checked = false;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));

  const winBtn = byId("win-list-btn");
  winBtn.click();
  await tick();
  const pop = byId("windows-pop");
  const aliveView = must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Alive")));
  assert.equal(aliveView.textContent, "Alive (1)");
  aliveView.click();
  await tick();
  const aliveRow = pop.querySelector<HTMLElement>('.win-row[data-tab-id="1"]');
  assert.ok(aliveRow, "kept tab listed");
  assert.match(q(aliveRow, ".win-title").textContent, /My Pull Request/);
  calls.length = 0;
  aliveRow.click();
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"active":true')),
    "click activates the tab",
  );

  // a mark whose page is not open anywhere (closed, or the tab navigated on): the Alive
  // view mirrors the Settings table, so it is still a row — flagged, and click opens it
  await chrome.storage.local.set({
    keepAlive: [
      { url: "https://github.com/pr/1", title: "My Pull Request", minutes: 25, nextReload: 1 },
      { url: "https://dash.example.com/board", title: "Board", minutes: 5, nextReload: 1 },
    ],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent === "Alive (2)")).click();
  await tick();
  const aliveRows = qa(pop, ".win-row");
  assert.equal(aliveRows.length, 2, "one row per mark, like Settings");
  const missing = must(aliveRows.find((el) => el.classList.contains("missing")));
  assert.match(missing.textContent, /Board/);
  assert.match(missing.textContent, /not open/i);
  calls.length = 0;
  missing.click();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.create") && c.includes('"url":"https://dash.example.com/board"')),
    "click opens the page in a new tab",
  );
  // no tab, still a ⋯: the mark menu — open, pause / resume, stop (the popover is
  // still rendered: happy-dom has no hidePopover, and winBtn would toggle it shut)
  const missingItem = must(must(qa(pop, ".win-row").find((el) => el.classList.contains("missing"))).parentElement);
  must(missingItem.querySelector<HTMLButtonElement>(".win-menu-btn")).click();
  await tick();
  assert.deepEqual(
    qa(menu, ".ctx-item").map((el) => el.textContent),
    ["Open", "Pause keep-alive (URL)", "Remove URL from keep-alive"],
  );
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Remove URL from keep-alive")).click();
  await tick();
  await tick();
  const { keepAlive: afterStop = [] } = await chrome.storage.local.get("keepAlive");
  assert.deepEqual(
    afterStop.map((entry) => entry.url),
    ["https://github.com/pr/1"],
    "mark removed from Settings too",
  );
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();

  // paused in Settings: still listed in Alive (it is still a mark) but flagged, badge gone,
  // and the row menu offers Resume
  await chrome.storage.local.set({
    keepAlive: [{ url: "https://github.com/pr/1", title: "My Pull Request", minutes: 25, paused: true, nextReload: 1 }],
  });
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  const pausedBadge = must(qa(rowOf(1), ".badge").find((el) => el.textContent === "kept alive"));
  assert.ok(pausedBadge.classList.contains("off"), "paused: the badge stays, struck through (T-0156)");
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent === "Alive (1)")).click();
  await tick();
  const pausedRow = must(pop.querySelector<HTMLElement>('.win-row[data-tab-id="1"]'));
  assert.ok(pausedRow.classList.contains("paused"), "paused row flagged");
  assert.match(pausedRow.textContent, /paused/i, "paused row says so");
  pausedRow.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true }));
  await tick();
  calls.length = 0;
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .filter((text) => /alive|mark/.test(text)),
    ["Resume keep-alive (URL)", "Remove URL from keep-alive"],
    "paused mark: Enable replaces Disable",
  );
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Resume keep-alive (URL)")).click();
  await tick();
  await tick();
  const { keepAlive: resumed = [] } = await chrome.storage.local.get("keepAlive");
  assert.ok(!("paused" in (resumed[0] ?? {})), "resume: key removed");
  assert.ok((resumed[0]?.nextReload ?? 0) >= Date.now() + 25 * 60_000 - 55_000 - 1000, "resume re-arms from now");
  await chrome.storage.onChanged.fire({ keepAlive: {} }, "local");
  await settle();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(
    qa(menu, ".ctx-item").some((el) => el.textContent === "Pause keep-alive (URL)"),
    "running again: Disable offered",
  );

  // restore fixture: feature off again, no marks, no Alive view
  await chrome.storage.local.set({ settings: {}, keepAlive: [] });
  await chrome.storage.onChanged.fire({ settings: {}, keepAlive: {} }, "local");
  await settle();
  winBtn.click();
  await tick();
  assert.ok(!qa(pop, ".win-view").some((el) => el.textContent.startsWith("Alive")), "view gone");
  assert.ok(!qa(rowOf(1), ".badge").some((el) => el.textContent === "kept alive"), "badge gone");
});

test("UI - Sidepanel - Quick actions (☰): Open Settings opens the options page; Cleanup Duplicates only with the flag", async () => {
  const menu = byId("ctx-menu");
  calls.length = 0;
  byId("quick-actions-btn").click();
  await tick();
  const labels = qa(menu, ".ctx-item").map((el) => el.textContent);
  assert.equal(labels[0], "Open Settings");
  assert.equal(labels[1], "Snooze inactive tabs now", "before the duplicate cleanup");
  assert.equal(
    labels.some((text) => text.startsWith("Cleanup Duplicates")),
    DUPLICATES_ON,
    "cleanup item iff flag on",
  );
  assert.ok(q(menu, ".ctx-item svg"), "items carry an icon");
  assert.equal(q(menu, ".ctx-close").textContent, "Close", "text Close like the quick launch, not the corner X");

  // one popup at a time: an open quick launch / history list is hidden when ☰ opens
  document.body.click(); // close the menu
  await tick();
  // happy-dom lacks the popover API (earlier tests may have stubbed it per element):
  // stub the two elements directly and record who was told to hide
  const hiddenPopovers: string[] = [];
  const popups = [byId("windows-pop"), byId("history-pop")] as unknown as (HTMLElement & {
    hidePopover?: () => void;
  })[];
  const realHides = popups.map((el) => Object.getOwnPropertyDescriptor(el, "hidePopover"));
  for (const el of popups) {
    el.hidePopover = () => {
      hiddenPopovers.push(el.id);
    };
  }
  byId("quick-actions-btn").click();
  await tick();
  const restorePopups = () =>
    popups.forEach((el, index) => {
      const own = realHides[index];
      if (own) {
        Object.defineProperty(el, "hidePopover", own);
      } else {
        Reflect.deleteProperty(el, "hidePopover"); // back to the (absent) prototype method
      }
    });
  restorePopups();
  assert.deepEqual(hiddenPopovers, ["windows-pop", "history-pop"], "quick launch and history list told to hide");

  // a right-click on a list row also closes the quick launch (its own rows keep theirs)
  document.body.click();
  await tick();
  hiddenPopovers.length = 0;
  const winPopEl = popups[0]!;
  winPopEl.hidePopover = () => {
    hiddenPopovers.push(winPopEl.id);
  };
  q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  await tick();
  restorePopups();
  assert.deepEqual(hiddenPopovers, ["windows-pop"], "quick launch told to hide on a list row menu");
  assert.equal(menu.hidden, false, "row menu open");
  document.body.click();
  await tick();

  // clicking the panel of an unfocused window focuses it: Chrome's windows.onFocusChanged
  // refreshes the list — the menu depends on nothing in it, so it stays open (a row menu goes)
  byId("quick-actions-btn").click();
  await tick();
  assert.equal(menu.hidden, false);
  await chrome.windows.onFocusChanged.fire(1);
  await new Promise((resolve) => setTimeout(resolve, 200)); // 150 ms refresh debounce + render
  assert.equal(menu.hidden, false, "the quick-actions menu survives the refresh");
  document.body.click();
  await tick();
  // a row menu stays across a refresh as long as every row it names is still there (a title
  // tick must not pull the menu from under the pointer); it closes once one of them is gone
  q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(menu.hidden, false);
  await chrome.windows.onFocusChanged.fire(1);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(menu.hidden, false, "a row menu survives a refresh whose rows survived");
  const goneIndex = tabs.findIndex((tab) => tab.id === 1);
  const [gone] = tabs.splice(goneIndex, 1);
  await chrome.tabs.onRemoved.fire(1, { windowId: 1, isWindowClosing: false });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(menu.hidden, true, "its tab closed: the menu goes, its ids are stale");
  tabs.splice(goneIndex, 0, must(gone));
  await chrome.tabs.onCreated.fire(gone);
  await new Promise((resolve) => setTimeout(resolve, 200));

  byId("quick-actions-btn").click();
  await tick();
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Open Settings")).click();
  await tick();
  assert.ok(calls.includes("openOptionsPage"), "options page opened");
  assert.equal(menu.hidden, true, "menu closed after the action");

  // Snooze inactive tabs now: one worker pass, the count in the toast
  const originalSend = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (msg: { type: string }) => {
    calls.push(`sendMessage ${msg.type}`);
    return { snoozed: 2 };
  };
  calls.length = 0;
  byId("quick-actions-btn").click();
  await tick();
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Snooze inactive tabs now")).click();
  await tick();
  await tick();
  chrome.runtime.sendMessage = originalSend;
  assert.ok(calls.includes("sendMessage snooze-all-inactive"), "worker asked for a pass");
  assert.equal(byId("toast").textContent, "Snoozed 2 tabs");
  assert.equal(menu.hidden, true, "menu closed after the action");
  if (DUPLICATES_ON) {
    byId("quick-actions-btn").click();
    await tick();
    const cleanup = must(
      qa<HTMLButtonElement>(menu, ".ctx-item").find((el) => el.textContent.startsWith("Cleanup Duplicates")),
    );
    assert.equal(cleanup.disabled, true, "nothing duplicated in the fixture: disabled");
    assert.equal(cleanup.textContent, "Cleanup Duplicates", "no count while there is nothing to close");
    byId("quick-actions-btn").click(); // toggle: a second click re-opens the fresh menu
    await tick();
    document.body.click();
    await tick();
  }
});

test("UI - Sidepanel - DUPLICATES: quick launch lists pages open twice, ticks drive the two cleanups, New Tab keeps one per window", {
  skip: !DUPLICATES_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  // earlier tests leave blank tabs behind (new-group flows create one): park them so the
  // New Tab set below is exactly the four pushed here
  const stray = tabs.filter((t) => /^(chrome:\/\/newtab|about:blank)/.test(t.url ?? ""));
  for (const t of stray) {
    tabs.splice(tabs.indexOf(t), 1);
  }
  const base = { active: false, discarded: false, pinned: false, audible: false, lastAccessed: NOW - 1000 };
  const extra: typeof tabs = [
    { ...base, id: 10, windowId: 1, index: 2, url: "https://github.com/pr/1#files", title: "My Pull Request" },
    { ...base, id: 11, windowId: 2, index: 1, url: "https://github.com/pr/1", title: "My Pull Request" },
    { ...base, id: 12, windowId: 1, index: 3, url: "chrome://newtab/", title: "New Tab" },
    { ...base, id: 13, windowId: 1, index: 4, url: "chrome://newtab/", title: "New Tab" },
    { ...base, id: 14, windowId: 2, index: 2, url: "about:blank", title: "" },
    { ...base, id: 15, windowId: 2, index: 3, url: "chrome://newtab/", title: "New Tab" },
  ];
  tabs.push(...extra);
  await chrome.tabs.onActivated.fire({});
  await settle();

  const winBtn = byId("win-list-btn");
  winBtn.click();
  await tick();
  const pop = byId("windows-pop");
  const view = must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Dupes")));
  assert.equal(view.textContent, "Dupes (2)", "two pages open more than once; count = pages, not tabs");
  assert.equal(view.title, "Duplicates: pages open more than once", "short label, full word in the tooltip");
  view.click();
  await tick();
  const rows = () => qa(pop, ".win-item");
  assert.equal(rows().length, 2);
  assert.deepEqual(
    rows().map((item) => [q(item, ".win-title").textContent, q(item, ".win-stats").textContent]),
    [
      ["My Pull Request", "3 tabs · 2 windows"],
      ["New Tab", "4 tabs · 2 windows"],
    ],
  );
  assert.ok(
    rows().every((item) => q<HTMLInputElement>(item, ".win-check").checked),
    "every row ticked on open",
  );
  const actions = () => qa<HTMLButtonElement>(pop, ".dup-action").map((el) => el.textContent);
  // one: PR keeps tab 1 (active in the current window) → 10, 11 go; New Tab keeps one per
  // window either way → 13, 15 go. per-window: PR window 1 keeps 1 → 10; window 2 has one copy
  assert.deepEqual(actions(), ["There can be only one (4)", "Cleanup each window (3)"]);

  // untick the PR row: counts follow, the All box turns indeterminate
  const prCheck = q<HTMLInputElement>(rows()[0]!, ".win-check");
  prCheck.checked = false;
  prCheck.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  assert.deepEqual(actions(), ["There can be only one (2)", "Cleanup each window (2)"]);
  assert.equal(q<HTMLInputElement>(pop, ".dup-all").indeterminate, true);
  assert.ok(rows()[0]!.classList.contains("unticked"));

  // All off → nothing to do, buttons disabled; All on → everything back
  const all = q<HTMLInputElement>(pop, ".dup-all");
  all.checked = false;
  all.dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  assert.ok(
    qa<HTMLButtonElement>(pop, ".dup-action").every((el) => el.disabled),
    "nothing ticked: disabled",
  );
  q<HTMLInputElement>(pop, ".dup-all").checked = true;
  q<HTMLInputElement>(pop, ".dup-all").dispatchEvent(new window.Event("change", { bubbles: true }));
  await tick();
  assert.deepEqual(actions(), ["There can be only one (4)", "Cleanup each window (3)"]);

  // row click goes to the copy that stays (tab 1, active in the current window)
  calls.length = 0;
  q(rows()[0]!, ".win-row").click();
  await tick();
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1 ") && c.includes('"active":true')),
    "keeper activated",
  );

  // the cleanup asks first (confirm is stubbed to true), then closes exactly the extras
  winBtn.click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Dupes"))).click();
  await tick();
  // the cleanup asks through the in-panel dialog (like Park / Restore), then closes exactly the extras
  const asked: string[] = [];
  const ask = byId<HTMLDialogElement>("ask-dialog");
  const acceptAsk = async () => {
    await tick();
    await tick();
    assert.equal(ask.open, true, "the dialog asks");
    asked.push(q(ask, ".ask-message").textContent);
    q(ask, ".ask-ok").click();
    await tick();
    await tick();
  };
  calls.length = 0;
  must(
    qa<HTMLButtonElement>(pop, ".dup-action").find((el) => el.textContent.startsWith("There can be only one")),
  ).click();
  await acceptAsk();
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /^Close 4 duplicate tabs\?\n/);
  assert.match(asked[0]!, /Ctrl\+Shift\+T/);
  assert.ok(!/will close/.test(asked[0]!), "no window loses its last tab here");
  assert.ok(calls.includes("tabs.remove 10,11,13,15"), `extras closed, keepers stay: ${calls.join(" | ")}`);

  // the ☰ quick action runs the same "There can be only one" over every duplicated page
  pop.hidePopover?.();
  const menu = byId("ctx-menu");
  byId("quick-actions-btn").click();
  await tick();
  const quick = must(
    qa<HTMLButtonElement>(menu, ".ctx-item").find((el) => el.textContent.startsWith("Cleanup Duplicates")),
  );
  assert.equal(quick.textContent, "Cleanup Duplicates (4)", "count = tabs the cleanup closes");
  assert.equal(quick.disabled, false);
  asked.length = 0;
  calls.length = 0;
  quick.click();
  await acceptAsk();
  assert.match(asked[0] ?? "", /^Close 4 duplicate tabs\?/);
  assert.ok(calls.includes("tabs.remove 10,11,13,15"), `quick action closes the same extras: ${calls.join(" | ")}`);

  // restore fixture
  tabs.splice(tabs.indexOf(extra[0]!), extra.length);
  tabs.push(...stray);
  await chrome.tabs.onActivated.fire({});
  await settle();
  pop.hidePopover?.();
});

test("UI - Sidepanel - WINDOW_NAMES: the lone window header of the Current window scope keeps its ⋯ menu", {
  skip: !(TEST_FEATURES.WINDOW_NAMES?.enabled === true),
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const sort = byId<HTMLSelectElement>("sort");
  const scope = byId<HTMLSelectElement>("scope");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  scope.value = "current-window";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  const headers = qa(document, ".group-header");
  assert.equal(headers.length, 1, "one window group");
  const header = must(headers[0]);
  assert.ok(header.classList.contains("static"), "nothing to fold");
  assert.ok(header.querySelector(".group-menu-btn"), "…but the window menu is reachable");
  const ctx = byId("ctx-menu");
  q(header, ".group-menu-btn").click();
  assert.ok(
    qa(ctx, ".ctx-item").some((el) => el.textContent === "Rename window…"),
    "window menu opened",
  );
  document.body.click();
  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
});

test("UI - Sidepanel - PARKED_WINDOWS: Park window… asks first; the Parked windows scope lists snapshots with their own menus", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const scope = byId<HTMLSelectElement>("scope");
  const setScope = async (value: string) => {
    scope.value = value;
    scope.dispatchEvent(new window.Event("change", { bubbles: true }));
    await settle();
  };
  const ctx = byId("ctx-menu");
  const items = () => qa<HTMLButtonElement>(ctx, ".ctx-item").map((el) => el.textContent);

  // Park window… on a live window header: the custom dialog names the destination
  const sort = byId<HTMLSelectElement>("sort");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  const header2 = q(document, '.group-header[data-window-id="2"]');
  header2.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Park window…")).click();
  await tick();
  await tick();
  const ask = byId<HTMLDialogElement>("ask-dialog");
  assert.equal(ask.open, true, "asks before parking");
  assert.match(
    document.documentElement.getAttribute("style") ?? "",
    /--header-h:\s*\d+px/,
    "dialog anchors under the header",
  );
  assert.match(q(ask, ".ask-message").textContent, /Park Window #2\?/);
  assert.match(q(ask, ".ask-message").textContent, /under Parked windows/, "says where the window goes");
  assert.equal(q(ask, ".ask-ok").textContent, "Park");
  const dontAsk = q<HTMLInputElement>(ask, ".ask-check");
  assert.ok(dontAsk, "Don't ask again offered");
  q(ask, ".ask-cancel").click();
  await tick();
  assert.ok(!calls.some((c) => c === "sendMessage park-window"), "Cancel parks nothing");
  // again, OK with Don't ask again ticked: the worker gets the message, the setting flips
  calls.length = 0;
  header2.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Park window…")).click();
  await tick();
  await tick();
  q<HTMLInputElement>(ask, ".ask-check").checked = true;
  q(ask, ".ask-ok").click();
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage park-window"), "worker parks the window");
  assert.ok(
    calls.some((c) => c.startsWith("storage.set") && c.includes('"askBeforePark":false')),
    "Don't ask again persisted",
  );
  await chrome.storage.local.set({ settings: { askBeforePark: true } }); // back for later tests

  // the Parked windows scope: two snapshots as rows, grouped by parked window
  const NOWISH = Date.now();
  await chrome.storage.local.set({
    parkedWindows: [
      {
        id: "p1",
        parkedAt: NOWISH - 60_000,
        name: "Research",
        tabs: [
          { url: "https://docs.example.com/guide", title: "Guide", pinned: true },
          { url: "https://mail.google.com/inbox", title: "Mail copy", active: true, group: 0 },
        ],
        groups: [{ title: "work", color: "blue" }],
      },
      { id: "p2", parkedAt: NOWISH - 120_000, tabs: [{ url: "https://news.example.com/", title: "News" }], groups: [] },
    ],
    parkedTrash: [],
  });
  // entering the Parked scope remembers the filter and shows All; leaving it brings the filter back
  q(document, '#filters [data-filter="awake"]').click();
  await settle();
  await setScope("parked-windows");
  const pressedFilter = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
  assert.equal(pressedFilter(), "all", "the Parked scope opens on All");
  const rows = () => qa(document, ".row");
  assert.equal(rows().length, 3, "three parked tabs listed");
  assert.ok(
    rows().every((row) => row.classList.contains("parked") && !row.querySelector(".actions")),
    "parked rows: no hover actions",
  );
  assert.ok(
    rows().every((row) => row.draggable === false),
    "parked rows are not draggable",
  );
  assert.ok(qa(document, ".badge").some((badge) => badge.textContent === "parked"));
  assert.ok(
    qa(document, ".badge").some((badge) => badge.textContent === "protected"),
    "protection rules still apply by url",
  );
  // window grouping orders headers by label (no current window here): "Parked …" before "Research"
  const labels = qa(document, ".group-header .group-label").map((el) => el.textContent);
  assert.equal(labels.length, 2);
  assert.match(must(labels[0]), /^Parked /, "unnamed: parked date");
  assert.equal(labels[1], "Research");
  // the Awake / Snoozed chips stay, counting 0: a parked tab is neither; the filter shows an empty list that says why
  const awakeChip = q<HTMLButtonElement>(document, '#filters [data-filter="awake"]');
  assert.equal(awakeChip.hidden, false, "the chips stay in the Parked scope");
  assert.equal(q(awakeChip, ".count").textContent, "0");
  assert.equal(q(document, '#filters [data-filter="snoozed"] .count').textContent, "0");
  awakeChip.click();
  await settle();
  assert.equal(scope.value, "parked-windows", "the scope stays");
  assert.equal(awakeChip.getAttribute("aria-pressed"), "true");
  assert.equal(qa(document, ".row").length, 0, "nothing parked is awake");
  assert.match(q(document, "#tab-list .empty").textContent, /No awake tabs in parked windows/);
  q(document, '#filters [data-filter="all"]').click();
  await settle();
  assert.equal(byId("bulk-close").hidden, true, "bulk tab actions hidden for parked rows");
  // search works over parked tabs
  const search = byId<HTMLInputElement>("search");
  search.value = "news";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(rows().length, 1);
  assert.match(q(document, ".row .title").textContent, /News/);
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(rows().length, 3);

  // a parked row's click = its menu: move / open into live windows, remove
  calls.length = 0;
  q(must(rows()[0]), ".title").click();
  await tick();
  assert.deepEqual(
    items()
      .filter((label) => label !== "Tag URL…" && label !== "Tag domain…")
      .slice(0, 2),
    ["Copy URL", "Move parked tab to ▸"],
  );
  assert.ok(items().includes("Open parked tab as copy in ▸"), "copy variant offered");
  assert.ok(items().includes("Remove parked tab"));
  assert.ok(items().includes("Window Current #1"), "live windows are the targets");
  assert.ok(items().includes("New window"));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Window #2")).click();
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage move-parked-tabs"), "worker opens the tab there");
  assert.ok(!calls.some((c) => c.startsWith("tabs.update") || c.startsWith("windows.update")), "nothing activated");

  // parked tab-group header: group actions in parked terms, no snooze / ungroup (nested
  // group headers exist only with the "Same as window" tab order — earlier tests left "recent")
  const uiBefore = (await chrome.storage.local.get("ui")).ui ?? {};
  await chrome.storage.local.set({ ui: { ...uiBefore, groupByWindowTabsOrder: "same-as-window" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await settle();
  const groupHeader = must(qa(document, ".tabgroup-header").find((el) => q(el, ".tg-title").textContent === "work"));
  groupHeader.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(items().slice(0, 2), ["Rename group…", "Move group (1 tab) to ▸"]);
  assert.ok(items().includes("Open group (1 tab) in ▸"));
  assert.ok(items().includes("Remove parked group"));
  assert.ok(!items().some((label) => /Snooze|Ungroup|Collapse in tab strip/.test(label)), "no live-group actions");
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "New window")).click();
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage move-parked-tabs"), "the group moves as one");
  // Remove parked group → trash; the toolbar's Undo remove brings it back into Research
  assert.equal(byId("parked-undo").hidden, true, "nothing removed yet");
  must(qa(document, ".tabgroup-header").find((el) => q(el, ".tg-title").textContent === "work")).dispatchEvent(
    new window.Event("contextmenu", { bubbles: true }),
  );
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Remove parked group")).click();
  await settle();
  assert.equal(qa(document, ".row").length, 2, "the group's tab is gone");
  assert.equal(byId("parked-undo").hidden, false);
  assert.equal(byId("parked-undo").textContent, "Undo remove (1)");
  byId("parked-undo").click();
  await settle();
  assert.equal(qa(document, ".row").length, 3, "back");
  assert.ok(
    qa(document, ".tabgroup-header").some((el) => q(el, ".tg-title").textContent === "work"),
    "…as the same group in the same parked window",
  );
  assert.equal(byId("parked-undo").hidden, true);
  // bulk bar over ticked parked rows: the four tab actions hide, the count and ✕ stay
  for (const id of ["bulk-snooze", "bulk-wake", "bulk-protect", "bulk-close"]) {
    assert.equal(byId(id).hidden, true, `${id} hidden for parked rows`);
  }
  const newsRow = must(qa(document, ".row").find((row) => q(row, ".title").textContent.includes("News")));
  q<HTMLInputElement>(newsRow, "input").click(); // a click toggles the box and selects the row
  await tick();
  assert.equal(byId("bulk-count").textContent, "1 selected");
  assert.equal(byId<HTMLButtonElement>("bulk-clear").disabled, false);
  byId("bulk-clear").click();
  await tick();

  // parked window header menu: restore, restore into this window, remove (+ undo)
  const findHeaderP1 = () =>
    must(qa(document, ".group-header").find((el) => q(el, ".group-label").textContent === "Research"));
  let headerP1 = findHeaderP1();
  assert.ok(headerP1.querySelector(".group-menu-btn"), "⋯ on a parked header even without window names");
  // a lone parked window keeps its fold arrow and ⋯ (a live lone window has neither)
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p9", parkedAt: NOWISH, tabs: [{ url: "https://lone.example.com/", title: "Lone" }], groups: [] },
    ],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  const lone = q(document, ".group-header");
  assert.ok(!lone.classList.contains("static"), "a lone parked window still folds");
  assert.ok(lone.querySelector(".fold-arrow"), "collapse arrow shown");
  assert.ok(lone.querySelector(".group-menu-btn"), "and the parked menu is reachable");
  assert.equal(byId("collapse-all").hidden, false, "fold-all toggle offered too");
  lone.click();
  await tick();
  assert.equal(qa(document, ".row").length, 0, "folded: rows hidden");
  q(document, ".group-header").click();
  await tick();
  assert.equal(qa(document, ".row").length, 1, "unfolded again");
  await chrome.storage.local.set({
    parkedWindows: [
      {
        id: "p1",
        parkedAt: NOWISH - 60_000,
        name: "Research",
        tabs: [
          { url: "https://docs.example.com/guide", title: "Guide", pinned: true },
          { url: "https://mail.google.com/inbox", title: "Mail copy", active: true, group: 0 },
        ],
        groups: [{ title: "work", color: "blue" }],
      },
      { id: "p2", parkedAt: NOWISH - 120_000, tabs: [{ url: "https://news.example.com/", title: "News" }], groups: [] },
    ],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  headerP1 = findHeaderP1(); // re-rendered: the earlier node is detached
  headerP1.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(items(), [
    "Unpark as new window",
    "Unpark into this window",
    "Rename parked window…",
    "Remove parked window",
  ]);
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Unpark as new window")).click();
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage restore-parked"));
  // unparking leaves the Parked scope by itself: the open windows are back, with the filter from before
  await settle();
  assert.equal(scope.value, "all-windows", "unpark switches the scope to the open windows");
  assert.equal(pressedFilter(), "awake", "…and brings back the filter from before the Parked scope");
  q(document, '#filters [data-filter="all"]').click();
  await settle();
  await setScope("parked-windows");
  headerP1 = findHeaderP1();
  headerP1.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Remove parked window")).click();
  await settle();
  const stored = await chrome.storage.local.get(["parkedWindows", "parkedTrash"]);
  assert.deepEqual(
    stored.parkedWindows?.map((parked) => parked.id),
    ["p2"],
    "forgotten",
  );
  assert.equal(stored.parkedTrash?.length, 1, "…into the trash");
  assert.equal(qa(document, ".row").length, 1);
  // undo from the ☰ quick actions
  byId("quick-actions-btn").click();
  await tick();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Undo last remove in Parked windows")).click();
  await settle();
  assert.deepEqual(
    (await chrome.storage.local.get("parkedWindows")).parkedWindows?.map((parked) => parked.id),
    ["p2", "p1"],
    "back, newest removal first",
  );
  assert.equal(qa(document, ".row").length, 3);

  // leaving the scope: live tabs again, chips back, bulk bar as before
  await chrome.storage.local.set({ ui: uiBefore });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await setScope("all-windows");
  assert.equal(pressedFilter(), "all", "back in a live scope: the filter from before this Parked visit (All)");
  assert.ok(qa(document, ".row").every((row) => !row.classList.contains("parked")));
  assert.equal(byId("bulk-snooze").hidden, false);
  assert.equal(byId("bulk-close").hidden, false);
  assert.equal(byId("parked-undo").hidden, true);
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [] });
  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
});

test("UI - Sidepanel - PARKED_WINDOWS: the quick launch Windows view lists parked windows (confirmed restore, own menu, rename in place)", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const NOWISH = Date.now();
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p2", parkedAt: NOWISH - 120_000, tabs: [{ url: "https://news.example.com/", title: "News" }], groups: [] },
      {
        id: "p1",
        parkedAt: NOWISH - 60_000,
        name: "Research",
        tabs: [
          { url: "https://docs.example.com/guide", title: "Guide", pinned: true },
          { url: "https://mail.google.com/inbox", title: "Mail copy", active: true, group: 0 },
        ],
        groups: [{ title: "work", color: "blue" }],
      },
    ],
    parkedTrash: [],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  byId<HTMLButtonElement>("win-list-btn").click();
  await tick();
  const pop = byId("windows-pop");
  const live = qa(pop, ".win-row:not(.parked)").length; // 2 or 3, depending on the tests run before
  assert.equal(q(pop, ".win-view.on").textContent, `Windows (${live + 2})`, "label counts live + parked");
  assert.equal(q(pop, ".win-section").textContent, "Parked (2)", "parked rows under their own heading");
  const parkedRows = () => qa(pop, ".win-row.parked");
  assert.deepEqual(
    parkedRows().map((el) => q(el, ".win-title").textContent),
    ["Research", `Parked ${new Date(NOWISH - 120_000).toLocaleString()}`],
    "newest parked first, after the live rows",
  );
  assert.equal(qa(pop, ".win-row").length, live + 2, "live rows first, then the parked ones");
  assert.match(q(must(parkedRows()[0]), ".win-stats").textContent, /^2 tabs · 1 group · parked /);
  assert.match(must(parkedRows()[0]).title, /Guide\nMail copy/, "tooltip lists the parked tabs");

  // click = restore as a new window, confirmed first
  calls.length = 0;
  must(parkedRows()[0]).click();
  await tick();
  await tick();
  const ask = byId<HTMLDialogElement>("ask-dialog");
  assert.equal(ask.open, true, "asks before restoring");
  assert.match(q(ask, ".ask-message").textContent, /^Restore Research\?/);
  assert.match(q(ask, ".ask-message").textContent, /2 tabs open in a new window/);
  assert.equal(q(ask, ".ask-ok").textContent, "Restore");
  q(ask, ".ask-cancel").click();
  await tick();
  assert.ok(!calls.includes("sendMessage restore-parked"), "Cancel restores nothing");
  must(parkedRows()[0]).click();
  await tick();
  await tick();
  q(ask, ".ask-ok").click();
  await tick();
  await tick();
  assert.ok(calls.includes("sendMessage restore-parked"), "OK hands the restore to the worker");

  // right-click = the parked window menu, plus a jump to the scope
  const ctx = byId("ctx-menu");
  const items = () => qa<HTMLButtonElement>(ctx, ".ctx-item").map((el) => el.textContent);
  must(parkedRows()[1]).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(items(), [
    "Unpark as new window",
    "Unpark into this window",
    "Show in Parked windows",
    "Rename parked window…",
    "Remove parked window",
  ]);
  q(ctx, ".ctx-close").click();
  // ⋯ beside the row opens the same menu
  const menuBtns = qa(pop, ".win-menu-btn");
  assert.equal(menuBtns.length, live + 2, "one ⋯ per row, parked rows included");
  must(menuBtns[live]).click();
  await tick();
  assert.equal(q(ctx, ".ctx-title").textContent, "Research");
  // Rename parked window…: the name dialog, prefilled; the new name lands in the snapshot and the row
  const openable: Shadowable = pop;
  const realMatches = openable.matches;
  openable.matches = () => true; // happy-dom has no :popover-open — simulate "open", so the render refills the rows
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename parked window…")).click();
  assert.equal(ask.open, true, "the name dialog opens");
  const nameInput = q<HTMLInputElement>(ask, ".ask-input");
  assert.equal(nameInput.value, "Research", "prefilled with the current name");
  nameInput.value = " Reading ";
  nameInput.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await settle();
  const renamed = (await chrome.storage.local.get("parkedWindows")).parkedWindows;
  assert.equal(renamed?.find((parked) => parked.id === "p1")?.name, "Reading");
  assert.ok(
    parkedRows().some((row) => q(row, ".win-title").textContent === "Reading"),
    "the quick launch row shows the new name",
  );
  // a blank name clears it: the label falls back to the parking date
  must(parkedRows()[0]).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename parked window…")).click();
  q<HTMLInputElement>(ask, ".ask-input").value = "";
  q(ask, ".ask-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await settle();
  const cleared = (await chrome.storage.local.get("parkedWindows")).parkedWindows?.find((parked) => parked.id === "p1");
  assert.ok(cleared && !("name" in cleared), "blank name: the key is gone");
  openable.matches = realMatches;
  // Show in Parked windows switches the scope
  must(parkedRows()[0]).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Show in Parked windows")).click();
  await settle();
  const scope = byId<HTMLSelectElement>("scope");
  assert.equal(scope.value, "parked-windows");
  assert.ok(qa(document, ".row").length > 0 && qa(document, ".row").every((row) => row.classList.contains("parked")));

  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [] });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
});

test("UI - Sidepanel - PARKED_WINDOWS: Park tab ▸ lists the parked windows and New parked window…; the tab joins the snapshot and closes", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const NOWISH = Date.now();
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p2", parkedAt: NOWISH - 120_000, tabs: [{ url: "https://news.example.com/", title: "News" }], groups: [] },
      {
        id: "p1",
        parkedAt: NOWISH - 60_000,
        name: "Research",
        tabs: [{ url: "https://docs.example.com/guide", title: "Guide" }],
        groups: [],
      },
    ],
    parkedTrash: [],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  const menu = byId("ctx-menu");
  const ask = byId<HTMLDialogElement>("ask-dialog");
  // the Park submenu of a row's menu: the element after its "Park tab ▸" button
  const openParkSubmenu = (tabId: number) => {
    q(document, `.row[data-tab-id="${tabId}"]`).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    const toggle = must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith("Park tab")));
    return must(toggle.nextElementSibling);
  };
  const submenu = openParkSubmenu(1);
  assert.deepEqual(
    qa(submenu, ".ctx-item").map((el) => el.textContent),
    ["Research", `Parked ${new Date(NOWISH - 120_000).toLocaleString()}`, "New parked window…"],
    "parked windows newest first, then the new one",
  );
  const moveSubmenu = q(menu, ".ctx-submenu:not(.tags):not(.durations)");
  assert.ok(
    !qa(moveSubmenu, ".ctx-item").some((el) => el.textContent === "Research"),
    "Move tab to ▸ lists live windows only: parking has its own submenu",
  );
  calls.length = 0;
  must(qa(submenu, ".ctx-item").find((el) => el.textContent === "Research")).click();
  await settle();
  let stored = (await chrome.storage.local.get("parkedWindows")).parkedWindows;
  assert.deepEqual(
    stored?.find((parked) => parked.id === "p1")?.tabs,
    [
      { url: "https://docs.example.com/guide", title: "Guide" },
      { url: "https://github.com/pr/1", title: "My Pull Request" },
    ],
    "the live tab is appended to the snapshot",
  );
  assert.ok(
    calls.some((c) => c.startsWith("tabs.remove 1")),
    "…and closed",
  );
  assert.equal(menu.hidden, true);

  // New parked window…: asks the name; Cancel parks nothing
  calls.length = 0;
  must(qa(openParkSubmenu(2), ".ctx-item").find((el) => el.textContent === "New parked window…")).click();
  assert.equal(ask.open, true, "the name dialog opens");
  q(ask, ".ask-cancel").click();
  await settle();
  stored = (await chrome.storage.local.get("parkedWindows")).parkedWindows;
  assert.equal(stored?.length, 2, "cancelled: no parked window made");
  assert.ok(!calls.some((c) => c.startsWith("tabs.remove")), "…and the tab stays open");
  // …a name + Enter makes the parked window around the tab, written before the tab closes
  const parkedUrl = (await chrome.tabs.get(2)).url;
  must(qa(openParkSubmenu(2), ".ctx-item").find((el) => el.textContent === "New parked window…")).click();
  q<HTMLInputElement>(ask, ".ask-input").value = "Later";
  q(ask, ".ask-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await settle();
  stored = (await chrome.storage.local.get("parkedWindows")).parkedWindows;
  const made = stored?.find((parked) => parked.name === "Later");
  assert.deepEqual(
    made?.tabs.map((tab) => tab.url),
    [parkedUrl],
    "a new parked window holds the tab",
  );
  assert.deepEqual(made?.groups, []);
  assert.ok(
    calls.some((c) => c.startsWith("tabs.remove 2")),
    "…and the tab closed",
  );
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [] });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
});

test("UI - Sidepanel - TAGS: Tag URL… keys a page with its #fragment while settings.tagPagesKeepFragment is on, without it when off", {
  skip: !TAGS_ON,
}, async () => {
  const menu = byId("ctx-menu");
  const pick = byId("tag-assign-pop");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200)); // 150ms refresh debounce
  await chrome.storage.local.set({ tags: [{ id: "th", name: "routed", color: "blue" }], tagPages: [] });
  await chrome.storage.onChanged.fire({ tags: {} }, "local");
  await settle();
  const base = {
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    lastAccessed: NOW - 1000,
  };
  tabs.push(
    { ...base, id: 40, index: 8, url: "https://github.com/pr/2#files", title: "PR 2 files" },
    { ...base, id: 41, index: 9, url: "https://github.com/pr/3#files", title: "PR 3 files" },
  );
  await chrome.tabs.onActivated.fire({});
  await settle();
  const tagRow = async (id: number) => {
    q(document, `.row[data-tab-id="${id}"]`).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag URL…")).click();
    q<HTMLInputElement>(
      must(qa(pick, ".tag-pick:not(.tag-new)").find((el) => q(el, ".tag-name").textContent === "routed")),
      "input",
    ).click();
    q(pick, ".tag-pick-apply").click();
    await tick();
    await tick();
  };
  await tagRow(40);
  let { tagPages } = await chrome.storage.local.get("tagPages");
  assert.deepEqual(tagPages, [{ url: "https://github.com/pr/2#files", tagIds: ["th"] }], "on: the hash stays");
  assert.ok(q(document, '.row[data-tab-id="40"] .badge.tag'), "the badge is on the tab");
  await chrome.storage.local.set({ settings: { tagPagesKeepFragment: false } });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  await tagRow(41);
  ({ tagPages } = await chrome.storage.local.get("tagPages"));
  assert.deepEqual(
    tagPages,
    [
      { url: "https://github.com/pr/2#files", tagIds: ["th"] },
      { url: "https://github.com/pr/3", tagIds: ["th"] },
    ],
    "off: the hash goes",
  );
  await chrome.storage.local.set({ settings: {}, tags: [], tagPages: [] });
  await chrome.storage.onChanged.fire({ settings: {}, tags: {} }, "local");
  tabs.splice(
    tabs.findIndex((t) => t.id === 40),
    2,
  );
  await chrome.tabs.onActivated.fire({});
  await settle();
});

test("UI - Sidepanel - TAGS: a disabled tag or a switched-off rule shows struck through on the row, the tip and the Tags picker; ticking it filters; settings.showDisabledInPanel off hides it", {
  skip: !TAGS_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200)); // 150ms refresh debounce
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const pills = (id: number) =>
    qa(rowOf(id), ".badge.tag").map((el) => `${el.textContent}${el.classList.contains("off") ? " (off)" : ""}`);
  const base = {
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    lastAccessed: NOW - 1000,
  };
  tabs.push(
    { ...base, id: 50, index: 8, url: "https://a.test/one", title: "One" },
    { ...base, id: 51, index: 9, url: "https://a.test/two", title: "Two" },
  );
  await chrome.storage.local.set({
    settings: {},
    tags: [
      { id: "live", name: "live", color: "blue" },
      { id: "gone", name: "gone", color: "red", disabled: true },
    ],
    tagPages: [
      { url: "https://a.test/one", tagIds: ["live", "gone"] },
      { url: "https://a.test/two", tagIds: ["live"], disabled: true },
    ],
  });
  await chrome.storage.onChanged.fire({ settings: {}, tags: {}, tagPages: {} }, "local");
  await chrome.tabs.onActivated.fire({});
  await settle();
  assert.deepEqual(pills(50), ["live", "gone (off)"], "a disabled tag: struck through after the live one");
  assert.deepEqual(pills(51), ["live (off)"], "a switched-off rule: its tag struck through");
  assert.match(
    rowOf(50).dataset.tipTags ?? "",
    /"name":"gone","color":"[^"]+","dark":(true|false),"off":true/,
    "the tip knows",
  );
  // the hover tip: the live tags on the Tags: line, the struck-through ones on their own line below
  const tipLines = () => qa(byId("hover-tip"), ".tip-tags").map((el) => el.textContent);
  rowOf(50).dispatchEvent(new window.Event("mouseover", { bubbles: true }));
  assert.deepEqual(tipLines(), ["Tags: live", "Disabled tags: gone"]);
  assert.ok(q(byId("hover-tip"), ".tip-tags .badge.tag.off"), "the disabled pill is struck through in the tip too");
  rowOf(51).dispatchEvent(new window.Event("mouseover", { bubbles: true }));
  assert.deepEqual(tipLines(), ["Disabled tags: live"], "nothing live: the Tags: line is not shown");
  // the Tags picker lists it struck through; a tick on it filters to the tabs carrying it
  const chip = q(document, '#filters button[data-filter="tags"]');
  const pop = byId("tags-pop");
  chip.click();
  await tick();
  const picks = qa(pop, ".tag-pick");
  assert.deepEqual(
    picks.map((el) => `${q(el, ".tag-name").textContent}${el.classList.contains("off") ? " (off)" : ""}`),
    ["live", "gone (off)"],
  );
  const shown = () =>
    qa(document, ".row")
      .map((el) => el.dataset.tabId)
      .sort();
  assert.deepEqual(shown(), ["50", "51"], "no tick: every tab with a tag, off ones included");
  q<HTMLInputElement>(must(picks[1]), "input").click();
  await tick();
  assert.deepEqual(shown(), ["50"], "ticked disabled tag: the tabs carrying it");
  assert.equal(q(chip, ".chip-label").textContent, "gone", "the chip names it");
  // the setting off: today's view — hidden everywhere, the tick dropped
  await chrome.storage.local.set({ settings: { showDisabledInPanel: false } });
  await chrome.storage.onChanged.fire({ settings: {} }, "local");
  await settle();
  assert.deepEqual(pills(50), ["live"]);
  assert.ok(document.querySelector('.row[data-tab-id="51"]') === null, "no live tag: out of the Tags filter");
  assert.equal(rowOf(50).dataset.tipTags?.includes("gone"), false);
  assert.deepEqual(shown(), ["50"], 'the dropped tick leaves "any tagged tab": the live-tagged one');
  assert.equal(q(chip, ".chip-label").textContent, "Tags");
  chip.click();
  await tick();
  assert.deepEqual(
    qa(pop, ".tag-pick").map((el) => q(el, ".tag-name").textContent),
    ["live"],
    "the picker hides it",
  );
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
  await chrome.storage.local.set({ settings: {}, tags: [], tagPages: [] });
  await chrome.storage.onChanged.fire({ settings: {}, tags: {} }, "local");
  tabs.splice(
    tabs.findIndex((t) => t.id === 50),
    2,
  );
  await chrome.tabs.onActivated.fire({});
  await settle();
});

test("UI - Sidepanel - TAGS: row menu Tag URL ▸ creates / toggles tags; badge, chip filter, #search, group by tag", {
  skip: !TAGS_ON,
}, async () => {
  const menu = byId("ctx-menu");
  const pick = byId("tag-assign-pop");
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  // Tag URL… in the row menu opens the checklist picker for that row
  const open = (id: number) => {
    rowOf(id).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    assert.equal(menu.hidden, false);
    must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag URL…")).click();
  };
  const pickRow = (name: string) =>
    must(qa(pick, ".tag-pick:not(.tag-new)").find((el) => q(el, ".tag-name").textContent === name));
  const newRow = () => q(pick, ".tag-new");
  const addNew = async (name: string) => {
    q<HTMLInputElement>(newRow(), ".tag-new-name").value = name;
    q(newRow(), ".tag-new-add").click();
    await tick();
    await tick();
    await tick();
  };
  // the picker: title, ✕, no tags yet, the new-tag row (tick, nine swatches, name, Add)
  open(1);
  assert.equal(menu.hidden, true, "the menu closes; the picker takes its place");
  assert.equal(q(pick, ".tag-pick-title").textContent, "Tags");
  assert.ok(q(pick, ".tag-pick-close svg"), "a corner ✕ like the menu's");
  assert.equal(qa(pick, ".tag-pick:not(.tag-new)").length, 0, "no tags yet");
  const swatches = () => qa(pick, ".tag-new-swatch");
  assert.equal(swatches().length, 9, "the nine group colors");
  assert.equal(q(pick, '.tag-new-swatch[aria-pressed="true"]').dataset.color, "blue", "blue preselected");
  assert.equal(q<HTMLInputElement>(newRow(), ".tag-new-tick").checked, true, "the new tag will come ticked");
  q(pick, ".tag-pick-cancel").click();
  assert.equal(menu.hidden, false, "Cancel brings the row menu back");
  menu.hidden = true;
  // Add writes the tag to the list at once and lists it ticked (staged); the tab waits for Apply
  open(1);
  must(swatches().find((el) => el.dataset.color === "green")).click();
  assert.equal(q(pick, '.tag-new-swatch[aria-pressed="true"]').dataset.color, "green");
  await addNew(" Work ");
  let stored = await chrome.storage.local.get(["tags", "tagPages"]);
  assert.deepEqual(
    stored.tags?.map((tag) => [tag.name, tag.color]),
    [["Work", "green"]],
  );
  assert.deepEqual(stored.tagPages ?? [], [], "nothing on the tab before Apply");
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, true, "the new tag comes ticked");
  assert.equal(q<HTMLInputElement>(newRow(), ".tag-new-name").value, "", "the row is ready for the next one");
  assert.equal(q<HTMLButtonElement>(pick, ".tag-pick-apply").disabled, false, "a staged tick: Apply is on");
  assert.ok(rowOf(1).querySelector(".badge.tag") === null);
  // a duplicate name says so under the row; nothing written
  await addNew("work");
  assert.match(q(pick, ".tag-new-error").textContent ?? "", /exists/);
  assert.equal(q<HTMLElement>(pick, ".tag-new-error").hidden, false);
  assert.equal((await chrome.storage.local.get("tags")).tags?.length, 1, "no second tag");
  q<HTMLInputElement>(newRow(), ".tag-new-name").value = "work2";
  q(newRow(), ".tag-new-name").dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(q<HTMLElement>(pick, ".tag-new-error").hidden, true, "typing clears the message");
  // Cancel after Add: the tag stays in the list, the tab is untouched
  q(pick, ".tag-pick-cancel").click();
  await tick();
  assert.equal(menu.hidden, false, "Cancel brings the row menu back");
  menu.hidden = true;
  assert.equal((await chrome.storage.local.get("tags")).tags?.length, 1, "the tag exists");
  assert.ok(rowOf(1).querySelector(".badge.tag") === null, "…but Cancel put nothing on the tab");
  // ticking it and Apply: the badge appears
  open(1);
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, false, "Cancel dropped the staged tick");
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  stored = await chrome.storage.local.get(["tags", "tagPages"]);
  assert.deepEqual(stored.tagPages, [{ url: "https://github.com/pr/1", tagIds: [stored.tags?.[0]?.id] }]);
  const badge = q(rowOf(1), ".badge.tag");
  assert.equal(badge.textContent, "Work");
  assert.equal(badge.style.background, "#188038", "solid fill in the tag color (happy-dom keeps the hex)");
  assert.ok(rowOf(2).querySelector(".badge.tag") === null);
  // the existing tag is a checkbox: ticked when the tab has it; a tick is staged until Apply
  open(2);
  const workBox = q<HTMLInputElement>(pickRow("Work"), "input");
  assert.equal(workBox.checked, false);
  assert.equal(q<HTMLButtonElement>(pick, ".tag-pick-apply").disabled, true, "nothing changed: Apply is off");
  workBox.click();
  await tick();
  await tick();
  assert.equal(q<HTMLButtonElement>(pick, ".tag-pick-apply").disabled, false, "a change: Apply is on");
  workBox.click(); // back to stored = no change
  assert.equal(q<HTMLButtonElement>(pick, ".tag-pick-apply").disabled, true);
  workBox.click();
  assert.ok(rowOf(2).querySelector(".badge.tag") === null, "nothing written before Apply");
  q(pick, ".tag-pick-cancel").click();
  await tick();
  assert.equal(menu.hidden, false, "…and the menu is back");
  open(2);
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, false, "Cancel dropped the tick");
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  pick.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); // Enter = Apply
  await tick();
  await tick();
  assert.equal(q(rowOf(2), ".badge.tag").textContent, "Work", "Enter applied it");
  open(2);
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, true);
  menu.hidden = true;
  // the Tags chip: visible, counts tagged tabs, filters to them
  const chip = q(document, '#filters button[data-filter="tags"]');
  assert.equal(chip.hidden, false);
  assert.equal(q(chip, ".tag-count").textContent, "2");
  assert.equal(q(chip, ".chip-label").textContent, "Tags");
  chip.click();
  await tick();
  assert.deepEqual(
    qa(document, ".row").map((el) => el.dataset.tabId),
    ["1", "2"],
    "only tagged tabs",
  );
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
  // #prefix searches tag names; the matching badge lights up
  const search = byId<HTMLInputElement>("search");
  search.value = "#wo";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  assert.deepEqual(
    qa(document, ".row").map((el) => el.dataset.tabId),
    ["1", "2"],
  );
  assert.ok(q(rowOf(1), ".badge.tag").classList.contains("hit"));
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  // Group by tag: a header per tag with a square in its color, untagged tabs under "No tag"
  const sort = byId<HTMLSelectElement>("sort");
  assert.equal(q<HTMLOptionElement>(sort, 'option[value="group-tag"]').hidden, false);
  sort.value = "group-tag";
  sort.dispatchEvent(new window.Event("change"));
  await tick();
  const headers = qa(document, ".group-header");
  assert.deepEqual(
    headers.map((el) => q(el, ".group-label").textContent),
    ["Work", "No tag"],
  );
  assert.equal(q(headers[0] ?? document.body, ".tg-square").style.background, "#188038");
  assert.ok(headers[1]?.querySelector(".tg-square, .win-dot") === null, "the untagged bucket has no marker");
  sort.value = "recent";
  sort.dispatchEvent(new window.Event("change"));
  await tick();
  // unticking (and Apply) removes the tag from the page; the badge goes
  open(1);
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  assert.ok(rowOf(1).querySelector(".badge.tag") === null);
  stored = await chrome.storage.local.get(["tagPages"]);
  assert.deepEqual(
    stored.tagPages?.map((page) => page.url),
    ["https://youtube.com/watch"],
  );
  // Tag domain…: the same picker over the row's host; the entry is the bare host and covers every page on it
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag domain…")).click();
  assert.equal(q(pick, ".tag-pick-title").textContent, "Tags for domain github.com");
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  stored = await chrome.storage.local.get(["tagPages"]);
  assert.deepEqual(
    stored.tagPages?.map((page) => page.url),
    ["https://youtube.com/watch", "github.com"],
  );
  assert.equal(q(rowOf(1), ".badge.tag").textContent, "⌂ Work", "the badge says the tag comes from the domain entry");
  assert.ok(q(rowOf(1), ".badge.tag").classList.contains("domain"));
  assert.match(rowOf(1).dataset.tipTags ?? "", /⌂ Work/, "the tip's pill says so too");
  // the page picker shows a tag it gets from the site entry ticked and locked
  open(1);
  const inherited = q<HTMLInputElement>(pickRow("Work"), "input");
  assert.equal(inherited.checked, true);
  assert.equal(inherited.disabled, true, "unticking the page would change nothing: the site entry keeps it");
  assert.match(pickRow("Work").title, /github\.com/);
  q(pick, ".tag-pick-cancel").click();
  await tick();
  menu.hidden = true;
  // unticking in the site picker drops the site entry; the page badge goes with it
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag domain…")).click();
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  assert.ok(rowOf(1).querySelector(".badge.tag") === null);
  stored = await chrome.storage.local.get(["tagPages"]);
  assert.deepEqual(
    stored.tagPages?.map((page) => page.url),
    ["https://youtube.com/watch"],
  );
  // a pattern entry's tag carries ✱ on the badge; the page's own entry wins over the domain's
  const workId = must(stored.tags?.[0]).id;
  await chrome.storage.local.set({
    tags: [...(stored.tags ?? []), { id: "tp", name: "temp", color: "red" }],
    tagPages: [
      { url: "https://youtube.com/watch", tagIds: [workId] },
      { url: "https://github.com/pr/1", tagIds: [workId] },
      { url: "github.com", tagIds: [workId] },
      { url: "https://github.com/*", tagIds: ["tp"] },
    ],
  });
  await chrome.storage.onChanged.fire({ tagPages: {} }, "local"); // the mock's set fires nothing itself
  await new Promise((resolve) => setTimeout(resolve, 200)); // the storage refresh is debounced
  assert.deepEqual(
    qa(rowOf(1), ".badge.tag").map((el) => el.textContent),
    ["Work", "✱ temp"],
  );
  // the Tag URL… picker shows where a tag comes from after its name (⌂ domain, ✱ pattern)
  open(1);
  assert.deepEqual(
    qa(pick, ".tag-pick:not(.tag-new)").map(
      (el) => `${q(el, ".tag-name").textContent}:${el.querySelector(".tag-origin")?.textContent ?? ""}`,
    ),
    ["Work:⌂", "temp:✱"],
  );
  assert.match(q<HTMLElement>(pickRow("temp"), ".tag-origin").title, /github\.com\/\*/);
  q(pick, ".tag-pick-cancel").click();
  await tick();
  menu.hidden = true;
  // an untick that takes a tag off more than one open tab asks first: over a selection of two rows,
  // Cancel brings the picker back with the untick staged; Apply writes it
  const ask = byId<HTMLDialogElement>("ask-dialog");
  await chrome.storage.local.set({
    tagPages: [
      { url: "https://youtube.com/watch", tagIds: [workId] },
      { url: "https://github.com/pr/1", tagIds: [workId] },
      { url: "https://github.com/*", tagIds: ["tp"] },
    ], // no domain entry: tab 1 would keep Work from it, and one tab losing it asks nothing
  });
  await chrome.storage.onChanged.fire({ tagPages: {} }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  q(rowOf(1), 'input[type="checkbox"]').click();
  q(rowOf(2), 'input[type="checkbox"]').click();
  await tick();
  open(1);
  assert.equal(q(pick, ".tag-pick-title").textContent, "Tags for 2 tabs");
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, true, "both rows carry it");
  q<HTMLInputElement>(pickRow("Work"), "input").click();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  assert.equal(ask.open, true);
  assert.match(q(ask, ".ask-message").textContent ?? "", /^Unticking "Work" takes it off 2 open tabs:/);
  assert.equal(q(ask, ".ask-ok").textContent, "Apply");
  q(ask, ".ask-cancel").click();
  await tick();
  await tick();
  assert.equal(q<HTMLInputElement>(pickRow("Work"), "input").checked, false, "Cancel: the picker is back, untick kept");
  assert.equal(q<HTMLButtonElement>(pick, ".tag-pick-apply").disabled, false);
  assert.deepEqual(
    qa(rowOf(2), ".badge.tag").map((el) => el.textContent),
    ["Work"],
    "nothing written",
  );
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  q(ask, ".ask-ok").click();
  await tick();
  await tick();
  await tick();
  stored = await chrome.storage.local.get(["tagPages"]);
  assert.deepEqual(
    stored.tagPages?.map((page) => page.url),
    ["https://github.com/*"],
    "both page entries lost their only tag",
  );
  assert.ok(rowOf(2).querySelector(".badge.tag") === null);
  assert.deepEqual(
    qa(rowOf(1), ".badge.tag").map((el) => el.textContent),
    ["✱ temp"],
  );
  q(rowOf(1), 'input[type="checkbox"]').click();
  q(rowOf(2), 'input[type="checkbox"]').click();
  await tick();
  await chrome.storage.local.set({
    tags: (await chrome.storage.local.get("tags")).tags?.filter((tag) => tag.id !== "tp"),
    tagPages: [{ url: "https://youtube.com/watch", tagIds: [workId] }],
  });
  await chrome.storage.onChanged.fire({ tagPages: {} }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
});

test("UI - Sidepanel - TAGS: the Tags chip opens a picker; ticks narrow the filter, label and count follow", {
  skip: !TAGS_ON,
}, async () => {
  const menu = byId("ctx-menu");
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  // a second tag on tab 3 (Work is on tab 2 from the test above): added in the picker, then Apply
  rowOf(3).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag URL…")).click();
  const pick = byId("tag-assign-pop");
  q<HTMLInputElement>(pick, ".tag-new-name").value = "bills";
  q(pick, ".tag-new-add").click();
  await tick();
  await tick();
  await tick();
  q(pick, ".tag-pick-apply").click();
  await tick();
  await tick();
  const chip = q(document, '#filters button[data-filter="tags"]');
  const pop = byId("tags-pop");
  chip.click();
  await tick();
  assert.equal(chip.getAttribute("aria-pressed"), "true", "the chip is the active filter");
  const picks = qa<HTMLInputElement>(pop, ".tag-pick input");
  assert.deepEqual(
    qa(pop, ".tag-pick").map((el) => `${q(el, ".tag-name").textContent} ${q(el, ".tag-pick-count").textContent}`),
    ["Work 1", "bills 1"],
    "one tick per tag with its count",
  );
  const shown = () =>
    qa(document, ".row")
      .map((el) => el.dataset.tabId)
      .sort();
  assert.deepEqual(shown(), ["2", "3"], "no tick: every tagged tab");
  picks[1]?.click();
  await tick();
  assert.deepEqual(shown(), ["3"], "ticked: only that tag");
  assert.equal(q(chip, ".chip-label").textContent, "bills", "one tick: the chip names it");
  assert.equal(q(chip, ".tag-count").textContent, "1");
  assert.equal(q<HTMLElement>(chip, ".tag-dot").hidden, false);
  assert.equal(q<HTMLElement>(chip, ".tag-dot").style.background, "#1a73e8");
  qa<HTMLInputElement>(pop, ".tag-pick input")[0]?.click();
  await tick();
  assert.equal(q(chip, ".chip-label").textContent, "2 tags");
  assert.deepEqual(shown(), ["2", "3"], "OR over the ticks");
  q(pop, ".tag-pick-clear").click();
  await tick();
  assert.equal(q(chip, ".chip-label").textContent, "Tags", "cleared");
  assert.deepEqual(shown(), ["2", "3"]);
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
});

test("UI - Sidepanel - TAGS: quick launch Tags view — rows filter, menu renames / recolors / removes, ☰ undoes", {
  skip: !TAGS_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const winBtn = byId<HTMLButtonElement>("win-list-btn");
  const pop = byId("windows-pop");
  const ctx = byId("ctx-menu");
  const chip = q(document, '#filters button[data-filter="tags"]');
  // happy-dom never reports the popover open, so renders do not refill it: reopen to read it
  const openTagsView = async () => {
    winBtn.click();
    await tick();
    must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Tags"))).click();
    await tick();
  };
  winBtn.click();
  await tick();
  assert.equal(must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Tags"))).textContent, "Tags (2)");
  await openTagsView();
  const tagRows = () => qa<HTMLElement>(pop, ".win-row[data-tag-id]");
  assert.deepEqual(
    tagRows().map((el) => `${q(el, ".win-title").textContent} · ${q(el, ".win-stats").textContent}`),
    ["Work · 1 tab · 1 window", "bills · 1 tab · 1 window"],
  );
  assert.equal(q<HTMLElement>(must(tagRows()[0]), ".win-dot").style.background, "#188038");
  // click = the list filtered to that tag
  must(tagRows()[1]).click();
  await tick();
  assert.equal(chip.getAttribute("aria-pressed"), "true");
  assert.equal(q(chip, ".chip-label").textContent, "bills");
  assert.deepEqual(
    qa(document, ".row").map((el) => el.dataset.tabId),
    ["3"],
  );
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
  // ⋯ menu: color, rename in place, remove
  await openTagsView();
  must(qa<HTMLButtonElement>(pop, ".win-menu-btn")[0]).click();
  await tick();
  assert.equal(q(ctx, ".ctx-title").textContent, "Work");
  assert.deepEqual(
    qa(ctx, ".ctx-item")
      .map((el) => el.textContent)
      .filter((label) => !/^[A-Z][a-z]+$/.test(label)),
    ["Rename tag…", "Tag color ▸", "Remove tag"],
    "the nine color names sit in the submenu",
  );
  assert.equal(q(ctx, ".ctx-submenu .ctx-item.current").textContent, "Green", "current color marked");
  must(qa(ctx, ".ctx-submenu .ctx-item").find((el) => el.textContent === "Red")).click();
  await settle();
  let tags = (await chrome.storage.local.get("tags")).tags ?? [];
  assert.equal(tags[0]?.color, "red");
  await openTagsView();
  assert.equal(q<HTMLElement>(must(tagRows()[0]), ".win-dot").style.background, "#d93025", "the row follows");
  must(qa<HTMLButtonElement>(pop, ".win-menu-btn")[0]).click();
  await tick();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename tag…")).click();
  await tick();
  const input = q<HTMLInputElement>(pop, ".rename-input");
  assert.equal(input.value, "Work");
  input.value = "Job";
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle();
  tags = (await chrome.storage.local.get("tags")).tags ?? [];
  assert.equal(tags[0]?.name, "Job");
  assert.equal(q(must(tagRows()[0]), ".win-title").textContent, "Job", "renamed in place");
  // a clashing rename is refused (toast), the name stays
  must(qa<HTMLButtonElement>(pop, ".win-menu-btn")[0]).click();
  await tick();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Rename tag…")).click();
  await tick();
  q<HTMLInputElement>(pop, ".rename-input").value = "BILLS";
  q(pop, ".rename-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle();
  assert.equal(((await chrome.storage.local.get("tags")).tags ?? [])[0]?.name, "Job");
  assert.match(byId("toast").textContent ?? "", /exists/);
  // Remove tag → the trash; ☰ offers the undo
  must(qa<HTMLButtonElement>(pop, ".win-menu-btn")[0]).click();
  await tick();
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Remove tag")).click();
  await settle();
  tags = (await chrome.storage.local.get("tags")).tags ?? [];
  assert.deepEqual(
    tags.map((tag) => tag.name),
    ["bills"],
  );
  assert.ok(q(document, '.row[data-tab-id="2"]').querySelector(".badge.tag") === null, "its badge is gone");
  await openTagsView();
  assert.deepEqual(
    tagRows().map((el) => q(el, ".win-title").textContent),
    ["bills"],
    "the view follows",
  );
  pop.hidePopover?.();
  byId("quick-actions-btn").click();
  await tick();
  assert.ok(
    !qa(ctx, ".ctx-item").some((el) => el.textContent === "Undo last remove in Tags"),
    "undo is Settings' business: not in ☰",
  );
  ctx.hidden = true;
  const { restoreTags } = await import("../../../src/app/storage.ts");
  await restoreTags(); // Settings → Tags → Restore last removal
  await chrome.storage.onChanged.fire({ tags: {} }, "local"); // the panel follows the storage change
  await settle();
  tags = (await chrome.storage.local.get("tags")).tags ?? [];
  assert.deepEqual(
    tags.map((tag) => tag.name),
    ["bills", "Job"],
  );
  assert.equal(q(q(document, '.row[data-tab-id="2"]'), ".badge.tag").textContent, "Job", "the page got it back");
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
});

test("UI - Sidepanel - TAGS: window blur closes the picker with a half-typed new tag (like the context menu)", {
  skip: !TAGS_ON,
}, async () => {
  const menu = byId("ctx-menu");
  const pick = byId("tag-assign-pop");
  q(document, ".row").dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Tag URL…")).click();
  q<HTMLInputElement>(pick, ".tag-new-name").value = "half";
  window.dispatchEvent(new window.Event("blur"));
  await tick();
  assert.equal(byId<HTMLDialogElement>("ask-dialog").open, false, "no question when focus leaves the panel");
  assert.equal((await chrome.storage.local.get("tags")).tags?.length, 2, "nothing written");
});

test("UI - Sidepanel - SPLIT_VIEW: row menu pairs two tabs into Chrome's split view, badges them, offers Unsplit", {
  skip: !SPLIT_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const ctx = byId("ctx-menu");
  const listEl = byId("tab-list");
  const items = () => qa<HTMLButtonElement>(ctx, ".ctx-item").map((el) => el.textContent);
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  // fixture: tabs 1 and 2 side by side in window 1, tab 3 pinned in window 2; Group by
  // window shows them in that order (Recently used would put Inbox between them)
  Object.assign(must(tabs[0]), { windowId: 1, index: 0, groupId: -1 });
  Object.assign(must(tabs[1]), { windowId: 1, index: 1, groupId: -1 });
  const sortSel = byId<HTMLSelectElement>("sort");
  const sortAtStart = sortSel.value;
  sortSel.value = "window";
  sortSel.dispatchEvent(new window.Event("change"));
  await chrome.tabs.onUpdated.fire(1, {});
  await settle();

  // one row: split with the row above / below it in the list (when there is one)
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!items().includes("Split with previous tab"), "first row: nothing above");
  assert.ok(items().includes("Split with next tab"), "the row below is the partner");
  assert.equal(
    must(qa<HTMLButtonElement>(ctx, ".ctx-item").find((el) => el.textContent === "Split with next tab")).title,
    "Some Video",
    "the partner's title in the tooltip",
  );
  q(ctx, ".ctx-close").click();
  rowOf(2).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(items().includes("Split with previous tab"), "second row: the row above");
  // the row below is Inbox, the last row of window 1 pairs across a window boundary: the
  // label says so, since that tab will be brought over
  assert.ok(items().includes("Split with next tab (next window)"), "the row below (Inbox, pinned, other window)");
  assert.ok(!items().includes("Split with next tab"), "the plain label is for a same-window neighbour");
  q(ctx, ".ctx-close").click();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Split with next tab")).click();
  await settle();
  assert.ok(calls.includes("tabs.createSplit 1,2"), "adjacent already: just the split");
  assert.ok(!calls.some((c) => c.startsWith("tabs.move")), "no move needed");
  assert.ok(
    qa(rowOf(1), ".badge").some((el) => el.textContent === "split"),
    "badge on the pair",
  );
  assert.ok(qa(rowOf(2), ".badge").some((el) => el.textContent === "split"));
  // the pair reads like a tab group: a Split sub-header (divided-window icon) with the two rows nested under it
  const splitHeader = q(document, ".split-header");
  assert.equal(q(splitHeader, ".tg-title").textContent, "Split");
  assert.ok(q(splitHeader, "svg"), "divided-window icon");
  assert.equal(q(splitHeader, ".tg-count").textContent, "2/2", "visible/total, like a group header");
  assert.ok(splitHeader.nextElementSibling === rowOf(1), "first member right under the header");
  assert.ok(rowOf(1).nextElementSibling === rowOf(2), "second member next");
  assert.ok(rowOf(1).classList.contains("in-split") && rowOf(2).classList.contains("in-split"), "nested rows");
  assert.ok(!rowOf(3).classList.contains("in-split"));
  // hover: "Split view", a rule, then the two tabs numbered with their urls
  splitHeader.dispatchEvent(new window.MouseEvent("mouseover", { bubbles: true }));
  const tip = byId("hover-tip");
  assert.equal(tip.hidden, false);
  assert.ok(tip.textContent.startsWith("Split view"));
  assert.ok(q(tip, "hr.tip-divider"), "a rule under the title");
  assert.deepEqual(
    qa(tip, "ol.tip-list > li").map((li) => li.firstChild?.textContent),
    ["My Pull Request", "Some Video"],
  );
  assert.deepEqual(
    qa(tip, ".tip-url").map((el) => el.textContent),
    ["https://github.com/pr/1", "https://youtube.com/watch"],
  );
  listEl.dispatchEvent(new window.Event("mouseleave"));
  // one member filtered out: the header stays, counting 1/2, the row still nested
  const search = byId<HTMLInputElement>("search");
  search.value = "Video";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  assert.deepEqual(
    qa(document, ".row").map((el) => el.dataset.tabId),
    ["2"],
  );
  assert.equal(q(document, ".split-header .tg-count").textContent, "1/2");
  assert.ok(rowOf(2).classList.contains("in-split"));
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  // the sub-header's own menu: Unsplit first, then the tab actions over the pair
  // (re-queried: the search above re-rendered the list)
  q(document, ".split-header").dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(q(ctx, ".ctx-title").textContent, "Split view");
  assert.equal(items()[0], "Unsplit");
  assert.ok(items().includes("Snooze 2 tabs") && items().includes("Close 2 tabs"), "actions over both tabs");
  q(ctx, ".ctx-close").click();
  // the pair stays together in a sort that would part them (recent: tab 2 is an hour older)
  sortSel.value = "title";
  sortSel.dispatchEvent(new window.Event("change"));
  await settle();
  const order = qa(document, ".row").map((el) => el.dataset.tabId);
  assert.equal(order.indexOf("2"), order.indexOf("1") + 1, "partner right after the first member");
  assert.ok(q(document, ".split-header").nextElementSibling === rowOf(1), "the sub-header in a flat sort too");
  sortSel.value = "window";
  sortSel.dispatchEvent(new window.Event("change"));
  await settle();

  // a split member gets Unsplit instead
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(items().includes("Unsplit"));
  assert.ok(!items().some((label) => label.startsWith("Split with")));
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Unsplit")).click();
  await settle();
  assert.ok(calls.includes("tabs.unsplit 500"));
  assert.ok(!qa(rowOf(1), ".badge").some((el) => el.textContent === "split"), "badge gone");
  assert.ok(document.querySelector(".split-header") === null, "sub-header gone");
  assert.ok(
    !rowOf(1).classList.contains("in-split") && !rowOf(2).classList.contains("in-split"),
    "rows back at the top level",
  );

  // two ticked rows: one item. Inbox is pinned in window 2, the anchor is not: it is moved
  // over (Chrome unpins it on the way, which is the anchor's state) and split, no refusal
  q<HTMLInputElement>(rowOf(1), "input").click();
  q<HTMLInputElement>(rowOf(3), "input").click();
  await tick();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(items().includes("Split 2 selected tabs"));
  // the neighbour items are the clicked row's own: a selection never takes them away
  assert.ok(items().includes("Split with next tab"), "next-tab item beside the ticked-pair item");
  q(ctx, ".ctx-close").click();
  // three ticked: Chrome splits exactly two, so no pair item — the neighbour items still show
  q<HTMLInputElement>(rowOf(2), "input").click();
  await tick();
  rowOf(2).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!items().includes("Split 2 selected tabs"), "three ticked: no pair item");
  assert.ok(items().includes("Split with previous tab") && items().includes("Split with next tab (next window)"));
  q(ctx, ".ctx-close").click();
  q<HTMLInputElement>(rowOf(2), "input").click(); // back to the pair 1 + 3
  await tick();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Split 2 selected tabs")).click();
  await settle();
  assert.ok(calls.includes('tabs.move 3 {"windowId":1,"index":1}'), "partner moved right after the anchor");
  assert.ok(!calls.some((c) => c.startsWith("tabs.update 3")), "already unpinned by the move: no pin update");
  assert.ok(calls.includes("tabs.createSplit 1,3"));
  assert.ok(
    calls.indexOf('tabs.move 3 {"windowId":1,"index":1}') < calls.indexOf("tabs.createSplit 1,3"),
    "move first",
  );
  assert.equal(q<HTMLInputElement>(rowOf(1), "input").checked, false, "the pair leaves the selection");
  assert.equal(q<HTMLInputElement>(rowOf(3), "input").checked, false);
  // Unsplit from the sub-header's menu
  q(document, ".split-header").dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Unsplit")).click();
  await settle();
  assert.ok(calls.includes("tabs.unsplit 500"), "the header menu unsplits the pair");
  assert.ok(document.querySelector(".split-header") === null);
  // a pinned anchor and an unpinned partner further down its own window: the partner is moved
  // beside it, pinned to match, then seated beside it again (pinning moves a tab into the
  // pinned run — the mock never renumbers indexes, so the re-read still finds it at index 3)
  Object.assign(must(tabs[0]), { pinned: true, index: 0 });
  Object.assign(must(tabs[2]), { windowId: 1, pinned: false, index: 3 });
  await chrome.tabs.onUpdated.fire(1, { pinned: true });
  await settle();
  q<HTMLInputElement>(rowOf(1), "input").click();
  q<HTMLInputElement>(rowOf(3), "input").click();
  await tick();
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  calls.length = 0;
  must(qa(ctx, ".ctx-item").find((el) => el.textContent === "Split 2 selected tabs")).click();
  await settle();
  assert.deepEqual(
    calls.filter((c) => /^tabs\.(move|update|createSplit)/.test(c)),
    [
      'tabs.move 3 {"windowId":1,"index":1}',
      'tabs.update 3 {"pinned":true}',
      'tabs.move 3 {"windowId":1,"index":1}',
      "tabs.createSplit 1,3",
    ],
    "move beside, pin to match, seat again, split",
  );
  await chrome.tabs.unsplit(500);
  Object.assign(must(tabs[0]), { pinned: false });
  await settle();

  // Chrome < 155 (no createSplit): no split items at all — the row menu and the Split
  // header's menu alike (a pair Chrome made itself still renders, but cannot be unsplit here)
  const api = chrome.tabs as unknown as { createSplit?: unknown };
  const createSplit = api.createSplit;
  delete api.createSplit;
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.ok(!items().some((label) => /Split view|Unsplit/.test(label)), "nothing split-related offered");
  q(ctx, ".ctx-close").click();
  Object.assign(must(tabs[0]), { splitViewId: 7 });
  Object.assign(must(tabs[1]), { splitViewId: 7 });
  await chrome.tabs.onUpdated.fire(1, { title: "My Pull Request" }); // a rendered prop: the panel refreshes
  await settle();
  q(document, ".split-header").dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(q(ctx, ".ctx-title").textContent, "Split view");
  assert.ok(!items().includes("Unsplit"), "no Unsplit without the API");
  assert.ok(items().includes("Close 2 tabs"), "the tab actions over the pair stay");
  q(ctx, ".ctx-close").click();
  must(tabs[0]).splitViewId = -1;
  must(tabs[1]).splitViewId = -1;
  api.createSplit = createSplit;

  // restore the fixture
  Object.assign(must(tabs[2]), { windowId: 2, pinned: true, index: 0, splitViewId: -1 });
  must(tabs[0]).splitViewId = -1;
  sortSel.value = sortAtStart;
  sortSel.dispatchEvent(new window.Event("change"));
  await chrome.tabs.onUpdated.fire(3, { pinned: true });
  await settle();
});

// the worker is gone (extension just reloaded, the panel page outliving its context):
// every sendMessage rejects. The panel must still report and finish, never leak a rejection.
test("UI - Sidepanel - A rejecting worker: bulk snooze reports and finishes every tab, row and history buttons stay quiet", async () => {
  const original = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (msg: { type: string }) => {
    calls.push(`sendMessage ${msg.type}`);
    throw new Error("Could not establish connection. Receiving end does not exist.");
  };
  try {
    q(document, '#filters button[data-filter="all"]').click();
    const selectAll = byId<HTMLInputElement>("select-all");
    selectAll.checked = true;
    selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
    const selected = Number(must(byId("bulk-count").textContent.match(/(\d+) selected/))[1]);
    assert.ok(selected > 1, "test needs a multi-selection");
    calls.length = 0;
    byId("bulk-snooze").click();
    await tick();
    await tick();
    assert.equal(calls.filter((c) => c === "sendMessage snooze-tabs").length, 1, "one message for the whole batch");
    assert.match(byId("toast").textContent, new RegExp(`Could not snooze ${selected} tab`));

    q(document, '[data-action="toggle-protect"]').click();
    byId("hist-back").click();
    byId("hist-forward").click();
    await tick(); // an unhandled rejection here fails the run

    // an op that awaits the worker's answer says so when the answer is an error
    byId("toast").textContent = "";
    q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
    must(qa(byId("ctx-menu"), ".ctx-item").find((el) => /^Protect domain/.test(el.textContent ?? ""))).click();
    await tick();
    await tick();
    assert.match(byId("toast").textContent, /Could not protect.*Receiving end does not exist/);
  } finally {
    chrome.runtime.sendMessage = original;
  }
});

// a row whose window vanished between the render and the click: no unhandled rejection, a
// message, and a refresh so the stale row goes
test("UI - Sidepanel - Activating a tab whose window is gone reports instead of rejecting", async () => {
  const original = chrome.windows.update;
  chrome.windows.update = async (id: number) => {
    calls.push(`windows.update ${id}`);
    throw new Error(`No window with id: ${id}.`);
  };
  try {
    byId("toast").textContent = "";
    calls.length = 0;
    q(document, '.row[data-tab-id="2"] .title').click();
    await tick();
    await tick();
    assert.match(byId("toast").textContent, /Could not switch to the tab: No window with id/);
    await tick(); // an unhandled rejection here fails the run
  } finally {
    chrome.windows.update = original;
  }
});

// one id closed meanwhile must not stop the batch: every live tab closes, the stale ones are named
test("UI - Sidepanel - Bulk close with a stale id closes the live tabs and reports the rest", async () => {
  const original = chrome.tabs.remove;
  const fixture = [...tabs];
  const removed: number[] = [];
  // Chrome-faithful: the list is removed in order and the call rejects at the first unknown id
  chrome.tabs.remove = async (ids: number | number[]) => {
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index === -1) {
        throw new Error(`No tab with id: ${id}.`);
      }
      tabs.splice(index, 1);
      removed.push(id);
    }
    return removed.length; // the stub's own signature (calls.push): nothing reads the result
  };
  try {
    q(document, '#filters button[data-filter="all"]').click();
    await tick();
    for (const id of [1, 2, 3]) {
      q<HTMLInputElement>(document, `.row[data-tab-id="${id}"] input[type="checkbox"]`).click();
    }
    await tick();
    tabs.splice(
      tabs.findIndex((tab) => tab.id === 2),
      1,
    ); // closed elsewhere inside the debounce
    byId("toast").textContent = "";
    byId("bulk-close").click();
    await tick();
    await tick();
    const ask = byId<HTMLDialogElement>("ask-dialog");
    assert.equal(ask.open, true, "a multi-close asks through the in-panel dialog");
    assert.equal(q(ask, ".ask-message").textContent, "Close 3 tabs?");
    q(ask, ".ask-ok").click();
    await tick();
    await tick();
    assert.deepEqual(removed.sort(), [1, 3], "every live tab closed, the stale id did not stop the batch");
    assert.match(byId("toast").textContent, /already closed/);
  } finally {
    chrome.tabs.remove = original;
    tabs.splice(0, tabs.length, ...fixture);
  }
});

// Parked rows carry positional ids: after the parked list changes outside this panel (another
// panel, Settings → Restore last removal), a ticked id names a different tab — the selection
// must go, as it does for live tabs closed outside the panel
test("UI - Sidepanel - PARKED_WINDOWS: a parked selection is cleared when the parked list changed elsewhere", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const tabsOf = (titles: string[]) => titles.map((title) => ({ url: `https://${title}.example.com/`, title }));
  await chrome.storage.local.set({
    parkedWindows: [{ id: "p-sel", parkedAt: Date.now(), tabs: tabsOf(["one", "two", "three", "four"]), groups: [] }],
    parkedTrash: [],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  const scope = byId<HTMLSelectElement>("scope");
  scope.value = "parked-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  const rowOf = (title: string) =>
    must(qa(document, ".row.parked").find((row) => q(row, ".title").textContent === title));
  q(rowOf("three"), 'input[type="checkbox"]').click();
  await tick();
  assert.match(byId("bulk-count").textContent, /1 selected/);

  // tab "one" removed elsewhere: the id ticked above now sits on "four"
  await chrome.storage.local.set({
    parkedWindows: [{ id: "p-sel", parkedAt: Date.now(), tabs: tabsOf(["two", "three", "four"]), groups: [] }],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  assert.match(byId("bulk-count").textContent, /0 selected/, "nothing selected after an outside edit");
  assert.ok(
    qa<HTMLInputElement>(document, '.row.parked input[type="checkbox"]').every((box) => !box.checked),
    "no row ticked",
  );

  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [] });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
});

// a ticked tag removed (or disabled) in Settings must leave the filter: kept, it matched nothing
// while the chip read "Tags" as if nothing were ticked
test("UI - Sidepanel - TAGS: a ticked tag removed elsewhere leaves the Tags filter", { skip: !TAGS_ON }, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const urlOf = (id: number) => tabs.find((tab) => tab.id === id)?.url ?? "";
  await chrome.storage.local.set({
    tags: [
      { id: "t-stale", name: "Stale", color: "blue" },
      { id: "t-keep", name: "Keep", color: "red" },
    ],
    tagPages: [
      { url: urlOf(2), tagIds: ["t-stale"] },
      { url: urlOf(3), tagIds: ["t-keep"] },
    ],
  });
  await chrome.storage.onChanged.fire({ tags: {}, tagPages: {} }, "local");
  await settle();
  const chip = q(document, '#filters button[data-filter="tags"]');
  const pop = byId("tags-pop");
  chip.click();
  await tick();
  must(qa(pop, ".tag-pick").find((el) => q(el, ".tag-name").textContent === "Stale"))
    .querySelector("input")
    ?.click();
  await tick();
  assert.equal(q(chip, ".chip-label").textContent, "Stale");
  const shown = () => qa(document, ".row").map((el) => el.dataset.tabId);
  assert.deepEqual(shown(), ["2"]);

  await chrome.storage.local.set({
    tags: [{ id: "t-keep", name: "Keep", color: "red" }],
    tagPages: [{ url: urlOf(3), tagIds: ["t-keep"] }],
  });
  await chrome.storage.onChanged.fire({ tags: {}, tagPages: {} }, "local");
  await settle();
  assert.equal(q(chip, ".chip-label").textContent, "Tags", "no tick left");
  assert.deepEqual(shown(), ["3"], "no tick = every tagged tab, not an empty list");

  q(document, '#filters button[data-filter="all"]').click();
  await chrome.storage.local.set({ tags: [], tagPages: [] });
  await chrome.storage.onChanged.fire({ tags: {}, tagPages: {} }, "local");
  await settle();
});

// the quick launch stays live in the Parked windows scope, so its Pins / Groups menus must act
// on the live sets: state.allTabs / tabGroups hold the parked snapshot there
test("UI - Sidepanel - PARKED_WINDOWS: quick launch Pins and Groups menus act on live tabs while the list shows parked windows", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p-live", parkedAt: Date.now(), tabs: [{ url: "https://p.example.com/", title: "P" }], groups: [] },
    ],
    parkedTrash: [],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
  const scope = byId<HTMLSelectElement>("scope");
  scope.value = "parked-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  const pop = byId("windows-pop");
  const ctx = byId("ctx-menu");
  byId("win-list-btn").click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Pins"))).click();
  await tick();
  const pinRow = must(pop.querySelector<HTMLElement>('.win-row[data-tab-id="3"]'));
  const pinTitle = q(pinRow, ".win-title").textContent;
  q(must(pinRow.parentElement), ".win-menu-btn").click();
  await tick();
  assert.equal(q(ctx, ".ctx-title").textContent, pinTitle, 'the live tab\'s own title, not "Tab"');
  const liveWindows = new Set(tabs.map((tab) => tab.windowId));
  const moveTargets = qa(q(ctx, ".ctx-submenu:not(.tags):not(.durations)"), ".ctx-item").map(
    (el) => el.textContent ?? "",
  );
  assert.ok(
    moveTargets.filter((label) => /^Window/.test(label)).length === liveWindows.size - 1,
    `live windows as Move-to targets (own window skipped): ${moveTargets.join(" | ")}`,
  );
  assert.ok(!moveTargets.some((label) => /^Parked window/.test(label)), "no synthetic parked window as a target");
  q(ctx, ".ctx-close").click();

  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Groups"))).click();
  await tick();
  const groupRow = must(pop.querySelector<HTMLElement>('.win-row[data-tab-group-id="7"]'));
  q(must(groupRow.parentElement), ".win-menu-btn").click();
  await tick();
  assert.equal(ctx.hidden, false, "the group menu opens");
  assert.equal(q(ctx, ".ctx-title").textContent, q(groupRow, ".win-title").textContent);
  q(ctx, ".ctx-close").click();
  document.body.click();

  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [] });
  await chrome.storage.onChanged.fire({ parkedWindows: {} }, "local");
  await settle();
});

// Filter, scope and sort written elsewhere (Settings → Restore defaults, another panel): with the
// default shared view this panel takes them over; with the independent view it keeps its own
test("UI - Sidepanel - Shared view follows a foreign filter / scope / sort change; the independent view keeps its own", async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const sort = byId<HTMLSelectElement>("sort");
  const scope = byId<HTMLSelectElement>("scope");
  const pressed = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
  const { ui: before } = await chrome.storage.local.get("ui");
  const base = { ...before, defaultFilter: "all", scope: "all-windows", sort: "recent" };
  await chrome.storage.local.set({ ui: base });
  await chrome.storage.onChanged.fire({ ui: { newValue: base } }, "local");
  await settle();
  assert.equal(sort.value, "recent");

  const foreign = { ...base, defaultFilter: "snoozed", scope: "current-window", sort: "title" };
  await chrome.storage.local.set({ ui: foreign });
  await chrome.storage.onChanged.fire({ ui: { newValue: foreign } }, "local");
  await settle();
  assert.equal(pressed(), "snoozed", "shared: the filter followed");
  assert.equal(scope.value, "current-window", "shared: the scope followed");
  assert.equal(sort.value, "title", "shared: the sort followed");
  calls.length = 0;
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
  const written = calls.filter((c) => c.startsWith("storage.set")).at(-1) ?? "";
  assert.match(written, /"scope":"current-window"/, "the next click persists the adopted view, not the boot one");
  assert.match(written, /"sort":"title"/);

  const independent = {
    ...foreign,
    defaultFilter: "awake",
    scope: "all-windows",
    sort: "recent",
    panelView: "independent",
  };
  await chrome.storage.local.set({ ui: independent });
  await chrome.storage.onChanged.fire({ ui: { newValue: independent } }, "local");
  await settle();
  assert.equal(pressed(), "all", "independent: the filter stays");
  assert.equal(scope.value, "current-window", "independent: the scope stays");
  assert.equal(sort.value, "title", "independent: the sort stays");

  // back to the fixture's view for the tests after this one
  const restore = { ...base, panelView: "shared" };
  await chrome.storage.local.set({ ui: restore });
  await chrome.storage.onChanged.fire({ ui: { newValue: restore } }, "local");
  await settle();
  assert.equal(sort.value, "recent");
  assert.equal(scope.value, "all-windows");
});

// T-0150: every open panel shares one main thread, so what the OTHER panels do on a click matters.
// A click's ui write moves the view only (filter / sort / direction): the shared view renders the
// adopted view without re-querying the tabs; the independent view, which adopted nothing, does nothing
test("UI - Sidepanel - A foreign view-only ui write renders without a refresh; the independent view does nothing", async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
  const refreshes = () => calls.filter((call) => call.startsWith("windows.getLastFocused")).length;
  const pressed = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
  const sentinel = () => {
    q(document, "#tab-list").firstElementChild?.setAttribute("data-sentinel", "1");
    return () => document.querySelector("#tab-list [data-sentinel]") !== null; // still the old DOM?
  };
  const { ui: base } = await chrome.storage.local.get("ui");
  const clicked = {
    ...base,
    defaultFilter: "snoozed",
    sortDirections: { ...(base.sortDirections ?? {}), recent: "desc" },
  };
  await chrome.storage.local.set({ ui: clicked });
  calls.length = 0;
  const untouched = sentinel();
  await chrome.storage.onChanged.fire({ ui: { oldValue: base, newValue: clicked } }, "local");
  await settle();
  assert.equal(pressed(), "snoozed", "shared: the filter followed");
  assert.equal(untouched(), false, "shared: the list was rendered");
  assert.equal(refreshes(), 0, "shared: no tabs re-query for a view-only write");

  const themed = { ...clicked, theme: clicked.theme === "light" ? "dark" : "light" }; // earlier tests may have left either
  await chrome.storage.local.set({ ui: themed });
  calls.length = 0;
  await chrome.storage.onChanged.fire({ ui: { oldValue: clicked, newValue: themed } }, "local");
  await settle();
  assert.equal(refreshes(), 1, "a write that moves more than the view still refreshes");

  const independent = { ...themed, panelView: "independent" };
  await chrome.storage.local.set({ ui: independent });
  await chrome.storage.onChanged.fire({ ui: { oldValue: themed, newValue: independent } }, "local");
  await settle();
  const foreign = { ...independent, defaultFilter: "awake" };
  await chrome.storage.local.set({ ui: foreign });
  calls.length = 0;
  const stillThere = sentinel();
  await chrome.storage.onChanged.fire({ ui: { oldValue: independent, newValue: foreign } }, "local");
  await settle();
  assert.equal(pressed(), "snoozed", "independent: the filter stays");
  assert.equal(stillThere(), true, "independent: not even a render");
  assert.equal(refreshes(), 0, "independent: no refresh");

  const restore = { ...base, panelView: "shared" };
  await chrome.storage.local.set({ ui: restore });
  await chrome.storage.onChanged.fire({ ui: { oldValue: foreign, newValue: restore } }, "local");
  await settle();
  assert.equal(pressed(), base.defaultFilter);
});

// T-0150: a hidden panel (its window minimized or on another workspace) does no DOM work: every
// change meanwhile becomes one refresh, at once when the panel is shown
test("UI - Sidepanel - A hidden panel coalesces changes into one refresh when it is shown", async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400)); // past the visible debounce (150 ms)
  const refreshes = () => calls.filter((call) => call.startsWith("windows.getLastFocused")).length;
  const search = byId<HTMLInputElement>("search");
  q(document, '#filters button[data-filter="all"]').click(); // Inbox is awake: the All filter shows it
  await settle();
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  calls.length = 0;
  q(document, "#tab-list").firstElementChild?.setAttribute("data-sentinel", "1");
  await chrome.tabs.onCreated.fire({ id: 77, windowId: 1, url: "https://new.com/", title: "New" });
  await chrome.storage.onChanged.fire({ sharedSearch: { newValue: "inbox" } }, "session"); // adopted text renders at once when visible
  await settle();
  assert.equal(search.value, "inbox", "state still follows while hidden");
  assert.ok(document.querySelector("#tab-list [data-sentinel]"), "hidden: no render");
  assert.equal(refreshes(), 0, "hidden: no refresh");

  Reflect.deleteProperty(document, "hidden"); // back to happy-dom's own getter: visible
  document.dispatchEvent(new window.Event("visibilitychange"));
  await tick();
  await tick();
  assert.equal(refreshes(), 1, "shown: one refresh at once");
  assert.ok(document.querySelector("#tab-list [data-sentinel]") === null, "shown: rendered");
  assert.deepEqual(
    Array.from(document.querySelectorAll(".row .title")).map((el) => el.textContent),
    ["Inbox"],
    "the search adopted while hidden is applied",
  );
  search.value = ""; // back to the full list for the tests after this one
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
});

// window names / colors / pins written elsewhere (another panel's rename, the worker's restart
// recovery) must reach this panel; the fingerprint rewrite on every tab event must not re-render it
test("UI - Sidepanel - WINDOW_NAMES: a profile rename elsewhere refreshes the headers; a fingerprint-only rewrite does not render", {
  skip: TEST_FEATURES.WINDOW_NAMES?.enabled !== true,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const sort = byId<HTMLSelectElement>("sort");
  const previousSort = sort.value;
  const NOWISH = Date.now();
  const profiles = {
    "w-n1": { chromeWindowId: 1, name: "First", updatedAt: NOWISH },
    "w-n2": { chromeWindowId: 2, name: "Second", updatedAt: NOWISH },
  };
  await chrome.storage.session.set({ windowSessionMap: { 1: "w-n1", 2: "w-n2" } });
  await chrome.storage.local.set({ windowProfiles: profiles });
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await chrome.tabs.onActivated.fire({});
  await settle();
  const labelOf = (windowId: number) =>
    q(document, `.group-header[data-window-id="${windowId}"] .group-label`).textContent;
  assert.match(labelOf(2), /^Second/);

  const renamed = { ...profiles, "w-n2": { ...profiles["w-n2"], name: "Renamed", updatedAt: NOWISH + 1 } };
  await chrome.storage.local.set({ windowProfiles: renamed });
  await chrome.storage.onChanged.fire({ windowProfiles: { oldValue: profiles, newValue: renamed } }, "local");
  await settle();
  assert.match(labelOf(2), /^Renamed/, "a rename elsewhere reached this panel without a tab event");

  const churned = { ...renamed, "w-n1": { ...renamed["w-n1"], updatedAt: NOWISH + 2, tabCount: 9 } };
  const firstRow = document.querySelector(".row");
  await chrome.storage.local.set({ windowProfiles: churned });
  await chrome.storage.onChanged.fire({ windowProfiles: { oldValue: renamed, newValue: churned } }, "local");
  await settle();
  assert.ok(document.querySelector(".row") === firstRow, "fingerprint bookkeeping: no render");

  sort.value = previousSort;
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  await chrome.storage.local.set({ windowProfiles: {} });
  await chrome.storage.session.set({ windowSessionMap: {} });
  await chrome.tabs.onActivated.fire({});
  await settle();
});

// review round 2 nits: a drag whose row was re-rendered away must still end; a replaced tab id
// (Chrome swaps ids on some discards) refreshes the list; session-area writes do not
test("UI - Sidepanel - A drag ended on a detached row still resets; tabs.onReplaced refreshes; session writes do not", async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  rowOf(1).dispatchEvent(new window.Event("dragstart", { bubbles: true }));
  const dragged = rowOf(1);
  dragged.remove(); // a render replaced the list under the drag
  dragged.dispatchEvent(new window.Event("dragend", { bubbles: true })); // fires on the detached source
  await tick();
  calls.length = 0;
  rowOf(3).dispatchEvent(new window.Event("dragover", { bubbles: true, cancelable: true }));
  assert.ok(!rowOf(3).classList.contains("drop-target"), "no drag in flight: nothing to drop");
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200)); // the list back in shape

  if (!FIREFOX) {
    // Firefox has no tabs.onReplaced (a discard keeps the id): nothing to fire there
    const before = document.querySelector(".row");
    await chrome.tabs.onReplaced.fire(99, 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(document.querySelector(".row") !== before, "onReplaced re-renders");
  }

  const settled = document.querySelector(".row");
  await chrome.storage.onChanged.fire({ wakeTimes: { newValue: { 1: Date.now() } } }, "session");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(document.querySelector(".row") === settled, "a storage.session write does not render");
});

// two refreshes in flight (an explicit one racing the debounced one): the older result must not
// land over the newer one
test("UI - Sidepanel - An older refresh resolving last does not overwrite the newer state", async () => {
  const realQuery = chrome.tabs.query;
  let holdFirst: () => void = () => {};
  let queries = 0;
  chrome.tabs.query = async (info: chrome.tabs.QueryInfo = {}) => {
    queries++;
    if (queries === 1) {
      await new Promise<void>((resolve) => {
        holdFirst = resolve;
      });
      return [tabs[0]] as chrome.tabs.Tab[]; // the stale world: one tab
    }
    return realQuery(info);
  };
  try {
    await chrome.tabs.onActivated.fire({}); // refresh 1 starts (debounced) and blocks on the query
    await new Promise((resolve) => setTimeout(resolve, 200));
    await chrome.tabs.onCreated.fire({}); // refresh 2 starts, resolves at once with every tab
    await new Promise((resolve) => setTimeout(resolve, 200));
    const fresh = qa(document, ".row").length;
    assert.ok(fresh > 1, "the newer refresh rendered the full list");
    holdFirst();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(qa(document, ".row").length, fresh, "the stale result was dropped");
  } finally {
    chrome.tabs.query = realQuery;
  }
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
});

// the live filter may differ from the stored one on purpose (the Parked scope shows All for a
// stored awake / snoozed): a ui write that changes something else (theme) must not re-apply the
// stored trio over it — only a trio that changed in storage is adopted
test("UI - Sidepanel - PARKED_WINDOWS: a stored Snoozed filter holds in the Parked scope (empty list); a theme-only ui write re-applies nothing", {
  skip: !PARKED_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const pressed = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p-theme", parkedAt: Date.now(), tabs: [{ url: "https://t.example.com/", title: "T" }], groups: [] },
    ],
    parkedTrash: [],
  });
  const { ui: before } = await chrome.storage.local.get("ui");
  const parkedSnoozed = {
    ...before,
    defaultFilter: "snoozed",
    scope: "parked-windows",
    sort: "recent",
    panelView: "shared",
  };
  await chrome.storage.local.set({ ui: parkedSnoozed });
  await chrome.storage.onChanged.fire(
    { ui: { oldValue: before, newValue: parkedSnoozed }, parkedWindows: {} },
    "local",
  );
  await settle();
  assert.equal(byId<HTMLSelectElement>("scope").value, "parked-windows");
  assert.equal(pressed(), "snoozed", "the stored filter holds: the chip stays in the Parked scope");
  assert.match(q(document, "#tab-list .empty").textContent, /No snoozed tabs in parked windows/);

  const list = byId("tab-list");
  list.scrollTop = 500; // somewhere down the list
  const themed = { ...parkedSnoozed, theme: "light" };
  await chrome.storage.local.set({ ui: themed });
  await chrome.storage.onChanged.fire({ ui: { oldValue: parkedSnoozed, newValue: themed } }, "local");
  await settle();
  assert.equal(pressed(), "snoozed");
  assert.equal(list.scrollTop, 500, "nothing in the trio changed in storage: no adoption, no scroll reset");

  const restore = { ...before, panelView: "shared" };
  await chrome.storage.local.set({ ui: restore, parkedWindows: [], parkedTrash: [] });
  await chrome.storage.onChanged.fire({ ui: { oldValue: themed, newValue: restore }, parkedWindows: {} }, "local");
  await settle();
  assert.equal(byId<HTMLSelectElement>("scope").value, "all-windows");
});

// keyboard gaps: Esc inside the ask dialog must not also clear the search; Enter on a parked row
// opens its menu like a click; the quick launch's Tags view counts live tabs in the Parked scope
test("UI - Sidepanel - PARKED_WINDOWS: Esc in the dialog keeps the search, Enter opens a parked row's menu, Tags view stays live", {
  skip: !PARKED_ON || TEST_FEATURES.SIDEBAR_KEYBOARD_NAVIGATION?.enabled !== true || !TAGS_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const liveUrl = tabs.find((tab) => tab.id === 2)?.url ?? "";
  await chrome.storage.local.set({
    parkedWindows: [
      { id: "p-keys", parkedAt: Date.now(), tabs: [{ url: "https://k.example.com/", title: "Parked K" }], groups: [] },
    ],
    parkedTrash: [],
    tags: [{ id: "t-live", name: "LiveTag", color: "blue" }],
    tagPages: [{ url: liveUrl, tagIds: ["t-live"] }],
  });
  await chrome.storage.onChanged.fire({ parkedWindows: {}, tags: {}, tagPages: {} }, "local");
  await settle();

  // 1. Esc with the restore dialog open
  const search = byId<HTMLInputElement>("search");
  search.value = "foo";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();
  byId<HTMLButtonElement>("win-list-btn").click();
  await tick();
  const pop = byId("windows-pop");
  must(qa(pop, ".win-row.parked")[0]).click();
  await tick();
  await tick();
  const ask = byId<HTMLDialogElement>("ask-dialog");
  assert.equal(ask.open, true, "restore asks first");
  ask.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await tick();
  assert.equal(search.value, "foo", "Esc belongs to the dialog: the search stays");
  q(ask, ".ask-cancel").click();
  await tick();
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await tick();

  // 2. Enter on a parked row opens the parked menu
  const scope = byId<HTMLSelectElement>("scope");
  scope.value = "parked-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settle();
  const key = (name: string) =>
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  key("ArrowDown");
  key("Enter");
  await tick();
  const ctx = byId("ctx-menu");
  assert.equal(ctx.hidden, false, "Enter on a parked row opens its menu");
  assert.equal(q(ctx, ".ctx-title").textContent, "Parked K");
  q(ctx, ".ctx-close").click();

  // 3. Tags view counts the live tab while the list shows parked windows
  byId<HTMLButtonElement>("win-list-btn").click();
  await tick();
  must(qa(pop, ".win-view").find((el) => el.textContent.startsWith("Tags"))).click();
  await tick();
  const tagRow = must(qa(pop, ".win-row").find((el) => q(el, ".win-title").textContent === "LiveTag"));
  assert.match(q(tagRow, ".win-stats").textContent, /^1 tab/, "the live tab is counted in the Parked scope");
  document.body.click();

  scope.value = "all-windows";
  scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  await chrome.storage.local.set({ parkedWindows: [], parkedTrash: [], tags: [], tagPages: [] });
  await chrome.storage.onChanged.fire({ parkedWindows: {}, tags: {}, tagPages: {} }, "local");
  await settle();
});

// `/` focuses the search from anywhere — except from a text field, where it is a character
test("UI - Sidepanel - TAGS: a slash typed in the picker's new-tag field is not stolen by the search shortcut", {
  skip: !TAGS_ON,
}, async () => {
  const menu = byId("ctx-menu");
  q(document, '.row[data-tab-id="1"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  must(qa(menu, ".ctx-item").find((el) => /^Tag URL/.test(el.textContent ?? ""))).click();
  await tick();
  const pick = byId("tag-assign-pop");
  const name = q<HTMLInputElement>(pick, ".tag-new-name");
  name.focus();
  const slash = new window.KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  name.dispatchEvent(slash);
  assert.equal(slash.defaultPrevented, false, "the character is typed");
  assert.ok(document.activeElement === name, "focus stays in the field");
  q(pick, ".tag-pick-cancel").click();
  await tick();
});

// the update banner re-read storage on every storage event in every area; only its own keys matter
test("UI - Sidepanel - The update banner does not re-read storage for an unrelated session write", async () => {
  const realGet = chrome.storage.local.get;
  let reads = 0;
  chrome.storage.local.get = ((...args: Parameters<typeof realGet>) => {
    reads++;
    return realGet(...args);
  }) as typeof realGet;
  try {
    await chrome.storage.onChanged.fire({ wakeTimes: { newValue: { 1: Date.now() } } }, "session");
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(reads, 0, "nothing in the panel reads storage for a session bookkeeping write");
  } finally {
    chrome.storage.local.get = realGet;
  }
});

// an own ui write races a refresh that was already reading storage: the refresh must not put the
// pre-write ui back (the fuzzy toggle flipped back, Tabs Order reverted until the next event)
test("UI - Sidepanel - A refresh in flight during an own ui write keeps the written pref", async () => {
  const toggle = byId<HTMLInputElement>("fuzzy-toggle");
  const realGet = chrome.storage.local.get;
  let release: () => void = () => {};
  let held = false;
  chrome.storage.local.get = (async (...args: Parameters<typeof realGet>) => {
    const keys = JSON.stringify(args[0] ?? "");
    const result = await realGet(...args); // read now (the pre-write state) …
    if (!held && keys.includes('"ui"')) {
      held = true;
      await new Promise<void>((resolve) => {
        release = resolve; // … delivered only after the click wrote: the real race
      });
    }
    return result;
  }) as typeof realGet;
  try {
    await chrome.tabs.onActivated.fire({}); // a refresh starts (debounced) and blocks on its state read
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = toggle.checked;
    toggle.click(); // persists ui.experimental_fuzzySearch = !before
    await tick();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(toggle.checked, !before, "the refresh that was in flight did not revert the click");
    const written = calls.filter((c) => c.startsWith("storage.set")).at(-1) ?? "";
    const { ui } = JSON.parse(written.slice("storage.set ".length));
    await chrome.storage.onChanged.fire({ ui: { newValue: ui } }, "local"); // the own echo
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(toggle.checked, !before);
    toggle.click(); // back to the fixture's value
    await tick();
  } finally {
    chrome.storage.local.get = realGet;
  }
});

// two own writes inside one storage round trip: the first echo must not look foreign and re-apply
// the first write's view over the second
test("UI - Sidepanel - Two own ui writes before their echoes: neither echo is adopted as foreign", async () => {
  const pressed = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
  calls.length = 0;
  q(document, '#filters button[data-filter="awake"]').click();
  q(document, '#filters button[data-filter="snoozed"]').click();
  await tick();
  assert.equal(pressed(), "snoozed");
  const writes = calls
    .filter((c) => c.startsWith("storage.set"))
    .map((c) => JSON.parse(c.slice("storage.set ".length)).ui);
  assert.equal(writes.length, 2, "two ui writes");
  await chrome.storage.onChanged.fire({ ui: { oldValue: {}, newValue: writes[0] } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(pressed(), "snoozed", "the first echo is this panel's own write, not a foreign change");
  await chrome.storage.onChanged.fire({ ui: { oldValue: writes[0], newValue: writes[1] } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(pressed(), "snoozed");
  q(document, '#filters button[data-filter="all"]').click();
  await tick();
});

// the current window is the last focused NORMAL (or popup) window: a focused undocked DevTools
// window must not become the panel's "current window" (an empty Current window scope)
test("UI - Sidepanel - The current window is asked for among normal and popup windows only", async () => {
  calls.length = 0;
  await chrome.tabs.onActivated.fire({});
  await new Promise((resolve) => setTimeout(resolve, 200));
  const asked = calls.find((c) => c.startsWith("windows.getLastFocused")) ?? "";
  assert.match(asked, /"windowTypes":\["normal","popup"\]/);
});

test("UI - Sidepanel - TAB_NAMES: Rename tab… (single tab, before Copy URL) asks the name, the row shows it, search finds it, a blank name drops the rule", {
  skip: !TAB_NAMES_ON,
}, async () => {
  const rowOf = (id: number) => q(document, `.row[data-tab-id="${id}"]`);
  const menu = byId("ctx-menu");
  const pick = (label: string) => must(qa(menu, ".ctx-item").find((el) => el.textContent.startsWith(label))).click();
  const ask = byId<HTMLDialogElement>("ask-dialog");
  // a storage write refreshes the list after the 150 ms debounce
  const settleStore = () => new Promise((resolve) => setTimeout(resolve, 250));
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.deepEqual(
    qa(menu, ".ctx-item")
      .map((el) => el.textContent)
      .slice(0, 2),
    ["Rename tab…", "Copy URL"],
  );
  pick("Rename tab…");
  assert.equal(ask.open, true, "the in-page dialog asks");
  assert.equal(q<HTMLInputElement>(ask, ".ask-input").value, "My Pull Request", "prefilled with the shown title");
  q<HTMLInputElement>(ask, ".ask-input").value = " Zebra review ";
  q(ask, ".ask-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await tick();
  await tick();
  const { tabNames = [] } = await chrome.storage.local.get("tabNames");
  await chrome.storage.onChanged.fire({ tabNames: { newValue: tabNames } }, "local"); // the mock's set fires nothing
  await settleStore();
  assert.equal(tabNames.length, 1);
  assert.equal(tabNames[0]?.pattern, "https://github.com/pr/1", "a rule for the exact page");
  assert.equal(tabNames[0]?.name, "Zebra review", "trimmed");
  assert.equal(q(rowOf(1), ".title").textContent, "Zebra review", "the row shows the name");
  assert.equal(rowOf(1).dataset.tip?.split("\n")[0], "My Pull Request", "the tip keeps the real title");
  const search = byId<HTMLInputElement>("search");
  search.value = "zebra";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settleStore();
  assert.deepEqual(
    qa(document, ".row").map((row) => row.dataset.tabId),
    ["1"],
    "the custom name is searchable",
  );
  assert.ok(q(rowOf(1), ".title mark"), "and marked");
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settleStore();
  // a selection has no single name: the item is not offered
  const selectAll = byId<HTMLInputElement>("select-all");
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.match(qa(menu, ".ctx-item")[0]?.textContent ?? "", /^Copy \d+ URLs$/, "no Rename over a selection");
  byId("ctx-menu").hidden = true;
  selectAll.checked = false;
  selectAll.dispatchEvent(new window.Event("change", { bubbles: true }));
  await settleStore();
  // the menu names the tab by its custom name; a blank answer drops the page's rule (restorable in Settings)
  rowOf(1).dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  assert.equal(q(menu, ".ctx-title").textContent, "Zebra review");
  pick("Rename tab…");
  assert.equal(q<HTMLInputElement>(ask, ".ask-input").value, "Zebra review", "prefilled with the current name");
  q<HTMLInputElement>(ask, ".ask-input").value = "   ";
  q(ask, ".ask-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
  await tick();
  await tick();
  const after = await chrome.storage.local.get(["tabNames", "tabNamesTrash"]);
  await chrome.storage.onChanged.fire({ tabNames: { newValue: after.tabNames } }, "local");
  await settleStore();
  assert.deepEqual(after.tabNames, []);
  assert.equal(after.tabNamesTrash?.length, 1, "the dropped rule waits in the trash");
  assert.equal(q(rowOf(1), ".title").textContent, "My Pull Request", "the real title is back");
  await chrome.storage.local.set({ tabNamesTrash: [] });
  await settleStore();
});

test("Sidepanel - audio indicator: a playing tab shows 🔊 right after its host, not as a badge", async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  tabs.push({
    id: 60,
    windowId: 1,
    index: 20,
    active: false,
    discarded: false,
    pinned: true,
    audible: true,
    url: "https://music.test/play",
    title: "Playing",
    lastAccessed: NOW - 1000,
  });
  await chrome.tabs.onActivated.fire({});
  await settle();
  const row = q(document, '.row[data-tab-id="60"]');
  const host = q(row, ".host");
  assert.equal(q(host, ".host-text").textContent, "music.test");
  assert.equal(q(host, ".audio").textContent, "🔊");
  assert.equal(q(host, ".audio").getAttribute("aria-label"), "Playing audio");
  assert.ok(!qa(row, ".badge").some((badge) => badge.textContent === "🔊"), "no 🔊 badge on the meta line");
  assert.deepEqual(
    qa(row, ".badge").map((badge) => badge.textContent),
    ["pinned"],
    "the other badges are untouched",
  );
  assert.ok(q(document, '.row[data-tab-id="1"]').querySelector(".audio") === null, "a silent tab has no icon");
  tabs.splice(
    tabs.findIndex((t) => t.id === 60),
    1,
  );
  await chrome.tabs.onActivated.fire({});
  await settle();
});

// one playing tab for the TAB_AUDIO tests; gone again when the returned function runs
async function withPlayingTab(): Promise<() => Promise<void>> {
  const refreshed = async () => {
    await chrome.tabs.onActivated.fire({});
    await new Promise((resolve) => setTimeout(resolve, 200));
  };
  tabs.push({
    id: 61,
    windowId: 1,
    index: 21,
    active: false,
    discarded: false,
    pinned: false,
    audible: true,
    url: "https://music.test/live",
    title: "Live set",
    lastAccessed: NOW - 1000,
  });
  await refreshed();
  return async () => {
    tabs.splice(
      tabs.findIndex((t) => t.id === 61),
      1,
    );
    await refreshed();
  };
}

test("Sidepanel - TAB_AUDIO: the 🔊 mutes on click, the 🔊 chip and :audio list the tabs with sound, the menu unmutes", {
  skip: !TAB_AUDIO_ON,
}, async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const chip = q(document, '#filters button[data-filter="audio"]');
  const shownIds = () => qa(document, ".row").map((row) => row.dataset.tabId);
  const pressed = (name: string) => q(document, `#filters button[data-filter="${name}"]`).getAttribute("aria-pressed");
  assert.equal(chip.hidden, true, "silence: no chip");
  const cleanup = await withPlayingTab();
  const playing = must(tabs.find((t) => t.id === 61));
  const icon = () => q(document, '.row[data-tab-id="61"] .audio');
  assert.equal(chip.hidden, false, "a tab plays: the chip is there");
  assert.equal(q(chip, ".audio-count").textContent, "1");
  assert.equal(icon().title, "Playing audio — click to mute");

  calls.length = 0;
  icon().click();
  await settle();
  assert.ok(calls.includes('tabs.update 61 {"muted":true}'), "the click mutes through tabs.update");
  assert.ok(!calls.some((call) => call.includes('"active":true')), "and does not activate the row's tab");
  assert.equal(icon().textContent, "🔇");
  assert.equal(icon().getAttribute("aria-label"), "Muted");

  playing.audible = false; // the page went quiet: the muted tab stays reachable
  await chrome.tabs.onUpdated.fire(61, { audible: false }, playing);
  await settle();
  assert.equal(chip.hidden, false, "muted and silent still counts");
  assert.equal(icon().textContent, "🔇");

  q(document, '#filters button[data-filter="awake"]').click(); // the filter the chip will replace
  chip.click();
  assert.deepEqual(shownIds(), ["61"], "the chip narrows the list to the tabs with sound");
  assert.equal(pressed("audio"), "true");

  const menu = byId("ctx-menu");
  q(document, '.row[data-tab-id="61"]').dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const labels = qa(menu, ".ctx-item").map((el) => el.textContent);
  assert.ok(labels.includes("Unmute"), "a muted tab: Unmute");
  assert.ok(!labels.includes("Mute"), "and no Mute — it would change nothing");
  calls.length = 0;
  must(qa(menu, ".ctx-item").find((el) => el.textContent === "Unmute")).click();
  await settle();
  assert.ok(calls.includes('tabs.update 61 {"muted":false}'));
  assert.equal(chip.hidden, true, "nothing plays, nothing is muted: the chip is gone");
  assert.equal(pressed("awake"), "true", "and the list is back on the filter the chip replaced");
  assert.ok(shownIds().length > 1);
  q(document, '#filters button[data-filter="all"]').click();

  playing.audible = true;
  await chrome.tabs.onUpdated.fire(61, { audible: true }, playing);
  await settle();
  const search = byId<HTMLInputElement>("search");
  search.value = ":audio";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.deepEqual(shownIds(), ["61"], ":audio finds the tabs with sound");
  assert.ok(
    q(document, '.row[data-tab-id="61"]').querySelector(".badge") === null,
    "no 'url match' badge for the token",
  );
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await cleanup();
});

test("Sidepanel - TAB_AUDIO off: the 🔊 is a plain indicator, no chip, no Mute in the menu, :audio is plain text", {
  skip: TAB_AUDIO_ON,
}, async () => {
  const cleanup = await withPlayingTab();
  const row = q(document, '.row[data-tab-id="61"]');
  assert.equal(q(document, '#filters button[data-filter="audio"]').hidden, true);
  assert.equal(q(row, ".audio").textContent, "🔊");
  assert.equal(q(row, ".audio").dataset.action, undefined, "nothing to click");
  row.dispatchEvent(new window.Event("contextmenu", { bubbles: true }));
  const labels = qa(byId("ctx-menu"), ".ctx-item").map((el) => el.textContent);
  assert.ok(!labels.includes("Mute") && !labels.includes("Unmute"));
  byId("ctx-menu").hidden = true;
  const search = byId<HTMLInputElement>("search");
  search.value = ":audio";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal(qa(document, ".row").length, 0, "no title or address holds ':audio'");
  search.value = "";
  search.dispatchEvent(new window.Event("input", { bubbles: true }));
  await cleanup();
});

// Service-worker tests: no DOM needed, just the chrome stub with capturing
// events so we can fire onInstalled / onAlarm / onMessage like Chrome would.
import assert from "node:assert/strict";
import { test, vi } from "vitest";
import type { Message, MessageError, MessageResponses } from "../../src/app/messages.ts";
import type { KeepAliveTab, LocalStorageSchema, ProtectionRule, Removal, Settings } from "../../src/app/types.ts";
import { buildFingerprint } from "../../src/app/window-identity.ts";
import type { ChromeMockOptions } from "../helpers/chrome-mock.ts";
import { FIREFOX, makeChrome, tick, TEST_EXPERIMENTAL, TEST_FEATURES } from "../helpers/ui.ts";

// flag-dependent tests skip when the EFFECTIVE flags (experimental resolved
// under TEST_EXPERIMENTAL=1) disable their feature
const NAV_STACK_ON = TEST_FEATURES.NAVIGATION_STACK?.enabled === true;
// Resolved fresh-install mode ("off" | "traditional" | "compact") — several
// tests replay traces that depend on which push semantics the default mode
// uses, so they skip unless the flags produce the mode they were written for.
const { resolveNavMode } = await import("../../src/app/core.ts");
const DEFAULT_MODE = resolveNavMode(TEST_FEATURES, {});
const NAV_ON = DEFAULT_MODE !== "off";
const TRADITIONAL_DEFAULT = DEFAULT_MODE === "traditional";
const COMPACT_AVAILABLE = NAV_STACK_ON && TEST_FEATURES.NAVIGATION_COMPACT_STACK?.enabled === true;
const KEEP_ALIVE_ON = TEST_FEATURES.KEEP_ALIVE?.enabled === true;
const TAGS_ON = TEST_FEATURES.TAGS?.enabled === true;
const SNOOZE_ON_STARTUP_ON = TEST_FEATURES.SNOOZE_ON_STARTUP?.enabled === true;

const NOW = Date.now();
const HOUR = 3_600_000;
const tabs: NonNullable<ChromeMockOptions["tabs"]> = [
  {
    id: 1,
    windowId: 1,
    active: true,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: "https://work.example.com/doc",
    title: "Doc",
    lastAccessed: NOW,
  },
  {
    id: 2,
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: "https://old.example.com/a",
    title: "Old A",
    lastAccessed: NOW - 5 * HOUR,
  },
  {
    id: 3,
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: "https://mail.google.com/inbox",
    title: "Mail",
    lastAccessed: NOW - 9 * HOUR,
  },
  {
    id: 4,
    windowId: 2,
    active: true,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: "https://lone.example.com/",
    title: "Lone",
    lastAccessed: NOW - 9 * HOUR,
  },
];

const calls: string[] = [];
const stored: {
  settings: Settings;
  protectionRules: Omit<ProtectionRule, "createdAt">[];
  keepAlive?: KeepAliveTab[];
  keepAliveTrash?: Removal<KeepAliveTab>[];
  protectionTrash?: Removal<ProtectionRule>[];
  updateAvailable?: string;
  tags?: LocalStorageSchema["tags"];
  tagPages?: LocalStorageSchema["tagPages"];
} = {
  settings: {
    autoSnoozeEnabled: true,
    inactivityMinutes: 60,
    checkIntervalMinutes: 7,
    excludePinned: true,
    excludeAudible: true,
    minAwakePerWindow: 0,
    keepAliveEnabled: true,
    keepAliveMinutes: 25,
    askBeforePark: true,
    tagPagesKeepFragment: true,
    showDisabledInPanel: true,
    snoozeOnStartupSeconds: 30,
  },
  protectionRules: [{ id: "r1", type: "host", pattern: "mail.google.com" }],
};
const chrome = makeChrome({ tabs, calls, stored });
Object.assign(globalThis, { chrome });
await import("../../src/background/service-worker.ts");

test("Service Worker - Init: alarm uses configured interval, menus created, protection flags applied", async () => {
  await chrome.runtime.onInstalled.fire();
  assert.ok(calls.includes('alarms.create auto-snooze {"periodInMinutes":7}'));
  assert.ok(calls.includes("contextMenus.removeAll"));
  for (const id of ["root", "show-manager", "snooze-this-tab", "protect-this-site", "snooze-all-inactive"]) {
    assert.ok(calls.includes(`contextMenus.create ${id}`), `menu ${id}`);
  }
  // keep-alive item only with the flag on (settings enable it in the fixture); no marks yet → no sweep alarm
  assert.equal(calls.includes("contextMenus.create keep-alive-tab"), KEEP_ALIVE_ON, "keep-alive menu item");
  assert.equal(calls.includes("contextMenus.create keep-alive"), KEEP_ALIVE_ON, "the Keep alive ▸ parent");
  assert.equal(calls.includes("contextMenus.create keep-alive-site"), KEEP_ALIVE_ON, "its Domain child");
  assert.ok(!calls.some((c) => c.startsWith("alarms.create keep-alive")), "empty list arms nothing");
  // protected mail tab gets autoDiscardable:false; others already true → untouched
  assert.ok(calls.some((c) => c.startsWith("tabs.update 3") && c.includes('"autoDiscardable":false')));
  assert.ok(!calls.some((c) => c.startsWith("tabs.update 2") && c.includes("autoDiscardable")));
});

test("Service Worker - Concurrent onInstalled + onStartup coalesce into one init pass", async () => {
  calls.length = 0;
  // browser launch with a pending update fires both back-to-back
  await Promise.all([chrome.runtime.onInstalled.fire(), chrome.runtime.onStartup.fire()]);
  await tick();
  await tick();
  assert.equal(calls.filter((c) => c === "contextMenus.removeAll").length, 1, "one menu wipe");
  assert.equal(calls.filter((c) => c === "contextMenus.create root").length, 1, "root created once");
  // init's own alarm: the startup listeners beside init may arm theirs (snooze-on-startup)
  assert.equal(calls.filter((c) => c.startsWith("alarms.create auto-snooze")).length, 1, "alarm ensured once");
});

// Firefox has no sidePanel to break: the Chrome-only step is the subject here
test("Service Worker - Init finishes the remaining steps when one rejects (old Chrome without setPanelBehavior)", {
  skip: FIREFOX,
}, async () => {
  const setPanelBehavior = chrome.sidePanel.setPanelBehavior;
  chrome.sidePanel.setPanelBehavior = async () => {
    throw new Error("setPanelBehavior is not a function");
  };
  stored.updateAvailable = "9.9.9"; // the banner for the version that is now running
  calls.length = 0;
  try {
    await chrome.runtime.onInstalled.fire();
    await tick();
    await tick();
  } finally {
    chrome.sidePanel.setPanelBehavior = setPanelBehavior;
  }
  assert.ok(calls.includes("contextMenus.create root"), "steps before the failing one ran");
  assert.equal(stored.updateAvailable, undefined, "the update note is still cleared");
  assert.ok(calls.includes("storage.remove updateAvailable,dismissedUpdate"), "step after the failing one ran");
});

test("Service Worker - Alarm pass discards inactive unprotected tabs only", async () => {
  calls.length = 0;
  // the onAlarm listener kicks off autoSnoozePass without awaiting it
  await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
  await tick();
  await tick();
  const discards = calls.filter((c) => c.startsWith("tabs.discard"));
  // tab 2 old+eligible; tab 3 protected; tab 1 fresh+active; tab 4 active
  assert.deepEqual(discards, ["tabs.discard 2"]);
  assert.equal(tabs.find((t) => t.id === 2)?.discarded, true);
});

test("Service Worker - Manual wake (tabs-woken) protects a tab from the next pass", async () => {
  // tab 2 was discarded by the previous pass — wake it and mark the wake
  const tab = tabs.find((t) => t.id === 2);
  assert.ok(tab);
  tab.discarded = false; // reloaded by the panel
  await send({ type: "tabs-woken", tabIds: [2] });
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
  await tick();
  await tick();
  assert.equal(
    calls.filter((c) => c.startsWith("tabs.discard")).length,
    0,
    "stale lastAccessed no longer re-snoozes the woken tab",
  );
  await chrome.storage.session.set({ wakeTimes: {} }); // reset for later tests
  tab.discarded = true; // restore the state the earlier pass left
});

test("Service Worker - Two manual wakes landing together both survive (wakeTimes writes are serialized)", async () => {
  await chrome.storage.session.set({ wakeTimes: {} });
  await Promise.all([send({ type: "tabs-woken", tabIds: [2] }), send({ type: "tabs-woken", tabIds: [3] })]);
  const { wakeTimes } = await chrome.storage.session.get();
  assert.deepEqual(Object.keys(wakeTimes ?? {}).sort(), ["2", "3"], "neither wake overwrote the other");
  await chrome.storage.session.set({ wakeTimes: {} }); // reset for later tests
});

test("Service Worker - Alarm with different name does nothing", async () => {
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "unrelated" });
  await tick();
  await tick();
  assert.equal(calls.filter((c) => c.startsWith("tabs.discard")).length, 0);
});

test("Service Worker - Auto-snooze off: the alarm pass does nothing, the explicit snooze-all-inactive still runs", async () => {
  const tab = tabs.find((t) => t.id === 2);
  assert.ok(tab);
  tab.discarded = false; // eligible again (old, unprotected, not active)
  stored.settings.autoSnoozeEnabled = false;
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
  await tick();
  await tick();
  assert.equal(calls.filter((c) => c.startsWith("tabs.discard")).length, 0, "timer respects the toggle");

  // the Settings button and the context menu are explicit user actions: they run regardless,
  // and the inactivity threshold does not apply (every rule but the clock still does)
  const fresh = {
    id: 6,
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: "https://fresh.example.com/",
    title: "Fresh",
    lastAccessed: NOW,
  };
  const pinnedFresh = { ...fresh, id: 7, pinned: true, url: "https://pinned.example.com/" };
  tabs.push(fresh, pinnedFresh);
  try {
    const response = await send({ type: "snooze-all-inactive" });
    assert.deepEqual(response, { snoozed: 2 });
    assert.deepEqual(calls.filter((c) => c.startsWith("tabs.discard")).sort(), ["tabs.discard 2", "tabs.discard 6"]);

    // the timer keeps the clock: the fresh tab survives an alarm pass
    stored.settings.autoSnoozeEnabled = true;
    fresh.discarded = false;
    tab.discarded = true;
    calls.length = 0;
    await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
    await tick();
    await tick();
    assert.equal(calls.filter((c) => c.startsWith("tabs.discard")).length, 0, "fresh tab not yet inactive");
  } finally {
    tabs.splice(tabs.indexOf(fresh), 2);
    stored.settings.autoSnoozeEnabled = true;
    tab.discarded = true; // restore the state the earlier pass left
  }
});

// what the worker answers: the handler's response, or { error } when it threw / the type is unknown
type Sent = Message | { type: "nonsense" };
type Reply<T extends Sent> = (T extends Message ? MessageResponses[T["type"]] : never) | MessageError;
const send = <T extends Sent>(msg: T) =>
  new Promise<Reply<T>>((resolve) => chrome.runtime.onMessage.fire(msg, {}, resolve));

test("Service Worker - Snooze-tab on active lone tab creates a focus-taker first", async () => {
  calls.length = 0;
  const response = await send({ type: "snooze-tab", tabId: 4 });
  assert.ok(
    calls.some((c) => c.startsWith("tabs.create") && c.includes('"windowId":2')),
    "new tab takes focus",
  );
  assert.ok(calls.includes("tabs.discard 4"));
  assert.deepEqual(response, { ok: true });
  assert.equal(tabs.find((t) => t.id === 4)?.discarded, true);
});

test("Service Worker - Snooze-tab leaves a restored-but-unloaded tab alone (nothing to free)", async () => {
  const tab = tabs.find((t) => t.id === 2);
  assert.ok(tab);
  const before = { discarded: tab.discarded, status: tab.status };
  Object.assign(tab, { discarded: false, status: "unloaded" }); // Chrome: session restore deferred the load
  calls.length = 0;
  await send({ type: "snooze-tab", tabId: 2 });
  assert.equal(calls.filter((c) => c.startsWith("tabs.discard")).length, 0, "no discard of an unloaded tab");
  Object.assign(tab, before);
});

test("Service Worker - Snooze-tab reports refusal as error response", async () => {
  const original = chrome.tabs.discard;
  chrome.tabs.discard = async (id) => ({ id, discarded: false }); // Chrome refused
  const response = await send({ type: "snooze-tab", tabId: 1 });
  chrome.tabs.discard = original;
  assert.ok("error" in response);
  assert.match(response.error, /refused to discard/);
});

// A lone active tab needs a helper New Tab to take focus; a refused discard used to
// leave that helper behind, next to the tab that is still awake
test("Service Worker - Snooze-tab: a refused snooze of a lone tab removes the helper New Tab", async () => {
  tabs.push({ id: 60, windowId: 6, active: true, discarded: false, audible: true, url: "https://radio.example.com/" });
  const original = chrome.tabs.discard;
  chrome.tabs.discard = async (id) => ({ id, discarded: false }); // playing audio: Chrome refuses
  calls.length = 0;
  let response: Reply<{ type: "snooze-tab"; tabId: number }>;
  try {
    response = await send({ type: "snooze-tab", tabId: 60 });
  } finally {
    chrome.tabs.discard = original;
  }
  assert.ok("error" in response);
  const helper = tabs.find((t) => t.windowId === 6 && t.id !== 60);
  assert.ok(helper, "a New Tab took focus first");
  assert.ok(calls.includes(`tabs.remove ${helper.id}`), "the helper is removed again");
  tabs.splice(0, tabs.length, ...tabs.filter((t) => t.windowId !== 6));
});

test("Service Worker - Toggle-site-protection adds then removes a rule and reapplies flags", async () => {
  calls.length = 0;
  let response = await send({ type: "toggle-site-protection", tabId: 1 });
  assert.deepEqual(response, { protected: true });
  assert.ok(stored.protectionRules.some((r) => r.pattern === "work.example.com"));
  assert.ok(calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"autoDiscardable":false')));

  stored.protectionTrash = [];
  response = await send({ type: "toggle-site-protection", tabId: 1 });
  assert.deepEqual(response, { protected: false });
  assert.ok(!stored.protectionRules.some((r) => r.pattern === "work.example.com"));
  assert.deepEqual(
    stored.protectionTrash.map((action) => action.items.map((rule) => rule.pattern)),
    [["work.example.com"]],
    "menu unprotect kept for Settings → Restore",
  );
});

test("Service Worker - Protect-hosts skips hosts already covered by a rule", async () => {
  await send({ type: "protect-hosts", hosts: ["mail.google.com", "new.example.net", ""] });
  const patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(patterns.includes("new.example.net"));
  assert.equal(patterns.filter((p) => p === "mail.google.com").length, 1, "no duplicate rule");
});

test("Service Worker - Protect-urls adds exact rules, unprotect-urls removes them and covering host rules", async () => {
  await send({ type: "protect-urls", urls: ["https://mail.google.com/inbox", "https://app.example.net/board", ""] });
  let patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(patterns.includes("https://app.example.net/board"), "url rule added");
  assert.ok(patterns.includes("https://mail.google.com/inbox"), "url rule added even though the host is protected");
  stored.protectionTrash = [];
  await send({ type: "unprotect-urls", urls: ["https://app.example.net/board", "https://mail.google.com/x"] });
  patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(!patterns.includes("https://app.example.net/board"), "url rule removed");
  assert.ok(!patterns.includes("mail.google.com"), "host rule covering the url removed");
  assert.deepEqual(
    stored.protectionTrash
      .at(-1)
      ?.items.map((rule) => rule.pattern)
      .sort(),
    ["https://app.example.net/board", "mail.google.com"],
    "both dropped rules in one restorable action",
  );
  // a kind drops that kind only: the panel's Unprotect URL leaves the host rule, Unprotect domain the address rule
  stored.protectionRules.push({ id: "r1", type: "host", pattern: "mail.google.com" });
  await send({ type: "protect-urls", urls: ["https://mail.google.com/inbox"] });
  await send({ type: "unprotect-urls", urls: ["https://mail.google.com/inbox"], kind: "url" });
  patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(!patterns.includes("https://mail.google.com/inbox"), "kind url: the address rule goes");
  assert.ok(patterns.includes("mail.google.com"), "kind url: the host rule stays");
  await send({ type: "protect-urls", urls: ["https://mail.google.com/inbox"] });
  await send({ type: "unprotect-urls", urls: ["https://mail.google.com/inbox"], kind: "host" });
  patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(patterns.includes("https://mail.google.com/inbox"), "kind host: the address rule stays");
  assert.ok(!patterns.includes("mail.google.com"), "kind host: the host rule goes");
  stored.protectionRules = stored.protectionRules.filter((r) => r.pattern !== "https://mail.google.com/inbox");
  stored.protectionRules.push({ id: "r1", type: "host", pattern: "mail.google.com" }); // restore fixture
});

test("Service Worker - A host rule and a url rule added at the same moment both land (rule writes are serialized)", async () => {
  await Promise.all([
    send({ type: "protect-hosts", hosts: ["race-host.example.net"] }),
    send({ type: "protect-urls", urls: ["https://race-url.example.net/board"] }),
  ]);
  const patterns = stored.protectionRules.map((r) => r.pattern);
  assert.ok(patterns.includes("race-host.example.net"), "host rule kept");
  assert.ok(patterns.includes("https://race-url.example.net/board"), "url rule kept");
  stored.protectionRules = stored.protectionRules.filter((r) => !r.pattern.includes("race-"));
});

test("Service Worker - Unknown message type returns an error", async () => {
  const response = await send({ type: "nonsense" });
  assert.match(response.error, /unknown message/);
});

test("Service Worker - Show-manager menu click opens the side panel", async () => {
  calls.length = 0;
  await chrome.contextMenus.onClicked.fire({ menuItemId: "show-manager" }, { id: 1, windowId: 1 });
  await tick();
  // Chrome's side panel for the window; Firefox's sidebar in the active window
  assert.ok(calls.some((c) => c.startsWith(FIREFOX ? "sidebarAction.open" : "sidePanel.open")));
});

test("Service Worker - Protect menu title follows active tab's protection state", async () => {
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 3 }); // mail.google.com — protected
  await tick();
  assert.ok(calls.includes('contextMenus.update protect-this-site {"title":"Remove site protection"}'));

  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 2 }); // old.example.com — not protected
  await tick();
  assert.ok(calls.includes('contextMenus.update protect-this-site {"title":"Protect site"}'));
});

test("Service Worker - Protect menu click toggles protection for the tab's site", async () => {
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "protect-this-site" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  assert.ok(
    stored.protectionRules.some((r) => r.pattern === "old.example.com"),
    "protects",
  );

  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "protect-this-site" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  assert.ok(!stored.protectionRules.some((r) => r.pattern === "old.example.com"), "unprotects");
});

test("Service Worker - Pending update stored for the panel, cleared once new version runs", async () => {
  await chrome.runtime.onUpdateAvailable.fire({ version: "9.9.9" });
  await tick();
  assert.equal(stored.updateAvailable, "9.9.9");

  await chrome.runtime.onInstalled.fire(); // new version booted
  assert.equal(stored.updateAvailable, undefined);
});

test("Service Worker - Navigation to a protected url flips autoDiscardable off", async () => {
  calls.length = 0;
  await chrome.tabs.onUpdated.fire(1, { url: "https://mail.google.com/new" });
  assert.ok(calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"autoDiscardable":false')));
});

test("Service Worker - Tab history: back jumps without pushing, manual pick truncates forward", {
  skip: !TRADITIONAL_DEFAULT, // trace assumes traditional as the default mode
}, async () => {
  // stack so far from earlier tests: [3, 2] (protect-title test activations)
  await chrome.tabs.onActivated.fire({ tabId: 1 });
  await chrome.tabs.onActivated.fire({ tabId: 4 });
  await tick();

  calls.length = 0;
  await send({ type: "history-back" });
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"active":true')),
    "back activates previous tab",
  );

  await chrome.tabs.onActivated.fire({ tabId: 1 }); // Chrome reporting our own jump
  await chrome.tabs.onActivated.fire({ tabId: 2 }); // user picks a tab that's in the trail
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(
    tabHistory,
    { stack: [3, 2, 1, 2], cursor: 3 },
    "traditional (default): forward truncated, duplicate appended",
  );
});

test("Service Worker - Keyboard commands history-back / history-forward step along the trail", {
  skip: !TRADITIONAL_DEFAULT, // continues the trail of the previous test: [3, 2, 1, 2], cursor 3
}, async () => {
  calls.length = 0;
  await chrome.commands.onCommand.fire("history-back");
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"active":true')),
    "back from a page shortcut activates the previous tab",
  );
  await chrome.tabs.onActivated.fire({ tabId: 1 }); // Chrome reporting our own jump

  calls.length = 0;
  await chrome.commands.onCommand.fire("history-forward");
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 2") && c.includes('"active":true')),
    "forward returns to the tab the back step left",
  );
  await chrome.tabs.onActivated.fire({ tabId: 2 });
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(tabHistory, { stack: [3, 2, 1, 2], cursor: 3 }, "jumps move the cursor, never push");
});

test("Service Worker - Window focus switch records the newly-current tab in history", {
  skip: !NAV_ON, // navigation resolves to off in features.json
}, async () => {
  await chrome.windows.onFocusChanged.fire(chrome.windows.WINDOW_ID_NONE); // devtools etc — ignored
  await chrome.windows.onFocusChanged.fire(2); // window 2's active tab: 1000 (created by snooze test)
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.equal(tabHistory.stack.at(-1), 1000, "focused window's active tab pushed");
  assert.equal(tabHistory.cursor, tabHistory.stack.length - 1);
});

test("Service Worker - NAVIGATION_STACK off: tab switches write no history at all", {
  skip: NAV_ON, // navigation enabled in features.json
}, async () => {
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 1 });
  await chrome.windows.onFocusChanged.fire(2);
  await tick();
  assert.ok(
    !calls.some((c) => c.startsWith("storage.set") && c.includes("tabHistory")),
    "no tabHistory writes while the feature is off",
  );
});

test("Service Worker - History submenu rebuilt on init: newest first, radio marks current", {
  skip: !TRADITIONAL_DEFAULT, // trace assumes traditional as the default mode
}, async () => {
  // history at this point (traditional): [3, 2, 1, 2, 1000] — duplicates
  // stay, focus test appended 1000 at the cursor's end
  calls.length = 0;
  await chrome.runtime.onInstalled.fire();
  await tick();
  assert.ok(calls.includes("contextMenus.remove history"));
  assert.ok(calls.includes("contextMenus.create history"));
  for (const index of [0, 1, 2, 3, 4]) {
    assert.ok(calls.includes(`contextMenus.create hist-${index}`), `hist-${index}`);
  }
  assert.ok(!calls.includes("contextMenus.create hist-5"), "exactly 5 entries");
});

test("Service Worker - Overlapping history-menu rebuilds are serialized (no duplicate-id creates)", {
  skip: !NAV_ON, // navigation disabled in features.json
}, async () => {
  calls.length = 0;
  // two storage echoes back-to-back — rapid tab switching does exactly this
  await Promise.all([
    chrome.storage.onChanged.fire({ tabHistory: {} }, "local"),
    chrome.storage.onChanged.fire({ tabHistory: {} }, "local"),
    chrome.storage.onChanged.fire({ ui: {} }, "local"),
  ]);
  await tick();
  await tick();
  const menuOps = calls.filter((c) => /^contextMenus\.(create|remove) history$/.test(c));
  assert.ok(menuOps.includes("contextMenus.create history"), "menu rebuilt");
  for (let i = 1; i < menuOps.length; i++) {
    assert.ok(
      !(menuOps[i] === "contextMenus.create history" && menuOps[i - 1] === "contextMenus.create history"),
      `create without a remove in between at op ${i}: ${menuOps.join(" → ")}`,
    );
  }
  assert.ok(menuOps.length <= 4, `coalesced into at most two passes, got: ${menuOps.join(" → ")}`);
});

test("Service Worker - NAVIGATION_STACK off: history menu removed and never created", {
  skip: NAV_ON, // navigation enabled in features.json
}, async () => {
  calls.length = 0;
  await chrome.runtime.onInstalled.fire();
  await tick();
  assert.ok(calls.includes("contextMenus.remove history"));
  assert.ok(!calls.some((c) => c.startsWith("contextMenus.create history")), "no History menu");
  assert.ok(!calls.some((c) => c.startsWith("contextMenus.create hist-")), "no entries");
});

test("Service Worker - History submenu click jumps to that entry", {
  skip: !TRADITIONAL_DEFAULT, // trace assumes traditional as the default mode
}, async () => {
  calls.length = 0;
  await chrome.contextMenus.onClicked.fire({ menuItemId: "hist-0" }, { id: 1, windowId: 1 });
  await tick();
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 3") && c.includes('"active":true')),
    "stack[0]=3 activated",
  );
});

test("Service Worker - Closing the active tab: concurrent activation + removal stay consistent", {
  skip: !NAV_ON, // navigation resolves to off in features.json
}, async () => {
  // tab 4 (current) closes; Chrome auto-activates neighbor 1000 — both events
  // land at once and must serialize instead of last-writer-wins
  await chrome.storage.local.set({ tabHistory: { stack: [3, 2, 1000, 4], cursor: 3 } });
  await Promise.all([chrome.tabs.onActivated.fire({ tabId: 1000 }), chrome.tabs.onRemoved.fire(4)]);
  await tick();
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.ok(!tabHistory.stack.includes(4), "closed id not resurrected by the activation write");
  assert.equal(tabHistory.stack[tabHistory.cursor], 1000, "cursor on the auto-activated tab");
});

test("Service Worker - Switching to compact dedupes the stack; compact re-pick moves the cursor", {
  skip: !COMPACT_AVAILABLE, // compact mode disabled in features.json
}, async () => {
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2, 1, 3], cursor: 3 } });
  await chrome.storage.local.set({ ui: { historyNav: "compact" } });
  await chrome.storage.onChanged.fire({ ui: { newValue: { historyNav: "compact" } } }, "local");
  await tick();
  let { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(tabHistory, { stack: [2, 1, 3], cursor: 2 }, "deduped, newest occurrence kept");

  await chrome.tabs.onActivated.fire({ tabId: 2 }); // in trail → cursor moves, nothing appended
  await tick();
  ({ tabHistory } = await chrome.storage.local.get());
  assert.deepEqual(tabHistory, { stack: [2, 1, 3], cursor: 0 }, "compact: cursor-move, no dupe");

  // back to default (traditional) for the remaining tests
  // back to the fixture's ui — including the experimental opt-in makeChrome injected
  await chrome.storage.local.set({ ui: TEST_EXPERIMENTAL ? { showExperimental: true } : {} });
  await chrome.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await tick();
});

// Discarding (snooze) swaps a tab's id via onReplaced with NO onRemoved — the
// trail must follow the new id or the entry reads "(closed tab)" while open.
// Firefox never replaces a tab id (no tabs.onReplaced): nothing to follow there
test("Service Worker - Tab id replacement (snooze/prerender) is followed in the history stack", {
  skip: FIREFOX,
}, async () => {
  await chrome.storage.local.set({ tabHistory: { stack: [3, 2, 1], cursor: 2 } });
  await chrome.tabs.onReplaced.fire(2222, 2);
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(tabHistory, { stack: [3, 2222, 1], cursor: 2 }, "id swapped in place");

  calls.length = 0;
  await chrome.tabs.onReplaced.fire(4444, 999); // old id not in the stack
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("storage.set")), "no write when id absent");
});

// not flag-dependent: pruning must work even with NAVIGATION_STACK off, so a
// stack recorded while the feature was on can't keep dead tab ids.
// Runs last — it overwrites tabHistory the flag-on submenu tests rely on.
test("Service Worker - Closing a tab sweeps every closed id from the history stack", async () => {
  // 777 = residue from a lost-update race (activation write landed after a prune)
  await chrome.storage.local.set({ tabHistory: { stack: [1, 777, 2, 3], cursor: 3 } });
  await chrome.tabs.onRemoved.fire(2);
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(tabHistory, { stack: [1, 3], cursor: 1 }, "closed id AND stale ids swept");

  calls.length = 0;
  await chrome.tabs.onRemoved.fire(888); // nothing in the stack is closed
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("storage.set")), "no write when nothing to prune");
});

test("Service Worker - history-remove message drops one entry by index", async () => {
  await chrome.storage.local.set({ tabHistory: { stack: [3, 2, 3], cursor: 2 } });
  await send({ type: "history-remove", index: 0 });
  await tick();
  const { tabHistory } = await chrome.storage.local.get();
  assert.deepEqual(tabHistory, { stack: [2, 3], cursor: 1 }, "indexed entry gone, duplicate kept");
});

test("Service Worker - Window identity: profiles follow tab changes under stable logical ids", async () => {
  await new Promise((resolve) => setTimeout(resolve, 600)); // initial debounce flush
  let { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  assert.ok(windowProfiles && Object.keys(windowProfiles).length >= 2, "one profile per window");
  const before = structuredClone(windowProfiles);
  const logical1 = Object.entries(before).find(([, p]) => p.chromeWindowId === 1)?.[0];
  assert.ok(logical1?.startsWith("w-"), "logical id minted");
  assert.ok(logical1);

  // rearrangement refreshes the profile (fingerprint set itself is order-blind)
  await chrome.tabs.onMoved.fire(1, { windowId: 1, fromIndex: 0, toIndex: 2 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.deepEqual(Object.keys(windowProfiles).sort(), Object.keys(before).sort(), "ids stable across refreshes");
  // NaN keeps a missing profile / timestamp failing, as the untyped `undefined >= undefined` did
  assert.ok(
    (windowProfiles[logical1]?.updatedAt ?? Number.NaN) >= (before[logical1]?.updatedAt ?? Number.NaN),
    "refreshed on move",
  );

  // closing a tab shrinks the same logical window's fingerprint
  const removedIndex = tabs.findIndex((t) => t.windowId === 1);
  const removed = tabs.splice(removedIndex, 1)[0];
  assert.ok(removed);
  await chrome.tabs.onRemoved.fire(removed.id, { windowId: 1, isWindowClosing: false });
  await new Promise((resolve) => setTimeout(resolve, 600));
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(
    windowProfiles[logical1]?.tabCount,
    (before[logical1]?.tabCount ?? Number.NaN) - 1, // `undefined - 1` was NaN too
    "close captured",
  );
  assert.equal(windowProfiles[logical1]?.chromeWindowId, 1, "still bound to the live chrome id");

  tabs.splice(removedIndex, 0, removed); // restore fixture
  await chrome.tabs.onCreated.fire(removed);
  await new Promise((resolve) => setTimeout(resolve, 600));
});

test("Service Worker - Window identity: after a restart a window restored late still gets its name back", async () => {
  // the stored profile of a named window whose tabs session restore brings only after the first pass
  const late = [
    { id: 701, windowId: 70, index: 0, active: true, pinned: true, url: "https://jira.dev/board" },
    { id: 702, windowId: 70, index: 1, active: false, pinned: false, url: "https://github.com/pr/1" },
  ];
  const { windowProfiles: before = {} } = await chrome.storage.local.get("windowProfiles");
  await chrome.storage.local.set({
    windowProfiles: { ...before, "w-late": { ...buildFingerprint(late, null, 1), chromeWindowId: 999, name: "Work" } },
  });
  await chrome.storage.session.set({ windowSessionMap: {} }); // browser restart: the session map is gone
  await chrome.tabs.onCreated.fire(tabs[0]); // the first restored window's pass
  await new Promise((resolve) => setTimeout(resolve, 600));
  tabs.push(...late);
  await chrome.tabs.onCreated.fire(late[0]); // the named window arrives into a half-filled map
  await new Promise((resolve) => setTimeout(resolve, 600));
  const { windowSessionMap = {} } = await chrome.storage.session.get("windowSessionMap");
  assert.equal(windowSessionMap[70], "w-late", "recovered by fingerprint, not minted");
  const { windowProfiles = {} } = await chrome.storage.local.get("windowProfiles");
  assert.equal(windowProfiles["w-late"]?.name, "Work");
  assert.equal(windowProfiles["w-late"]?.chromeWindowId, 70);
  tabs.splice(tabs.length - late.length, late.length); // fixture back
  await chrome.tabs.onRemoved.fire(701, { windowId: 70, isWindowClosing: true });
  await new Promise((resolve) => setTimeout(resolve, 600));
});

test("Service Worker - Panel tracking: connect marks panelOpen, disconnect clears, restore list built", async () => {
  const disconnectFns: (() => void)[] = [];
  const port = { name: "sidepanel:1", onDisconnect: { addListener: (fn: () => void) => disconnectFns.push(fn) } };
  await chrome.runtime.onConnect.fire(port);
  await tick();
  await tick();
  let { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const logical1 = Object.entries(windowProfiles).find(([, p]) => p.chromeWindowId === 1)?.[0];
  assert.ok(logical1);
  assert.equal(windowProfiles[logical1]?.panelOpen, true, "connect marks the window's panel open");

  // live port: the same window is never offered back for restore
  let response = await send({ type: "panels-to-restore", excludeWindowId: 2 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [], "connected window not offered");

  // deliberate close clears the flag
  for (const fn of disconnectFns) {
    fn();
  }
  await tick();
  await tick();
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.panelOpen, false, "disconnect clears panelOpen");

  // extension teardown persists the flag but leaves no live port → offered
  windowProfiles[logical1] = { ...windowProfiles[logical1], panelOpen: true };
  await chrome.storage.local.set({ windowProfiles });
  response = await send({ type: "panels-to-restore", excludeWindowId: 2 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [1], "stale panelOpen without a port is restorable");
  response = await send({ type: "panels-to-restore", excludeWindowId: 1 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [], "the asking panel's own window is excluded");

  // dismissing the banner forgets ALL offered windows in one write — per-window
  // concurrent writes used to clobber each other and leave some flags set
  const logical2 = Object.entries(windowProfiles).find(([, p]) => p.chromeWindowId === 2)?.[0];
  assert.ok(logical2);
  windowProfiles[logical2] = { ...windowProfiles[logical2], panelOpen: true };
  await chrome.storage.local.set({ windowProfiles });
  await send({ type: "panels-restore-dismiss", windowIds: [1, 2] });
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.panelOpen, false, "dismiss clears panelOpen (1)");
  assert.equal(windowProfiles[logical2]?.panelOpen, false, "dismiss clears panelOpen (2)");
  response = await send({ type: "panels-to-restore", excludeWindowId: 3 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [], "dismissed windows no longer offered");
});

// A window closed while its profile still said panelOpen (no worker alive to see the port
// drop, or a flag carried over a restart and never cleared) and reopened with Ctrl+Shift+T
// gets its profile back by fingerprint — the name is wanted, a phantom restore offer is not
test("Service Worker - Panel tracking: a window closed and reopened in this session is not offered for restore", async () => {
  let { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const logical2 = Object.entries(windowProfiles).find(([, p]) => p.chromeWindowId === 2)?.[0];
  assert.ok(logical2);
  windowProfiles[logical2] = { ...windowProfiles[logical2], panelOpen: true, name: "Second" };
  await chrome.storage.local.set({ windowProfiles });

  const closed = tabs.filter((tab) => tab.windowId === 2);
  tabs.splice(0, tabs.length, ...tabs.filter((tab) => tab.windowId !== 2));
  await chrome.tabs.onRemoved.fire(closed[0]?.id ?? 0, { windowId: 2, isWindowClosing: true });
  await new Promise((resolve) => setTimeout(resolve, 600));
  const reopened = closed.map((tab) => ({ ...tab, id: (tab.id ?? 0) + 5000, windowId: 77 }));
  tabs.push(...reopened);
  await chrome.tabs.onCreated.fire(reopened[0]);
  await new Promise((resolve) => setTimeout(resolve, 600));

  const { windowSessionMap = {} } = await chrome.storage.session.get("windowSessionMap");
  assert.equal(windowSessionMap[77], logical2, "the reopened window found its profile");
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical2]?.name, "Second", "and its name");
  const response = await send({ type: "panels-to-restore", excludeWindowId: 1 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [], "a reopened window had no panel to restore");

  // fixture back: window 2 again
  tabs.splice(0, tabs.length, ...tabs.filter((tab) => tab.windowId !== 77), ...closed);
  await chrome.tabs.onRemoved.fire(reopened[0]?.id ?? 0, { windowId: 77, isWindowClosing: true });
  await new Promise((resolve) => setTimeout(resolve, 600));
});

test("Service Worker - Profile patches are serialized: concurrent writes never clobber", async () => {
  let { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const logicalOf = (chromeId: number) =>
    Object.entries(windowProfiles).find(([, p]) => p.chromeWindowId === chromeId)?.[0];
  const logical1 = logicalOf(1);
  const logical2 = logicalOf(2);
  assert.ok(logical1 && logical2);
  windowProfiles[logical1] = { ...windowProfiles[logical1], panelOpen: true };
  windowProfiles[logical2] = { ...windowProfiles[logical2], panelOpen: true };
  await chrome.storage.local.set({ windowProfiles });

  // restore click forgets [1,2] while window 2's freshly opened panel connects
  const port = { name: "sidepanel:2", onDisconnect: { addListener: () => {} } };
  await Promise.all([send({ type: "panels-restore-dismiss", windowIds: [1, 2] }), chrome.runtime.onConnect.fire(port)]);
  await tick();
  await tick();
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.panelOpen, false, "forgotten window stays forgotten");
  assert.equal(windowProfiles[logical2]?.panelOpen, true, "connected window ends up open");
  const response = await send({ type: "panels-to-restore", excludeWindowId: 3 });
  assert.ok("windows" in response);
  assert.deepEqual(response.windows, [], "nothing left to offer");
});

test("Service Worker - Window rename/color write to the logical profile; empty clears", async () => {
  let { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const logical1 = Object.entries(windowProfiles).find(([, p]) => p.chromeWindowId === 1)?.[0];
  assert.ok(logical1);

  await send({ type: "window-rename", windowId: 1, name: "  Research  " });
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.name, "Research", "trimmed name stored");

  await send({ type: "window-set-color", windowId: 1, color: "#123456" });
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.color, "#123456", "color stored");

  await send({ type: "window-pin", windowId: 1, pinned: true });
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.equal(windowProfiles[logical1]?.pinnedWindow, true, "pin stored");

  await send({ type: "window-rename", windowId: 1, name: "" });
  await send({ type: "window-set-color", windowId: 1, color: null });
  await send({ type: "window-pin", windowId: 1, pinned: false });
  ({ windowProfiles } = await chrome.storage.local.get("windowProfiles"));
  assert.ok(windowProfiles[logical1]); // a vanished profile must not read as "cleared"
  assert.equal(windowProfiles[logical1].name, undefined, "empty rename clears");
  assert.equal(windowProfiles[logical1].color, undefined, "null color clears");
  assert.equal(windowProfiles[logical1].pinnedWindow, undefined, "unpin clears");
});

test("Service Worker - Window rename lands when the profile was wiped (Reset everything) but the session map lived on", async () => {
  const { windowSessionMap = {} } = await chrome.storage.session.get("windowSessionMap");
  const logical1 = windowSessionMap[1];
  assert.ok(logical1, "window 1 is mapped");
  // Danger zone → Delete all: storage.local.clear() takes windowProfiles, storage.session keeps the map
  await chrome.storage.local.set({ windowProfiles: {} });
  await send({ type: "window-rename", windowId: 1, name: "After reset" });
  const { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const profile = windowProfiles[logical1];
  assert.ok(profile, "profile recreated under the mapped id");
  assert.equal(profile.name, "After reset", "the rename is not dropped");
  assert.equal(profile.chromeWindowId, 1, "fingerprint refreshed alongside");
  await send({ type: "window-rename", windowId: 1, name: "" }); // leave the fixture as it was
});

test("Service Worker - TTL sweep keeps customized profiles, drops stale plain ones", async () => {
  const { windowProfiles } = await chrome.storage.local.get("windowProfiles");
  const stale = Date.now() - 15 * 24 * 3_600_000; // past the 14d TTL
  windowProfiles["w-stale-named"] = { chromeWindowId: 999, name: "Keep me", updatedAt: stale };
  windowProfiles["w-stale-colored"] = { chromeWindowId: 998, color: "#123456", updatedAt: stale };
  windowProfiles["w-stale-pinned"] = { chromeWindowId: 996, pinnedWindow: true, updatedAt: stale };
  windowProfiles["w-stale-plain"] = { chromeWindowId: 997, updatedAt: stale };
  await chrome.storage.local.set({ windowProfiles });

  await chrome.tabs.onMoved.fire(1, { windowId: 1, fromIndex: 0, toIndex: 1 });
  await new Promise((resolve) => setTimeout(resolve, 600)); // profile-refresh debounce

  const { windowProfiles: after } = await chrome.storage.local.get("windowProfiles");
  assert.ok(after["w-stale-named"], "named profile survives the sweep");
  assert.ok(after["w-stale-colored"], "colored profile survives the sweep");
  assert.ok(after["w-stale-pinned"], "pinned profile survives the sweep");
  assert.equal(after["w-stale-plain"], undefined, "plain stale profile swept");

  delete after["w-stale-named"];
  delete after["w-stale-colored"];
  delete after["w-stale-pinned"];
  await chrome.storage.local.set({ windowProfiles: after }); // restore fixture
});

// ---------- keep-it-alive (T-0102) ----------

const MINUTE = 60_000;

test("Service Worker - Keep alive: sweep reloads due, unpaused pages only and re-arms them around their own interval", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const before = Date.now();
  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "stale name", minutes: 25, nextReload: before - 1 },
    { url: "https://work.example.com/doc", title: "Doc", minutes: 5, nextReload: before + HOUR },
    { url: "https://work.example.com/doc#paused", title: "Paused", minutes: 1, paused: true, nextReload: 0 },
  ];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2"],
  );
  const due = stored.keepAlive.find((entry) => entry.url === "https://old.example.com/a");
  assert.ok(due, "entry kept");
  assert.equal(due.title, "Old A", "title refreshed from the reloaded tab");
  assert.ok(due.nextReload >= before + 25 * MINUTE - 55_000, "re-armed no earlier than 25 min - 55 s");
  assert.ok(due.nextReload <= Date.now() + 25 * MINUTE + 55_000, "re-armed no later than 25 min + 55 s");
  assert.equal(stored.keepAlive[1]?.nextReload, before + HOUR, "not-due entry untouched");
  assert.equal(stored.keepAlive[2]?.nextReload, 0, "paused entry neither reloaded nor re-armed");
});

test("Service Worker - Keep alive: marks overdue by more than their interval (sleep) are staggered 30–60 s apart instead of reloaded — no burst on the first sweep after waking", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const before = Date.now();
  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: before - 2 * HOUR },
    { url: "https://mail.google.com/inbox", title: "Mail", minutes: 5, nextReload: before - 2 * HOUR },
    // due the ordinary way: 10 s past, well inside its interval → reloads
    { url: "https://work.example.com/doc", title: "Doc", minutes: 5, nextReload: before - 10_000 },
  ];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 1"],
    "only the mark due within its interval reloads",
  );
  const [first, second, doc] = stored.keepAlive;
  assert.ok(first && second && doc);
  assert.ok(
    first.nextReload >= before + 30_000 && first.nextReload <= Date.now() + 60_000,
    "first missed mark: 30–60 s from now",
  );
  assert.ok(
    second.nextReload - first.nextReload >= 30_000 && second.nextReload - first.nextReload <= 60_000,
    "second 30–60 s after the first",
  );
  assert.ok(doc.nextReload >= before + 5 * MINUTE - 55_000, "the reloaded mark re-armed around its own interval");
});

test("Service Worker - Keep alive: a browser start staggers the marks that came due while Chrome was closed, one every 30–60 s; the rest keep their time", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const before = Date.now();
  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: before - 2 * HOUR },
    { url: "https://work.example.com/doc", title: "Doc", minutes: 5, nextReload: before + HOUR },
    { url: "https://mail.google.com/inbox", title: "Mail", minutes: 5, nextReload: before - 10_000 },
    { url: "https://lone.example.com/", title: "Lone", minutes: 1, paused: true, nextReload: 0 },
  ];
  calls.length = 0;
  await chrome.runtime.onStartup.fire();
  await tick();
  await tick();
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("tabs.reload")), "a launch reloads nothing by itself");
  const [old, doc, mail, lone] = stored.keepAlive;
  assert.ok(old && doc && mail && lone);
  assert.ok(
    old.nextReload >= before + 30_000 && old.nextReload <= Date.now() + 60_000,
    "first overdue mark: 30–60 s from launch",
  );
  assert.ok(
    mail.nextReload - old.nextReload >= 30_000 && mail.nextReload - old.nextReload <= 60_000,
    "next one 30–60 s later, list order",
  );
  assert.equal(doc.nextReload, before + HOUR, "a mark still ahead keeps its time");
  assert.equal(lone.nextReload, 0, "paused mark untouched");
});

test("Service Worker - Keep alive: a mark removed in Settings while the sweep awaits its reloads stays removed", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const before = Date.now();
  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: before - 1 },
    { url: "https://work.example.com/doc", title: "Doc", minutes: 5, nextReload: before + HOUR },
  ];
  const reload = chrome.tabs.reload;
  let release: (() => void) | undefined;
  chrome.tabs.reload = async (id: number) => {
    const logged = calls.push(`tabs.reload ${id}`);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return logged;
  };
  try {
    calls.length = 0;
    const sweep = chrome.alarms.onAlarm.fire({ name: "keep-alive" });
    while (!release) {
      await tick();
    }
    // Settings' Remove lands while the reload is in flight
    stored.keepAlive = stored.keepAlive.filter((entry) => entry.url !== "https://work.example.com/doc");
    release();
    await sweep;
    await tick();
    await tick();
  } finally {
    chrome.tabs.reload = reload;
  }
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2"],
  );
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["https://old.example.com/a"],
    "the removed mark is not written back by the sweep",
  );
  assert.ok((stored.keepAlive[0]?.nextReload ?? 0) >= before + 25 * MINUTE - 55_000, "the reloaded mark re-armed");
});

test("Service Worker - Keep alive: a mark typed with a fragment reloads that exact address only", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const tab = tabs.find((t) => t.id === 2);
  assert.ok(tab);
  const original = tab.url;
  tab.url = "https://old.example.com/a#/dash";
  stored.keepAlive = [
    { url: "https://old.example.com/a#/dash", title: "Dash", minutes: 25, nextReload: Date.now() - 1 },
    { url: "https://old.example.com/a#/mail", title: "Mail", minutes: 25, nextReload: Date.now() - 1 },
  ];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2"],
    "the #/dash mark hits the tab, the #/mail one does not",
  );
  tab.url = original;
});

test("Service Worker - Keep alive: one tab per mark — the pinned one, else the first found; reloadAll marks hit every tab", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  // a second window with the same page open twice, one of them pinned
  const extra: typeof tabs = [
    { ...tabs[1], id: 20, windowId: 2, pinned: false, title: "Old A (window 2)" },
    { ...tabs[1], id: 21, windowId: 2, pinned: true, title: "Old A (pinned)" },
  ];
  tabs.push(...extra);
  stored.keepAlive = [{ url: "https://old.example.com/a", title: "stale", minutes: 25, nextReload: Date.now() - 1 }];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 21"],
    "pinned tab only",
  );
  assert.equal(stored.keepAlive[0]?.title, "Old A (pinned)", "title from the reloaded tab");

  const pinned = tabs.find((t) => t.id === 21);
  assert.ok(pinned);
  pinned.pinned = false;
  stored.keepAlive = [{ url: "https://old.example.com/a", title: "stale", minutes: 25, nextReload: Date.now() - 1 }];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2"],
    "no pinned: first in query order",
  );

  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "stale", minutes: 25, nextReload: Date.now() - 1, reloadAll: true },
  ];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2", "tabs.reload 20", "tabs.reload 21"],
    "reload all: every match",
  );
  tabs.splice(tabs.indexOf(extra[0] as (typeof tabs)[number]), 2);
  stored.keepAlive = [];
});

test("Service Worker - Keep alive: sweep does nothing while the setting is off", { skip: !KEEP_ALIVE_ON }, async () => {
  stored.keepAlive = [{ url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: Date.now() - 1 }];
  stored.settings.keepAliveEnabled = false;
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  assert.equal(calls.filter((c) => c.startsWith("tabs.reload")).length, 0);
  stored.settings.keepAliveEnabled = true;
});

test("Service Worker - Keep alive: auto-snooze pass skips kept pages", { skip: !KEEP_ALIVE_ON }, async () => {
  stored.keepAlive = [{ url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: Date.now() + HOUR }];
  const tab = tabs.find((t) => t.id === 2);
  assert.ok(tab);
  tab.discarded = false;
  tab.active = false;
  await chrome.storage.session.set({ wakeTimes: {} });
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
  await tick();
  await tick();
  assert.ok(!calls.includes("tabs.discard 2"), "old but kept alive: not snoozed");
  stored.keepAlive = [];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "auto-snooze" });
  await tick();
  await tick();
  assert.ok(calls.includes("tabs.discard 2"), "mark removed: snoozed as before");
});

test("Service Worker - Keep alive: menu click marks the page and arms the sweep; second click unmarks and clears it", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [];
  calls.length = 0;
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "keep-alive-tab" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["https://old.example.com/a"],
  );
  assert.ok(calls.includes('alarms.create keep-alive {"periodInMinutes":0.5}'), "sweep armed");

  calls.length = 0;
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "keep-alive-tab" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(stored.keepAlive, []);
  assert.ok(calls.includes("alarms.clear keep-alive"), "empty list: sweep cleared");
  assert.deepEqual(
    stored.keepAliveTrash?.at(-1)?.items.map((entry) => entry.url),
    ["https://old.example.com/a"],
    "menu unmark recorded for Restore too",
  );
});

test("Service Worker - Keep alive: keep-alive-set message marks and unmarks tabs by id", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [];
  let response = await send({ type: "keep-alive-set", tabIds: [1, 2, 999], kept: true });
  assert.deepEqual(response, { ok: true });
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["https://work.example.com/doc", "https://old.example.com/a"],
    "closed tab 999 ignored",
  );
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.minutes),
    [25, 25],
    "the default interval at mark time is copied onto each mark",
  );
  stored.keepAliveTrash = [];
  response = await send({ type: "keep-alive-set", tabIds: [2], kept: false });
  assert.deepEqual(response, { ok: true });
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["https://work.example.com/doc"],
  );
  assert.deepEqual(
    stored.keepAliveTrash.map((action) => action.items.map((entry) => entry.url)),
    [["https://old.example.com/a"]],
    "the removed mark is kept for Settings → Restore",
  );
});

test("Service Worker - Keep alive: menu checkbox follows the active tab's mark", { skip: !KEEP_ALIVE_ON }, async () => {
  stored.keepAlive = [
    { url: "https://work.example.com/doc", title: "Doc", minutes: 25, nextReload: Date.now() + HOUR },
  ];
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 1 });
  await tick();
  assert.ok(calls.includes('contextMenus.update keep-alive-tab {"checked":true}'), "marked page: checked");
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 2 });
  await tick();
  assert.ok(calls.includes('contextMenus.update keep-alive-tab {"checked":false}'), "other page: unchecked");
  // navigating the active tab to a marked page re-syncs too
  calls.length = 0;
  await chrome.tabs.onUpdated.fire(
    2,
    { url: "https://work.example.com/doc" },
    { id: 2, active: true, url: "https://work.example.com/doc" },
  );
  await tick();
  assert.ok(calls.includes('contextMenus.update keep-alive-tab {"checked":true}'), "navigation: checked");
});

test("Service Worker - Keep alive: Keep alive ▸ Domain marks the site — the sweep reloads one tab of the domain, the checks follow the active tab, a second click unmarks", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [];
  calls.length = 0;
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "keep-alive-site" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(
    stored.keepAlive.map(({ url, title }) => ({ url, title })),
    [{ url: "old.example.com", title: "old.example.com" }],
    "the site, named by itself",
  );
  // another page of the domain counts as kept: both checks on
  calls.length = 0;
  await chrome.tabs.onUpdated.fire(
    2,
    { url: "https://old.example.com/b" },
    { id: 2, active: true, url: "https://old.example.com/b" },
  );
  await tick();
  assert.ok(calls.includes('contextMenus.update keep-alive-site {"checked":true}'), "Domain checked");
  assert.ok(
    calls.includes('contextMenus.update keep-alive-tab {"checked":true}'),
    "Page checked: covered by the site mark",
  );
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 1 });
  await tick();
  assert.ok(calls.includes('contextMenus.update keep-alive-site {"checked":false}'), "other site: Domain unchecked");
  // due: one tab of the domain reloads (the first found), the mark keeps its own name
  stored.keepAlive[0]!.nextReload = Date.now() - 1;
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter((c) => c.startsWith("tabs.reload")),
    ["tabs.reload 2"],
  );
  assert.equal(stored.keepAlive[0]?.title, "old.example.com", "a domain mark is not renamed after the reloaded tab");
  // second click: the site mark goes (to the trash)
  stored.keepAliveTrash = [];
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "keep-alive-site" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(stored.keepAlive, []);
  assert.deepEqual(
    stored.keepAliveTrash.at(-1)?.items.map((entry) => entry.url),
    ["old.example.com"],
  );
});

test("Service Worker - Keep alive: keep-alive-set with scope site marks the tabs' domains", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [];
  const response = await send({ type: "keep-alive-set", tabIds: [1, 2], kept: true, scope: "site" });
  assert.deepEqual(response, { ok: true });
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["work.example.com", "old.example.com"],
  );
  stored.keepAlive = [];
});

test("Service Worker - Keep alive: turning the setting off rebuilds the menu without the item and clears the sweep", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [{ url: "https://work.example.com/doc", title: "Doc", minutes: 25, nextReload: 1 }];
  const oldValue = { ...stored.settings };
  stored.settings.keepAliveEnabled = false;
  calls.length = 0;
  await chrome.storage.onChanged.fire({ settings: { oldValue, newValue: { ...stored.settings } } }, "local");
  await tick();
  await tick();
  assert.ok(calls.includes("contextMenus.removeAll"), "menu rebuilt");
  assert.ok(!calls.includes("contextMenus.create keep-alive-tab"), "item gone");
  assert.ok(calls.includes("alarms.clear keep-alive"), "sweep cleared");

  stored.settings.keepAliveEnabled = true;
  calls.length = 0;
  await chrome.storage.onChanged.fire(
    { settings: { oldValue: { ...stored.settings, keepAliveEnabled: false }, newValue: { ...stored.settings } } },
    "local",
  );
  await tick();
  await tick();
  assert.ok(calls.includes("contextMenus.create keep-alive-tab"), "item back");
  assert.ok(
    (stored.keepAlive[0]?.nextReload ?? 0) >= Date.now() + 25 * MINUTE - 55_000,
    "re-enabling restarts every mark: a stale due time must not reload everything at once",
  );
  assert.ok(calls.includes('alarms.create keep-alive {"periodInMinutes":0.5}'), "sweep re-armed");
  stored.keepAlive = [];
});

// Settings → Delete all: storage.local.clear() fires one change with old values only. The pass
// must still finish (the keep-alive branch clears a sweep alarm that has no marks left) and the
// defaults follow-up must not need a keepAlive key to do it
test("Service Worker - Delete all: a clear event with old values only completes the pass and clears the sweep", async () => {
  const oldSettings = { ...stored.settings };
  const oldMarks = [{ url: "https://work.example.com/doc", title: "Doc", minutes: 25, nextReload: 1 }];
  stored.keepAlive = [];
  calls.length = 0;
  await chrome.storage.onChanged.fire(
    {
      settings: { oldValue: oldSettings },
      keepAlive: { oldValue: oldMarks },
      protectionRules: { oldValue: [{ id: "r1", type: "host", pattern: "a.test" }] },
      ui: { oldValue: { historyNav: "traditional" } },
    },
    "local",
  );
  await tick();
  await tick();
  assert.ok(
    calls.includes('alarms.create auto-snooze {"periodInMinutes":5}'),
    "the snooze alarm falls back to the default interval instead of throwing",
  );
  assert.ok(calls.includes("alarms.clear keep-alive"), "the keep-alive branch ran: no marks, no sweep");
});

test("Service Worker - Keep alive: options-page list edits re-arm the sweep through storage.onChanged", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  stored.keepAlive = [
    { url: "https://work.example.com/doc", title: "Doc", minutes: 25, nextReload: Date.now() + HOUR },
  ];
  calls.length = 0;
  await chrome.storage.onChanged.fire({ keepAlive: { oldValue: [], newValue: stored.keepAlive } }, "local");
  await tick();
  await tick();
  assert.ok(calls.includes('alarms.create keep-alive {"periodInMinutes":0.5}'));
  stored.keepAlive = [];
});

test("Service Worker - KEEP_ALIVE off: sweep alarm and menu click are inert", { skip: KEEP_ALIVE_ON }, async () => {
  stored.keepAlive = [{ url: "https://old.example.com/a", title: "Old A", minutes: 25, nextReload: Date.now() - 1 }];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "keep-alive" });
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "keep-alive-tab" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.equal(calls.filter((c) => c.startsWith("tabs.reload")).length, 0);
  assert.equal(stored.keepAlive.length, 1, "list untouched");
  stored.keepAlive = [];
});

test("Service Worker - TAGS: Tag page ▸ items follow the tag list, a click toggles the page, the active tab syncs the checks", {
  skip: !TAGS_ON,
}, async () => {
  stored.tags = [{ id: "tw", name: "work", color: "blue" }];
  stored.tagPages = [];
  calls.length = 0;
  await chrome.storage.onChanged.fire({ tags: {} }, "local");
  await tick();
  await tick();
  assert.ok(calls.includes("contextMenus.create tag-page"), "the Tag page ▸ parent");
  assert.ok(calls.includes("contextMenus.create tag-tw"), "one checkbox per tag");
  // a click tags the clicked page (old.example.com, tab 2)
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "tag-tw" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(stored.tagPages, [{ url: "https://old.example.com/a", tagIds: ["tw"] }]);
  // the checks follow the active tab
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 2 });
  await tick();
  assert.ok(calls.includes('contextMenus.update tag-tw {"checked":true}'), "tagged page: checked");
  calls.length = 0;
  await chrome.tabs.onActivated.fire({ tabId: 1 });
  await tick();
  assert.ok(calls.includes('contextMenus.update tag-tw {"checked":false}'), "untagged page: unchecked");
  // a second click takes the tag off again
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "tag-tw" },
    tabs.find((t) => t.id === 2),
  );
  await tick();
  await tick();
  assert.deepEqual(stored.tagPages, []);
  // a page with a hash is tagged whole (settings.tagPagesKeepFragment, default on) — off drops it (T-0153)
  const hashed = (id: number, url: string) => ({
    id,
    windowId: 1,
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url,
    title: "Routed",
    lastAccessed: NOW,
  });
  tabs.push(hashed(29, "https://old.example.com/a#sec"), hashed(30, "https://old.example.com/b#sec"));
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "tag-tw" },
    tabs.find((t) => t.id === 29),
  );
  await tick();
  await tick();
  assert.deepEqual(stored.tagPages, [{ url: "https://old.example.com/a#sec", tagIds: ["tw"] }]);
  stored.settings.tagPagesKeepFragment = false;
  await chrome.contextMenus.onClicked.fire(
    { menuItemId: "tag-tw" },
    tabs.find((t) => t.id === 30),
  );
  await tick();
  await tick();
  assert.deepEqual(
    stored.tagPages,
    [
      { url: "https://old.example.com/a#sec", tagIds: ["tw"] },
      { url: "https://old.example.com/b", tagIds: ["tw"] },
    ],
    "off: the hash-free entry",
  );
  stored.settings.tagPagesKeepFragment = true;
  stored.tagPages = [];
  tabs.splice(
    tabs.findIndex((t) => t.id === 29),
    2,
  );
  // no tags left: the parent goes (nothing to pick)
  stored.tags = [];
  calls.length = 0;
  await chrome.storage.onChanged.fire({ tags: {} }, "local");
  await tick();
  await tick();
  assert.ok(calls.includes("contextMenus.remove tag-page"));
  assert.ok(!calls.includes("contextMenus.create tag-page"));
});

// Tab ids are per browser session and reassigned from small numbers, so a trail kept
// in storage.local across a restart points at whatever tab got an old id — the startup prune
// by "is this id open" cannot tell a survivor from a newcomer
test("Service Worker - Tab history: a browser start clears the trail; an extension reload only prunes it", async () => {
  // ids 1 and 2 are open in the fixture — after a restart they would be new tabs wearing old ids
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2], cursor: 1 } });
  await chrome.runtime.onStartup.fire();
  await tick();
  await tick();
  let { tabHistory } = await chrome.storage.local.get("tabHistory");
  assert.deepEqual(tabHistory, { stack: [], cursor: -1 }, "startup: ids from the previous session mean nothing");
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2, 555], cursor: 1 } });
  await chrome.runtime.onInstalled.fire(); // reload / update: same session, same ids
  await tick();
  await tick();
  ({ tabHistory } = await chrome.storage.local.get("tabHistory"));
  assert.deepEqual(tabHistory, { stack: [1, 2], cursor: 1 }, "reload: only the closed id goes");
});

// ---------- per-event work (review round 3) ----------

test("Service Worker - Window identity: a pass that changes nothing writes nothing", async () => {
  await chrome.windows.onCreated.fire({ id: 1 });
  await new Promise((resolve) => setTimeout(resolve, 600)); // one pass lands whatever the state before
  calls.length = 0;
  await chrome.windows.onCreated.fire({ id: 1 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.ok(
    !calls.some((c) => c.startsWith("storage.set") && c.includes("windowProfiles")),
    "same windows, same tabs: the profiles are not rewritten for a timestamp",
  );
  assert.ok(!calls.some((c) => c.startsWith("storage.session.set")), "nor the session map");
});

test("Service Worker - A ui write that changes only the theme rebuilds no menu", async () => {
  calls.length = 0;
  await chrome.storage.onChanged.fire(
    {
      ui: {
        oldValue: { theme: "dark", historyNav: "traditional" },
        newValue: { theme: "light", historyNav: "traditional" },
      },
    },
    "local",
  );
  await tick();
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("contextMenus.")), `no menu work: ${calls.join(" | ")}`);
});

test("Service Worker - Closing a tab prunes it from the history without querying every tab", async () => {
  await chrome.storage.local.set({ tabHistory: { stack: [1, 2], cursor: 1 } });
  const realQuery = chrome.tabs.query;
  let queries = 0;
  chrome.tabs.query = async (info: chrome.tabs.QueryInfo = {}) => {
    queries++;
    return realQuery(info);
  };
  try {
    await chrome.tabs.onRemoved.fire(2, { windowId: 1, isWindowClosing: false });
    await tick();
  } finally {
    chrome.tabs.query = realQuery;
  }
  const { tabHistory } = await chrome.storage.local.get("tabHistory");
  assert.deepEqual(tabHistory, { stack: [1], cursor: 0 });
  assert.equal(queries, 0, "the one removed id is enough");
});

test("Service Worker - A navigation whose discard flag is already right writes nothing to the tab", async () => {
  calls.length = 0;
  await chrome.tabs.onUpdated.fire(
    1,
    { url: "https://plain.example.com/next" },
    { id: 1, windowId: 1, active: false, autoDiscardable: true, url: "https://plain.example.com/next" },
  );
  await tick();
  assert.ok(
    !calls.some((c) => c.startsWith("tabs.update 1") && c.includes("autoDiscardable")),
    "unprotected page already discardable: no update",
  );
});

test("Service Worker - snooze-tabs: one message snoozes a batch and answers how many were refused", async () => {
  // three awake, inactive, snoozable tabs of their own — the suite before may have discarded the fixture's
  const batch = [9001, 9002, 9003].map((id) => ({
    id,
    windowId: 1,
    index: 50 + (id % 10),
    active: false,
    discarded: false,
    pinned: false,
    audible: false,
    autoDiscardable: true,
    url: `https://batch${id}.example.com/`,
    title: `B${id}`,
    lastAccessed: Date.now(),
  }));
  tabs.push(...batch);
  const realDiscard = chrome.tabs.discard;
  chrome.tabs.discard = async (tabId: number) => {
    if (tabId === 9002) {
      throw new Error("Tabs cannot be discarded while audible");
    }
    return realDiscard(tabId);
  };
  try {
    const answer = await send({ type: "snooze-tabs", tabIds: [9001, 9002, 9003] });
    assert.ok(answer && "failures" in answer, "answers the failures");
    assert.equal(answer.failures.length, 1, "two snoozed, one refused");
    assert.match(answer.failures[0] ?? "", /audible/);
  } finally {
    chrome.tabs.discard = realDiscard;
    for (const extra of batch) {
      const at = tabs.findIndex((tab) => tab.id === extra.id);
      if (at !== -1) {
        tabs.splice(at, 1);
      }
    }
  }
});

// a keyboard command has no page to toast on: a refused snooze flashes the action badge
test("Service Worker - Keyboard snooze that is refused flashes the action badge", async () => {
  const realDiscard = chrome.tabs.discard;
  chrome.tabs.discard = async () => {
    throw new Error("Tabs cannot be discarded while audible");
  };
  calls.length = 0;
  try {
    await chrome.commands.onCommand.fire("snooze-current-tab");
    await tick();
    await tick();
  } finally {
    chrome.tabs.discard = realDiscard;
  }
  assert.ok(
    calls.some((c) => c.startsWith("action.setBadgeText") && !c.includes('"text":""')),
    `badge flashed: ${calls.filter((c) => c.startsWith("action.")).join(" | ")}`,
  );
});

test("Service Worker - Command open-row-menu is forwarded to the panels with the focused window", async () => {
  calls.length = 0;
  await chrome.commands.onCommand.fire("open-row-menu");
  await tick();
  assert.ok(calls.includes("sendMessage open-row-menu"), `forwarded: ${calls.join(" | ")}`);
});

test("Service Worker - Expiry: protect-hosts / protect-urls / keep-alive-set with hours stamp a temporary entry and arm the expiry alarm", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const before = Date.now();
  stored.keepAlive = [];
  calls.length = 0;
  await send({ type: "protect-hosts", hosts: ["temp.example.net"], hours: 6 });
  await send({ type: "protect-urls", urls: ["https://temp.example.net/page"], hours: 24 });
  await send({ type: "keep-alive-set", tabIds: [1], kept: true, hours: 1 });
  const host = stored.protectionRules.find((rule) => rule.pattern === "temp.example.net");
  const url = stored.protectionRules.find((rule) => rule.pattern === "https://temp.example.net/page");
  assert.ok(host && url, "both rules added");
  assert.ok(
    host.expiresAt !== undefined && host.expiresAt >= before + 6 * HOUR && host.expiresAt <= Date.now() + 6 * HOUR,
  );
  assert.ok(
    url.expiresAt !== undefined && url.expiresAt >= before + 24 * HOUR && url.expiresAt <= Date.now() + 24 * HOUR,
  );
  const mark = stored.keepAlive[0];
  assert.ok(mark?.expiresAt !== undefined && mark.expiresAt >= before + HOUR && mark.expiresAt <= Date.now() + HOUR);
  assert.ok(calls.includes('alarms.create expiry {"periodInMinutes":1}'), "something can expire: the sweep alarm runs");
  // no duration: permanent, no key
  await send({ type: "protect-hosts", hosts: ["forever.example.net"] });
  assert.ok(!("expiresAt" in (stored.protectionRules.find((rule) => rule.pattern === "forever.example.net") ?? {})));
  stored.protectionRules = stored.protectionRules.filter((rule) => !rule.pattern.includes("example.net"));
  stored.keepAlive = [];
});

test("Service Worker - Expiry: the sweep drops expired rules and marks into their trash, leaves the running ones, clears the alarm once nothing can expire", {
  skip: !KEEP_ALIVE_ON,
}, async () => {
  const now = Date.now();
  stored.protectionRules = [
    { id: "keep", type: "host", pattern: "mail.google.com" },
    { id: "gone", type: "host", pattern: "work.example.com", expiresAt: now - 1 },
    { id: "fresh", type: "host", pattern: "fresh.example.com", expiresAt: now + HOUR },
  ];
  stored.keepAlive = [
    { url: "https://old.example.com/a", title: "Old", minutes: 25, nextReload: now + HOUR, expiresAt: now - 1 },
    { url: "https://work.example.com/doc", title: "Doc", minutes: 25, nextReload: now + HOUR, expiresAt: now + HOUR },
  ];
  stored.protectionTrash = [];
  stored.keepAliveTrash = [];
  const protectedTab = tabs.find((tab) => tab.id === 1);
  if (protectedTab) {
    protectedTab.autoDiscardable = false; // as the rule left it while it ran
  }
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "expiry" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(
    stored.protectionRules.map((rule) => rule.id),
    ["keep", "fresh"],
  );
  assert.deepEqual(
    stored.protectionTrash.map((action) => action.items.map((rule) => rule.pattern)),
    [["work.example.com"]],
    "an expired rule is a removal: Restore last removal brings it back",
  );
  assert.ok(
    calls.some((c) => c.startsWith("tabs.update 1") && c.includes('"autoDiscardable":true')),
    "the tab the expired rule protected is discardable again",
  );
  assert.deepEqual(
    stored.keepAlive.map((entry) => entry.url),
    ["https://work.example.com/doc"],
  );
  assert.deepEqual(
    stored.keepAliveTrash.map((action) => action.items.map((entry) => entry.url)),
    [["https://old.example.com/a"]],
  );
  assert.ok(calls.includes('alarms.create expiry {"periodInMinutes":1}'), "a fresh entry remains: the alarm stays");
  // nothing temporary left: the alarm goes
  stored.protectionRules = [{ id: "keep", type: "host", pattern: "mail.google.com" }];
  stored.keepAlive = [];
  calls.length = 0;
  await chrome.alarms.onAlarm.fire({ name: "expiry" });
  await tick();
  await tick();
  assert.ok(calls.includes("alarms.clear expiry"), "no entry can expire: no alarm");
  stored.protectionTrash = [];
  stored.keepAliveTrash = [];
});

const STARTUP_ALARM = 'alarms.create snooze-on-startup {"delayInMinutes":0.5}';

test("Service Worker - Snooze on startup: a browser start arms the one-shot alarm only with the flag on and a delay set", async () => {
  calls.length = 0;
  await chrome.runtime.onStartup.fire();
  await tick();
  await tick();
  assert.equal(calls.includes(STARTUP_ALARM), SNOOZE_ON_STARTUP_ON, "default 30 s: armed iff the flag resolves on");

  try {
    stored.settings.snoozeOnStartupSeconds = 180;
    calls.length = 0;
    await chrome.runtime.onStartup.fire();
    await tick();
    await tick();
    assert.equal(
      calls.includes('alarms.create snooze-on-startup {"delayInMinutes":3}'),
      SNOOZE_ON_STARTUP_ON,
      "the chosen delay",
    );

    stored.settings.snoozeOnStartupSeconds = 0;
    calls.length = 0;
    await chrome.runtime.onStartup.fire();
    await tick();
    await tick();
    assert.ok(!calls.some((c) => c.startsWith("alarms.create snooze-on-startup")), "never: nothing armed");
  } finally {
    stored.settings.snoozeOnStartupSeconds = 30;
  }
});

test("Service Worker - Snooze on startup: an extension reload or update (onInstalled) arms nothing", async () => {
  calls.length = 0;
  await chrome.runtime.onInstalled.fire();
  await tick();
  await tick();
  assert.ok(!calls.some((c) => c.startsWith("alarms.create snooze-on-startup")));
});

const restoredTab = {
  id: 81,
  windowId: 1,
  active: false,
  discarded: false,
  pinned: false,
  audible: false,
  autoDiscardable: true,
  url: "https://restored.example.com/one",
  title: "Restored one",
  lastAccessed: NOW, // just restored: the inactivity threshold must not apply
};

test("Service Worker - Snooze on startup: the alarm runs the on-demand pass over every window", async () => {
  const fresh = { ...restoredTab };
  const otherWindow = { ...fresh, id: 82, windowId: 2, url: "https://restored.example.com/two" };
  const pinned = { ...fresh, id: 83, windowId: 2, pinned: true, url: "https://restored.example.com/pinned" };
  tabs.push(fresh, otherWindow, pinned);
  try {
    calls.length = 0;
    await chrome.alarms.onAlarm.fire({ name: "snooze-on-startup" });
    await tick();
    await tick();
    await tick();
    const discards = calls.filter((c) => c.startsWith("tabs.discard"));
    if (!SNOOZE_ON_STARTUP_ON) {
      assert.deepEqual(discards, [], "flag off: a stale alarm snoozes nothing");
      return;
    }
    assert.ok(discards.includes("tabs.discard 81"), "window 1");
    assert.ok(discards.includes("tabs.discard 82"), "window 2");
    assert.ok(!discards.includes("tabs.discard 83"), "pinned stays");
    assert.ok(!discards.includes("tabs.discard 1") && !discards.includes("tabs.discard 4"), "active tabs stay");
    assert.ok(!discards.includes("tabs.discard 3"), "protected stays");

    // set to never during the delay: the alarm still fires, nothing is snoozed
    fresh.discarded = false;
    stored.settings.snoozeOnStartupSeconds = 0;
    calls.length = 0;
    await chrome.alarms.onAlarm.fire({ name: "snooze-on-startup" });
    await tick();
    await tick();
    await tick();
    assert.equal(calls.filter((c) => c.startsWith("tabs.discard")).length, 0);
  } finally {
    stored.settings.snoozeOnStartupSeconds = 30;
    tabs.splice(tabs.indexOf(fresh), 3);
  }
});

test("Service Worker - Snooze on startup: a delay under Chrome's 30 s alarm floor runs on a timer, no alarm", async () => {
  const fresh = { ...restoredTab };
  tabs.push(fresh);
  stored.settings.snoozeOnStartupSeconds = 10;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    calls.length = 0;
    await chrome.runtime.onStartup.fire();
    await vi.advanceTimersByTimeAsync(9_000);
    assert.ok(!calls.some((c) => c.startsWith("alarms.create snooze-on-startup")), "no alarm for 10 s");
    assert.ok(!calls.includes("tabs.discard 81"), "not before the delay");
    await vi.advanceTimersByTimeAsync(2_000);
    assert.equal(calls.includes("tabs.discard 81"), SNOOZE_ON_STARTUP_ON, "after 10 s, iff the flag resolves on");
  } finally {
    vi.useRealTimers();
    stored.settings.snoozeOnStartupSeconds = 30;
    tabs.splice(tabs.indexOf(fresh), 1);
  }
});

// last in the file: these leave a toolbar icon choice in the stored ui
const iconCalls = (): string[] => calls.filter((call) => call.includes(".setIcon "));
const STOCK_ICON = 'action.setIcon {"path":{"16":"/icons/icon16.png","32":"/icons/icon32.png"}}';
const PURPLE_ICON =
  'action.setIcon {"path":{"16":"/icons/colors/purple/icon16.png","32":"/icons/colors/purple/icon32.png"}}';

test("Service Worker - Toolbar icon: a color picked in Settings is applied at once", async () => {
  await chrome.storage.local.set({ ui: { toolbarIcon: "purple" } });
  calls.length = 0;
  await chrome.storage.onChanged.fire({ ui: { oldValue: {}, newValue: { toolbarIcon: "purple" } } }, "local");
  assert.deepEqual(
    iconCalls(),
    FIREFOX ? [PURPLE_ICON, PURPLE_ICON.replace("action", "sidebarAction")] : [PURPLE_ICON],
  );
});

test("Service Worker - Toolbar icon: init re-applies the stored color (the browser forgets it at a restart)", async () => {
  calls.length = 0;
  await chrome.runtime.onStartup.fire();
  assert.ok(iconCalls().includes(PURPLE_ICON), `re-applied: ${iconCalls()}`);
});

test("Service Worker - Toolbar icon: a ui write that leaves the color alone sets no icon", async () => {
  calls.length = 0;
  await chrome.storage.onChanged.fire(
    { ui: { oldValue: { toolbarIcon: "purple", sort: "window" }, newValue: { toolbarIcon: "purple", sort: "title" } } },
    "local",
  );
  assert.deepEqual(iconCalls(), []);
});

test("Service Worker - Toolbar icon: the choice removed (Restore defaults) brings the stock icon back", async () => {
  await chrome.storage.local.set({ ui: {} });
  calls.length = 0;
  await chrome.storage.onChanged.fire({ ui: { oldValue: { toolbarIcon: "purple" }, newValue: {} } }, "local");
  assert.ok(iconCalls().includes(STOCK_ICON), `stock: ${iconCalls()}`);
});

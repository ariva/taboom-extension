// SEARCH_HISTORY in the booted panel: a search is recorded when the box loses the focus, offered
// behind the caret while typing, listed under the box, and forgotten on request.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { ChromeMockOptions } from "../../helpers/chrome-mock.ts";
import { byId, q, qa } from "../../helpers/dom.ts";
import { loadPage, makeChrome, TEST_FEATURES, tick } from "../../helpers/ui.ts";

const HISTORY_ON = TEST_FEATURES.SEARCH_HISTORY?.enabled === true;
const KEY_NAV_ON = TEST_FEATURES.SIDEBAR_KEYBOARD_NAVIGATION?.enabled === true;
const on = { skip: !HISTORY_ON };

const NOW = Date.now();
const base = { windowId: 1, active: false, discarded: false, pinned: false, audible: false };
const tabs: ChromeMockOptions["tabs"] = [
  { ...base, id: 1, index: 0, active: true, url: "https://a.test/", title: "Mail order", lastAccessed: NOW },
  { ...base, id: 2, index: 1, url: "https://b.test/", title: "Maps", lastAccessed: NOW - 1000 },
  { ...base, id: 3, index: 2, url: "https://c.test/", title: "Invoice", lastAccessed: NOW - 2000 },
];
const stored: { searchHistory?: string[]; ui?: Record<string, unknown> } = {
  searchHistory: ["mail order", "invoice", "gmail"],
  ui: { sort: "recent" },
};

const mock = makeChrome({ tabs, calls: [], stored });
loadPage("src/pages/sidepanel/index.html", mock);
await import("../../../src/pages/sidepanel/main.ts");
await tick();
await tick();

const search = () => byId<HTMLInputElement>("search");
// a key press that inserts text: the caret behind it, an InputEvent as the browser sends it
const type = (value: string, inputType = "insertText") => {
  search().focus();
  search().value = value;
  search().setSelectionRange(value.length, value.length);
  search().dispatchEvent(new window.InputEvent("input", { bubbles: true, inputType }));
};
const key = (name: string, init: KeyboardEventInit = {}) =>
  search().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
const blur = async () => {
  search().dispatchEvent(new window.Event("blur"));
  await tick();
  await tick();
};
const clear = () => {
  search().value = "";
  search().dispatchEvent(new window.Event("input", { bubbles: true }));
};
const shown = () => qa(document, ".row .title").map((title) => title.textContent);
const listed = () => qa(byId("search-history-pop"), ".search-suggest .suggest-text").map((item) => item.textContent);
const selection = () => [search().selectionStart, search().selectionEnd];

test(
  "UI - Search history - typing offers the newest remembered search behind the caret; the list filters by what was typed",
  on,
  () => {
    type("ma");
    assert.equal(search().value, "mail order", "the rest of the newest entry starting with 'ma'");
    assert.deepEqual(selection(), [2, 10], "selected: the next key replaces it");
    assert.deepEqual(shown(), ["Mail order", "Maps"], "the offered tail does not filter");
    assert.deepEqual(listed(), ["mail order", "gmail"], "starting with the text first, then holding it");
    assert.equal(
      q(byId("search-history-pop"), '[aria-selected="true"] .suggest-text').textContent,
      "mail order",
      "the first entry is highlighted: Enter searches it",
    );
  },
);

test("UI - Search history - → accepts the tail: the box and the list agree; Backspace offers nothing back", on, () => {
  key("ArrowRight");
  assert.equal(search().value, "mail order");
  assert.deepEqual(selection(), [10, 10]);
  assert.deepEqual(shown(), ["Mail order"]);
  type("mail orde", "deleteContentBackward");
  assert.equal(search().value, "mail orde", "deleting never completes");
  type("ma");
  key("Tab");
  assert.equal(search().value, "mail order", "Tab searches the highlighted entry — the offered one");
  assert.deepEqual(shown(), ["Mail order"]);
  clear();
});

test(
  "UI - Search history - leaving the box drops a tail that was not accepted and records the typed search",
  on,
  async () => {
    type("inv");
    assert.equal(search().value, "invoice");
    await blur();
    assert.equal(search().value, "inv", "the box shows the search that filters");
    assert.deepEqual(stored.searchHistory, ["inv", "mail order", "invoice", "gmail"]);
    assert.equal(listed().length, 0, "and the list is closed");
    await blur();
    assert.equal(stored.searchHistory?.length, 4, "the same search again: nothing written");
    clear();
    await blur();
    assert.equal(stored.searchHistory?.length, 4, "an empty box records nothing");
  },
);

test("UI - Search history - the typed part of every listed search is marked", on, () => {
  type("ma");
  const marks = qa(byId("search-history-pop"), ".search-suggest").map((item) =>
    qa(item, "mark").map((mark) => mark.textContent),
  );
  assert.deepEqual(marks, [["ma"], ["ma"]], "mail order, gmail");
  clear();
});

test(
  "UI - Search history - the first entry is highlighted; the arrows move in the list, Enter searches the entry",
  on,
  () => {
    type("m");
    const highlighted = () => q(byId("search-history-pop"), '[aria-selected="true"] .suggest-text').textContent;
    assert.equal(highlighted(), "mail order");
    assert.equal(search().value, "mail order", "and offered in the box");
    key("ArrowDown");
    assert.equal(highlighted(), "gmail");
    assert.equal(search().value, "m", "the tail was the first entry's: gone under another highlight");
    assert.equal(q(document, ".row.cursor .title").textContent, shown()[0], "the arrow did not walk the tab rows");
    assert.ok(document.activeElement === search(), "the focus stays in the box: typing goes on");
    key("ArrowDown");
    assert.equal(
      q(byId("search-history-pop"), '[aria-selected="true"]').textContent,
      "Forget all searches",
      "after the last entry the arrow reaches the forget-all row",
    );
    key("ArrowDown");
    assert.equal(highlighted(), "mail order", "wraps");
    key("ArrowUp");
    key("ArrowUp");
    assert.equal(highlighted(), "gmail");
    key("Enter");
    assert.equal(search().value, "gmail");
    assert.equal(listed().length, 0);
    clear();
    type("inv");
    key("Enter");
    assert.equal(search().value, "invoice", "no arrow needed: Enter takes the first");
    assert.deepEqual(shown(), ["Invoice"]);
    clear();
  },
);

test("UI - Search history - Esc closes the shown list and keeps the search; the next Esc clears it", on, () => {
  type("gm");
  assert.ok(listed().length > 0);
  key("Escape");
  assert.equal(listed().length, 0);
  assert.equal(search().value, "gm", "a tail that was offered goes with the list");
  assert.equal(shown().length, 0, "still searching 'gm'");
  key("Escape");
  assert.equal(search().value, "");
  assert.equal(shown().length, 3);
});

test("UI - Search history - with the list closed ↓ is the tab list's again", {
  skip: !HISTORY_ON || !KEY_NAV_ON,
}, () => {
  type("ma");
  key("Escape");
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  assert.ok(document.querySelector(".row.cursor") !== null, "the arrow reached the rows");
  clear();
});

test(
  "UI - Search history - an empty box lists everything on a click or Alt+↓, never by itself; ✕ forgets one, the last row all",
  on,
  async () => {
    search().focus();
    search().dispatchEvent(new window.Event("focus"));
    assert.equal(listed().length, 0, "focus alone opens nothing");
    search().dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    assert.deepEqual(listed(), ["inv", "mail order", "invoice", "gmail"]);
    key("Escape");
    assert.equal(listed().length, 0);
    key("ArrowDown", { altKey: true });
    assert.equal(listed().length, 4);
    assert.equal(q(byId("search-history-pop"), '[aria-selected="true"] .suggest-text').textContent, "inv");
    q(byId("search-history-pop"), ".search-suggest .history-forget").click();
    await tick();
    assert.deepEqual(listed(), ["mail order", "invoice", "gmail"], "the list stays open without the entry");
    assert.deepEqual(stored.searchHistory, ["mail order", "invoice", "gmail"]);
    qa(byId("search-history-pop"), ".search-suggest")[1]?.click();
    assert.equal(search().value, "invoice", "a click searches the entry");
    clear();
    search().dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    q(byId("search-history-pop"), ".history-clear").click();
    await tick();
    assert.deepEqual(stored.searchHistory, []);
    assert.equal(listed().length, 0);
  },
);

test(
  "UI - Search history - the ▾ button right of the box shows and hides the list; disabled while nothing is remembered",
  on,
  async () => {
    const button = byId<HTMLButtonElement>("search-history-btn");
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, true, "the last test forgot every search");
    stored.searchHistory = ["mail order", "invoice"];
    await mock.storage.onChanged.fire({ searchHistory: { newValue: ["mail order", "invoice"] } }, "local");
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    button.click();
    assert.deepEqual(listed(), ["mail order", "invoice"]);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.ok(button.classList.contains("open"), "the chevron points up");
    assert.ok(document.activeElement === search(), "the keys are the list's: the focus is in the box");
    button.click();
    assert.equal(listed().length, 0);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    type("inv", "deleteContentBackward");
    assert.deepEqual(listed(), ["invoice"]);
    assert.ok(button.classList.contains("open"), "a list opened by typing shows on the button too");
    button.click();
    assert.equal(listed().length, 0);
    type("zzz");
    assert.equal(listed().length, 0, "nothing remembered matches");
    button.click();
    assert.deepEqual(listed(), ["mail order", "invoice"], "the button still shows something: the whole list");
    key("Escape");
    assert.ok(!button.classList.contains("open"));
    clear();
  },
);

test("UI - Search history - Enter on the forget-all row forgets every search", on, async () => {
  stored.searchHistory = ["mail order", "invoice"];
  await mock.storage.onChanged.fire({ searchHistory: { newValue: ["mail order", "invoice"] } }, "local");
  byId("search-history-btn").click();
  key("ArrowUp"); // from the first entry, backwards: the last row
  assert.equal(q(byId("search-history-pop"), '[aria-selected="true"]').textContent, "Forget all searches");
  key("Enter");
  await tick();
  assert.deepEqual(stored.searchHistory, []);
  assert.equal(listed().length, 0);
  assert.equal(search().value, "", "nothing was searched");
});

test("UI - Search history - limit 0: nothing recorded, nothing offered", on, async () => {
  stored.searchHistory = ["mail order"];
  await mock.storage.onChanged.fire({ searchHistory: { newValue: ["mail order"] } }, "local");
  stored.ui = { ...stored.ui, searchHistoryLimit: 0 };
  await mock.storage.onChanged.fire({ ui: { newValue: {} } }, "local");
  await new Promise((resolve) => setTimeout(resolve, 200)); // refresh debounce
  type("ma");
  assert.equal(search().value, "ma");
  assert.equal(listed().length, 0);
  await blur();
  assert.deepEqual(stored.searchHistory, ["mail order"], "the panel writes nothing; Settings deletes the list");
  clear();
});

test("UI - Search history off - no record, no completion, no list", { skip: HISTORY_ON }, async () => {
  assert.equal(byId("search-history-btn").hidden, true, "no button either");
  type("ma");
  assert.equal(search().value, "ma");
  assert.equal(listed().length, 0);
  await blur();
  assert.deepEqual(stored.searchHistory, ["mail order", "invoice", "gmail"]);
  clear();
});

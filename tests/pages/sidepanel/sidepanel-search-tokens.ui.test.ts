// SEARCH_TOKENS in the booted panel: a :state token filters with the All chip pressed, the
// suggestion list under the search box completes :states and #tags from the keyboard.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { ChromeMockOptions } from "../../helpers/chrome-mock.ts";
import { byId, q, qa } from "../../helpers/dom.ts";
import { loadPage, makeChrome, TEST_FEATURES, tick } from "../../helpers/ui.ts";

const TOKENS_ON = TEST_FEATURES.SEARCH_TOKENS?.enabled === true;
const TAGS_ON = TEST_FEATURES.TAGS?.enabled === true;
const on = { skip: !TOKENS_ON };

const NOW = Date.now();
const base = { windowId: 1, active: false, discarded: false, pinned: false, audible: false };
const tabs: ChromeMockOptions["tabs"] = [
  { ...base, id: 1, index: 0, active: true, url: "https://a.test/", title: "Alpha invoice", lastAccessed: NOW },
  { ...base, id: 2, index: 1, discarded: true, url: "https://b.test/", title: "Beta", lastAccessed: NOW - 1000 },
  { ...base, id: 3, index: 2, pinned: true, url: "https://c.test/", title: "Gamma invoice", lastAccessed: NOW - 2000 },
  { ...base, id: 4, index: 3, discarded: true, url: "https://d.test/", title: "Delta", lastAccessed: NOW - 3000 },
];
const stored = {
  tags: [
    { id: "w", name: "work", color: "blue" },
    { id: "h", name: "home", color: "red" },
  ],
  tagPages: [
    { url: "https://a.test/", tagIds: ["w"] },
    { url: "https://b.test/", tagIds: ["w", "h"] },
  ],
};

const mock = makeChrome({ tabs, calls: [], stored });
loadPage("src/pages/sidepanel/index.html", mock);
await import("../../../src/pages/sidepanel/main.ts");
await tick();
await tick();

const search = () => byId<HTMLInputElement>("search");
const type = (value: string, caret = value.length) => {
  search().focus();
  search().value = value;
  search().setSelectionRange(caret, caret);
  search().dispatchEvent(new window.Event("input", { bubbles: true }));
};
// dispatched on the box and bubbling, as a real key: the box's handler first, then the document's
const key = (name: string) =>
  search().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
const shown = () => qa(document, ".row").map((row) => row.dataset.tabId);
const pressed = () => q(document, '#filters button[aria-pressed="true"]').dataset.filter;
const entries = () => qa(byId("search-pop"), ".search-suggest").map((item) => (item.textContent ?? "").trim());
const selected = () => q(byId("search-pop"), '[aria-selected="true"] .suggest-text').textContent;
const sorted = (ids: (string | undefined)[]) => [...ids].sort();

test("UI - Search tokens - a :state token filters with All pressed; the clear brings the chip back", on, () => {
  q(document, '#filters button[data-filter="awake"]').click();
  assert.equal(pressed(), "awake");
  type(":snoozed");
  assert.equal(pressed(), "all", "the token is the filter");
  assert.deepEqual(sorted(shown()), ["2", "4"]);
  type(":pinned invoice");
  assert.deepEqual(shown(), ["3"], "tokens and words AND");
  type(":!snoozed :!pinned");
  assert.deepEqual(shown(), ["1"]);
  type(":foo");
  assert.equal(shown().length, 0);
  assert.match(q(document, ".empty").textContent, /^No filter ":foo" — type : for the list/);
  type("");
  assert.equal(pressed(), "awake", "the search is over: the chip it replaced is back");
});

test("UI - Search tokens - a chip clicked while a token is typed stays, through more typing and the clear", on, () => {
  type(":pinned");
  q(document, '#filters button[data-filter="snoozed"]').click();
  type(":pinned g");
  assert.equal(pressed(), "snoozed", "typing on does not press All again");
  type("");
  assert.equal(pressed(), "snoozed");
  q(document, '#filters button[data-filter="all"]').click();
});

test("UI - Search tokens - ':' lists the states with counts; arrows move, Enter completes, the list closes", on, () => {
  type(":");
  const listed = entries();
  assert.match(listed[0] ?? "", /^:awake.*2$/);
  assert.match(listed[1] ?? "", /^:snoozed.*2$/);
  assert.ok(
    listed.some((entry) => /^:pinned.*1$/.test(entry)),
    "every state of the features that are on",
  );
  assert.equal(search().getAttribute("aria-expanded"), "true");
  assert.equal(shown().length, 4, "a lone colon filters nothing");
  type(":s");
  assert.match(entries().join("|"), /^:snoozed[^|]*2(\|:split[^|]*0)?$/);
  assert.deepEqual(sorted(shown()), ["2", "4"], "the half-typed token already filters as the highlighted entry");
  type(":p");
  assert.equal(selected(), ":protected");
  assert.deepEqual(
    qa(byId("search-pop"), ".suggest-text mark").map((mark) => mark.textContent),
    [":p", ":p"],
    "the typed part of every entry is marked",
  );
  key("ArrowDown");
  assert.equal(selected(), ":pinned");
  assert.ok(document.querySelector(".row.cursor") === null || shown().length === 0, "the arrow stayed in the list");
  key("ArrowUp");
  key("ArrowUp");
  assert.equal(selected(), ":pinned", "wraps");
  key("Enter");
  assert.equal(search().value, ":pinned ");
  assert.equal(search().selectionStart, 8);
  assert.deepEqual(shown(), ["3"]);
  assert.equal(entries().length, 0, "completed: closed");
  assert.equal(search().getAttribute("aria-expanded"), "false");
  assert.ok(document.activeElement === search(), "the focus never left the box");
  type("");
});

test("UI - Search tokens - Tab completes too, in the middle of a query; a click on an entry does the same", on, () => {
  type("invoice :pi", 11);
  key("Tab");
  assert.equal(search().value, "invoice :pinned ");
  assert.deepEqual(shown(), ["3"]);
  type(":sn invoice", 3);
  q(byId("search-pop"), ".search-suggest").click();
  assert.equal(search().value, ":snoozed invoice");
  assert.equal(search().selectionStart, 9);
  assert.equal(shown().length, 0);
  type("");
});

test("UI - Search tokens - Esc closes the list and keeps the text; the next Esc clears the search", on, () => {
  type(":p");
  assert.ok(entries().length > 0);
  key("Escape");
  assert.equal(entries().length, 0);
  assert.equal(search().value, ":p", "the first Esc is the list's");
  key("Escape");
  assert.equal(search().value, "", "the second clears, as before");
  type(":p");
  assert.ok(entries().length > 0, "typing opens it again");
  search().dispatchEvent(new window.Event("blur"));
  assert.equal(entries().length, 0, "leaving the box closes it");
  type("");
});

test(
  "UI - Search tokens - a complete token with nothing longer to offer lists nothing: the keys are the list's",
  on,
  () => {
    type(":pinned");
    assert.equal(entries().length, 0);
    type("invoice");
    assert.equal(entries().length, 0, "plain words never open it");
    type("");
  },
);

test("UI - Search tokens - '#' lists the tags in picker order with counts and completes one", {
  skip: !TOKENS_ON || !TAGS_ON,
}, () => {
  type("#");
  assert.deepEqual(
    entries().map((entry) => entry.replace(/\s+/g, " ")),
    ["#work2", "#home1"],
  );
  assert.ok(q(byId("search-pop"), ".search-suggest .win-dot") !== null, "the tag's color dot");
  type("#h");
  assert.deepEqual(entries().length, 1);
  key("Enter");
  assert.equal(search().value, "#home ");
  assert.deepEqual(shown(), ["2"]);
  type("");
});

test("UI - Search tokens off - no list, no token: ':pinned' is plain text and the placeholder is the old one", {
  skip: TOKENS_ON,
}, () => {
  type(":pinned");
  assert.equal(entries().length, 0);
  assert.equal(shown().length, 0, "no title holds ':pinned'");
  assert.equal(search().placeholder, "Search tabs…  ( / )");
  type("");
});

// The keyboard cursor on a tab-group sub-header (the group line inside a window's rows, Group by
// window): a stop of its own between the rows, with the keys of any other group header.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { ChromeMockOptions } from "../../helpers/chrome-mock.ts";
import { byId, q } from "../../helpers/dom.ts";
import { loadPage, makeChrome, TEST_FEATURES, tick } from "../../helpers/ui.ts";

const on = (flag: keyof typeof TEST_FEATURES): boolean => TEST_FEATURES[flag]?.enabled === true;
const skip = { skip: !(on("SIDEBAR_KEYBOARD_NAVIGATION") && on("TAB_GROUPS")) };
const GROUP_SELECT_ON = on("WINDOW_GROUP_SELECT");

const NOW = Date.now();
const tab = (id: number, title: string, groupId: number) => ({
  id,
  index: id - 1,
  windowId: 1,
  active: id === 1,
  discarded: false,
  url: `https://${title.toLowerCase()}.test/`,
  title,
  groupId,
  lastAccessed: NOW - id * 1000,
});
// strip order: Alpha, then the group "work" (Beta, Gamma), then Delta
const tabs: ChromeMockOptions["tabs"] = [
  tab(1, "Alpha", -1),
  tab(2, "Beta", 7),
  tab(3, "Gamma", 7),
  tab(4, "Delta", -1),
];
const groups: ChromeMockOptions["groups"] = [{ id: 7, title: "work", color: "blue", collapsed: false, windowId: 1 }];

const mock = makeChrome({ tabs, groups, calls: [], stored: {} });
loadPage("src/pages/sidepanel/index.html", mock);
await import("../../../src/pages/sidepanel/main.ts");
await tick();
await tick();

const key = (k: string) => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true }));
const sub = () => q<HTMLElement>(document, '.tabgroup-header[data-tab-group-id="7"]');
const cursors = () => document.querySelectorAll(".cursor").length;
const cursorTitle = () => document.querySelector(".row.cursor .title")?.textContent;
const rows = () => document.querySelectorAll(".row").length;
const ticked = () => document.querySelectorAll('.row input[type="checkbox"]:checked').length;
const menu = () => byId("ctx-menu");

function toSubHeader(): void {
  window.dispatchEvent(new window.Event("blur")); // no cursor: the next arrow starts from the top
  const sort = byId<HTMLSelectElement>("sort");
  sort.value = "window";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  key("ArrowDown"); // the window header
  key("ArrowDown"); // Alpha
  key("ArrowDown");
}

test("UI - Sidepanel Keyboard - A tab-group sub-header is a cursor stop between the rows", skip, () => {
  toSubHeader();
  assert.ok(sub().classList.contains("cursor"), "after Alpha: the group line");
  assert.equal(cursors(), 1, "one cursor only");
  key("ArrowDown");
  assert.equal(cursorTitle(), "Beta", "then the group's first row");
  assert.equal(cursors(), 1);
  key("ArrowUp");
  assert.ok(sub().classList.contains("cursor"), "and back");
  key("ArrowUp");
  assert.equal(cursorTitle(), "Alpha");
});

test("UI - Sidepanel Keyboard - Left folds the cursor sub-header, Right unfolds, the cursor stays", skip, () => {
  toSubHeader();
  assert.equal(sub().getAttribute("aria-expanded"), "true");
  key("ArrowLeft");
  assert.equal(rows(), 2, "Beta and Gamma folded away");
  assert.ok(sub().classList.contains("cursor"), "the cursor survives the re-render");
  assert.equal(sub().getAttribute("aria-expanded"), "false");
  key("ArrowDown");
  assert.equal(cursorTitle(), "Delta", "a folded group is its line alone");
  key("ArrowUp");
  key("ArrowRight");
  assert.equal(rows(), 4, "unfolded");
  key("Enter");
  assert.equal(rows(), 2, "Enter toggles");
  key("Enter");
  assert.equal(rows(), 4);
});

test("UI - Sidepanel Keyboard - Space on the cursor sub-header ticks the group's tabs, again unticks", {
  skip: skip.skip || !GROUP_SELECT_ON,
}, () => {
  toSubHeader();
  key(" ");
  assert.equal(ticked(), 2, "Beta and Gamma");
  assert.ok(sub().classList.contains("cursor"), "the cursor stays");
  key(" ");
  assert.equal(ticked(), 0);
});

test("UI - Sidepanel Keyboard - Period on the cursor sub-header opens the tab group's menu", skip, () => {
  toSubHeader();
  // what a right-click on the same line opens is the reference
  sub().dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const byMouse = menu().textContent;
  assert.equal(menu().hidden, false, "the group line has a menu");
  key("Escape");
  toSubHeader();
  key(".");
  assert.equal(menu().hidden, false);
  assert.equal(menu().textContent, byMouse, "the same menu, not a row's");
});

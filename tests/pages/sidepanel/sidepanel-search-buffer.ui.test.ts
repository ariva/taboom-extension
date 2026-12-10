// The typing buffer in the booted panel with a heavy list (300+ tabs): typed text is searched
// once the keys rest, one character is not searched until Enter, and nothing typed is lost to a
// key pressed before the wait is over.
import assert from "node:assert/strict";
import { test, vi } from "vitest";
import type { ChromeMockOptions } from "../../helpers/chrome-mock.ts";
import { byId, qa } from "../../helpers/dom.ts";
import { loadPage, makeChrome, TEST_FEATURES, tick } from "../../helpers/ui.ts";

const KEY_NAV_ON = TEST_FEATURES.SIDEBAR_KEYBOARD_NAVIGATION?.enabled === true;

const NOW = Date.now();
const base = { windowId: 1, active: false, discarded: false, pinned: false, audible: false };
const tabs: ChromeMockOptions["tabs"] = [
  { ...base, id: 1, index: 0, active: true, url: "https://a.test/", title: "Mail order", lastAccessed: NOW },
  { ...base, id: 2, index: 1, url: "https://b.test/", title: "Maps", lastAccessed: NOW - 1000 },
];
for (let id = 3; id <= 300; id++) {
  tabs.push({
    ...base,
    id,
    index: id - 1,
    url: `https://x${id}.test/`,
    title: `Page ${id}`,
    lastAccessed: NOW - id * 1000,
  });
}
const calls: string[] = [];

const mock = makeChrome({ tabs, calls, stored: { ui: { sort: "recent" } } });
loadPage("src/pages/sidepanel/index.html", mock);
await import("../../../src/pages/sidepanel/main.ts");
await tick();
await tick();
vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

const search = () => byId<HTMLInputElement>("search");
const type = (value: string) => {
  search().focus();
  search().value = value;
  search().setSelectionRange(value.length, value.length);
  search().dispatchEvent(new window.InputEvent("input", { bubbles: true, inputType: "insertText" }));
};
const key = (name: string) =>
  search().dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
const shown = () => qa(document, ".row .title").map((title) => title.textContent);
const hintShown = () => !byId("search-hint").hidden;
const activated = () => calls.filter((call) => call.startsWith("tabs.update") && call.includes('"active":true'));

test("UI - Search buffer - typed text is searched after the keys rest, not per keystroke", () => {
  assert.equal(shown().length, 300);
  type("ma");
  assert.equal(shown().length, 300, "nothing searched yet");
  vi.advanceTimersByTime(100);
  type("mai");
  vi.advanceTimersByTime(149);
  assert.equal(shown().length, 300, "the next key restarted the wait");
  vi.advanceTimersByTime(1);
  assert.deepEqual(shown(), ["Mail order"]);
});

test("UI - Search buffer - one character is not searched; the hint says how, Enter searches it", () => {
  type("m");
  vi.advanceTimersByTime(1000);
  assert.equal(shown().length, 300, "back from 'mai' to one letter: the whole list");
  assert.equal(hintShown(), true);
  const before = activated().length;
  key("Enter");
  assert.deepEqual(shown(), ["Mail order", "Maps"]);
  assert.equal(hintShown(), false);
  assert.equal(activated().length, before, "that Enter searched; it opened no tab");
});

test("UI - Search buffer - Enter before the wait is over searches what was typed, then acts on it", async () => {
  type("map");
  const before = activated().length;
  key("Enter");
  assert.deepEqual(shown(), ["Maps"]);
  await vi.advanceTimersByTimeAsync(0); // the activation awaits chrome
  if (KEY_NAV_ON) {
    assert.equal(activated().length, before + 1, "the first result is opened, as without the buffer");
    assert.ok(activated().at(-1)?.startsWith("tabs.update 2 "));
  }
});

test("UI - Search buffer - Esc drops text still waiting: nothing is searched afterwards", () => {
  type("mail");
  key("Escape");
  assert.equal(search().value, "");
  vi.advanceTimersByTime(1000);
  assert.equal(shown().length, 300);
  type("m");
  assert.equal(hintShown(), true);
  key("Escape");
  assert.equal(hintShown(), false);
});

// Pure tests for the search suggestions: the token under the caret, its completion, the listed entries.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { Features, Tag } from "../../../../src/app/types.ts";
import { deriveTabs } from "../../../../src/pages/sidepanel/model/index.ts";
import {
  completeToken,
  stateSuggestions,
  tagSuggestions,
  tokenAtCaret,
  withoutToken,
} from "../../../../src/pages/sidepanel/model/search-suggest.ts";
import { stateTokens } from "../../../../src/pages/sidepanel/model/search-tokens.ts";

type Tab = chrome.tabs.Tab;

const tab = (overrides: Partial<Tab> = {}): Tab => ({
  index: 0,
  groupId: -1,
  highlighted: false,
  frozen: false,
  incognito: false,
  selected: false,
  autoDiscardable: true,
  id: 1,
  windowId: 1,
  active: false,
  discarded: false,
  pinned: false,
  audible: false,
  url: "https://example.com/x",
  title: "Example",
  lastAccessed: 0,
  ...overrides,
});
const FEATURES: Features = { SEARCH_TOKENS: { enabled: true } };
const at = (query: string, caret = query.length) => tokenAtCaret(query, caret);

test("Search suggest - the token under the caret: a :state or a #tag being typed, else nothing", () => {
  assert.deepEqual(at(":"), { kind: "state", prefix: "", negated: false, start: 0, end: 1 });
  assert.deepEqual(at("invoice :Pi"), { kind: "state", prefix: "pi", negated: false, start: 8, end: 11 });
  assert.deepEqual(at(":!s x", 3), { kind: "state", prefix: "s", negated: true, start: 0, end: 3 });
  assert.deepEqual(at(":pin report", 2), { kind: "state", prefix: "pin", negated: false, start: 0, end: 4 });
  assert.deepEqual(at("a #Wo"), { kind: "tag", prefix: "wo", negated: false, start: 2, end: 5 });
  assert.deepEqual(at("#"), { kind: "tag", prefix: "", negated: false, start: 0, end: 1 });
  assert.equal(at(""), null);
  assert.equal(at("invoice"), null);
  assert.equal(at(":pinned "), null, "after the space the token is done");
  assert.equal(at(":8080"), null, "a port is text");
  assert.equal(at("https://x"), null);
});

test("Search suggest - completing replaces the token in place and leaves the caret after one space", () => {
  assert.deepEqual(completeToken(":sno", at(":sno")!, ":snoozed"), { value: ":snoozed ", caret: 9 });
  assert.deepEqual(completeToken("a :p b", at("a :p b", 4)!, ":pinned"), { value: "a :pinned b", caret: 10 });
  assert.deepEqual(completeToken("#w  x", at("#w  x", 2)!, "#work"), { value: "#work x", caret: 6 });
  assert.equal(withoutToken("a :p b", at("a :p b", 4)!), "a  b");
});

test("Search suggest - states: the tokens the prefix starts, each with its count over the given tabs", () => {
  const tabs = [tab({ id: 1, pinned: true }), tab({ id: 2, discarded: true }), tab({ id: 3, discarded: true })];
  const derived = deriveTabs(tabs, []);
  const context = { parked: false, duplicateKeys: new Set<string>() };
  const list = (query: string) =>
    stateSuggestions(stateTokens(FEATURES), at(query)!, tabs, derived, context).map(
      (entry) => `${entry.text} ${entry.count}`,
    );
  assert.deepEqual(list(":"), [":awake 1", ":snoozed 2", ":protected 0", ":pinned 1", ":active 0"]);
  assert.deepEqual(list(":p"), [":protected 0", ":pinned 1"]);
  assert.deepEqual(list(":!p"), [":!protected 3", ":!pinned 2"]);
  assert.deepEqual(list(":zz"), []);
  assert.equal(stateSuggestions(stateTokens(FEATURES), at(":pi")!, tabs, derived, context)[0]?.label, "pinned tabs");
});

test("Search suggest - tags: the given order, narrowed by prefix, counted, off tags marked", () => {
  const tags: Tag[] = [
    { id: "w", name: "Work", color: "blue" },
    { id: "b", name: "bills due", color: "red" },
    { id: "o", name: "wold", color: "grey", disabled: true },
  ];
  const tabs = [tab({ id: 1, url: "https://a.test/" }), tab({ id: 2, url: "https://b.test/" })];
  const derived = deriveTabs(tabs, [], [], {
    tags,
    pages: [
      { url: "https://a.test/", tagIds: ["w", "b", "o"] },
      { url: "https://b.test/", tagIds: ["w"] },
    ],
  });
  assert.deepEqual(tagSuggestions(tags, at("#")!, tabs, derived), [
    { text: "#Work", label: "Work", count: 2, color: "blue" },
    { text: "#bills", label: "bills due", count: 1, color: "red" },
    { text: "#wold", label: "wold", count: 0, color: "grey", off: true },
  ]);
  assert.deepEqual(
    tagSuggestions(tags, at("#wo")!, tabs, derived).map((entry) => entry.text),
    ["#Work", "#wold"],
  );
});

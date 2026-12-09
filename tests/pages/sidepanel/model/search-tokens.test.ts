// Pure tests for the ":state" search tokens: which tokens exist, how a typed token resolves, what each keeps.
import assert from "node:assert/strict";
import { test } from "vitest";
import type { Features } from "../../../../src/app/types.ts";
import { deriveTabs, searchCandidates, splitQuery } from "../../../../src/pages/sidepanel/model/index.ts";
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

const on = { enabled: true };
const ALL_ON: Features = {
  SEARCH_TOKENS: on,
  TAB_AUDIO: on,
  TAGS: on,
  TAB_NAMES: on,
  DUPLICATES: on,
  SPLIT_VIEW: on,
  KEEP_ALIVE: on,
  TAB_GROUPS: on,
};
const names = (features: Features | undefined) => stateTokens(features).map((token) => token.name);
const parsed = (query: string, features: Features | undefined = ALL_ON) => {
  const { text, tags, states, unknown } = splitQuery(query, features);
  return { text, tags, states: states.map((state) => (state.negated ? "!" : "") + state.token.name), unknown };
};

test("Search tokens - the registry holds the tokens of the features that are on", () => {
  assert.deepEqual(names(ALL_ON), [
    "awake",
    "snoozed",
    "protected",
    "alive",
    "pinned",
    "audio",
    "muted",
    "tagged",
    "untagged",
    "named",
    "dup",
    "active",
    "grouped",
    "ungrouped",
    "split",
  ]);
  assert.deepEqual(names({ SEARCH_TOKENS: on }), ["awake", "snoozed", "protected", "pinned", "active"]);
  assert.deepEqual(names({ TAB_AUDIO: on }), ["audio"], "SEARCH_TOKENS off: the one token that shipped before it");
  assert.deepEqual(names({}), []);
  assert.deepEqual(names(undefined), []);
});

test("Search tokens - a typed token resolves to the first token it starts, as the suggestion list shows it", () => {
  assert.deepEqual(parsed(":snoozed report #wo"), { text: ["report"], tags: ["wo"], states: ["snoozed"], unknown: [] });
  assert.deepEqual(parsed(":SNO").states, ["snoozed"], "a prefix, case ignored");
  assert.deepEqual(parsed(":p").states, ["protected"], "protected is listed before pinned");
  assert.deepEqual(parsed(":pi :au").states, ["pinned", "audio"]);
  assert.deepEqual(parsed(":!pinned :!s").states, ["!pinned", "!snoozed"]);
});

test("Search tokens - a lone sigil is noise, an unknown name is reported, anything else is text", () => {
  assert.deepEqual(parsed(": :!"), { text: [], tags: [], states: [], unknown: [] });
  assert.deepEqual(parsed(":foo :!bar"), { text: [], tags: [], states: [], unknown: [":foo", ":!bar"] });
  assert.deepEqual(
    parsed(":8080 localhost:9000 https://x :a/b :pin-ned").text,
    [":8080", "localhost:9000", "https://x", ":a/b", ":pin-ned"],
    "a state token is a colon and letters, nothing else",
  );
  assert.deepEqual(parsed(":audio", { SEARCH_TOKENS: on }).unknown, [":audio"], "TAB_AUDIO off: no such token");
});

test("Search tokens - SEARCH_TOKENS off keeps the search as it was", () => {
  const legacy = { TAB_AUDIO: on };
  assert.deepEqual(parsed(":au beta", legacy), { text: ["beta"], tags: [], states: ["audio"], unknown: [] });
  assert.deepEqual(
    parsed(": :! :!au :pinned :audiox", legacy),
    { text: [":", ":!", ":!au", ":pinned", ":audiox"], tags: [], states: [], unknown: [] },
    "no negation, no other token, no unknown-token report",
  );
  assert.deepEqual(parsed(":audio", {}).text, [":audio"]);
});

test("Search tokens - each token keeps the tabs in its state, a negated one the rest", () => {
  const tags = [{ id: "t1", name: "work", color: "blue" }];
  const tabs = [
    tab({ id: 1, title: "Alpha", url: "https://alpha.test/", pinned: true, active: true, audible: true }),
    tab({ id: 2, title: "Beta", url: "https://beta.test/", discarded: true, mutedInfo: { muted: true }, groupId: 7 }),
    tab({ id: 3, title: "Gamma", url: "https://work.test/a", splitViewId: 4 }),
    tab({ id: 4, title: "Gamma copy", url: "https://work.test/a#top", windowId: 2 }),
    tab({ id: 5, title: "Delta", url: "https://kept.test/", audible: true, mutedInfo: { muted: true } }),
  ];
  const derived = deriveTabs(
    tabs,
    [{ id: "r1", type: "host", pattern: "kept.test", createdAt: 0 }],
    [{ url: "https://kept.test/", title: "Kept", minutes: 5, nextReload: 0 }],
    { tags, pages: [{ url: "https://work.test/a", tagIds: ["t1"] }] },
    false,
    Date.now(),
    [{ id: "n1", pattern: "https://kept.test/", name: "Kept page", createdAt: 0 }],
  );
  const ids = (query: string, scope = "all-windows") =>
    searchCandidates(tabs, { query, scope, currentWindowId: 1, derived, features: ALL_ON }).map((found) => found.id);
  assert.deepEqual(ids(":awake"), [1, 3, 4, 5]);
  assert.deepEqual(ids(":snoozed"), [2]);
  assert.deepEqual(ids(":protected"), [5]);
  assert.deepEqual(ids(":alive"), [5]);
  assert.deepEqual(ids(":pinned"), [1]);
  assert.deepEqual(ids(":audio"), [1, 5], "playing — a silent muted tab is :muted's");
  assert.deepEqual(ids(":muted"), [2, 5]);
  assert.deepEqual(ids(":tagged"), [3, 4]);
  assert.deepEqual(ids(":untagged"), [1, 2, 5]);
  assert.deepEqual(ids(":named"), [5]);
  assert.deepEqual(ids(":dup"), [3, 4], "the same page, fragment aside");
  assert.deepEqual(ids(":active"), [1]);
  assert.deepEqual(ids(":grouped"), [2]);
  assert.deepEqual(ids(":ungrouped"), [1, 3, 4, 5]);
  assert.deepEqual(ids(":split"), [3]);
  assert.deepEqual(ids(":!pinned"), [2, 3, 4, 5]);
  assert.deepEqual(ids(":audio :muted"), [5], "tokens AND");
  assert.deepEqual(ids(":tagged gamma #wo", "current-window"), [3], "with words, #tags and the scope");
  assert.deepEqual(ids(":foo"), [], "an unknown token finds nothing");
  assert.deepEqual(ids(":awake", "parked-windows"), [], "a parked tab is neither awake nor snoozed");
  assert.deepEqual(ids(":snoozed", "parked-windows"), []);
  assert.deepEqual(ids(":!snoozed", "parked-windows"), [1, 2, 3, 4, 5]);
});

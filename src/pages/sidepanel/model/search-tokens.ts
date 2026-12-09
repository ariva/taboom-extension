// Pure ":state" search tokens: the registry (one predicate per token, each reading what the row
// already derives) and the parser that splits a query into words, #tags and states. No DOM, no chrome.*.
import { featureEnabled, hasSound, isUnloaded } from "../../../app/core.ts";
import { duplicateKey } from "../../../app/duplicates.ts";
import { isSplit } from "../../../app/split.ts";
import { splitTagQuery } from "../../../app/tags.ts";
import type { FeatureName, Features } from "../../../app/types.ts";
import type { DerivedTab } from "./derived.ts";

type Tab = chrome.tabs.Tab;

// what a predicate needs besides the tab: computed once per search, only when a token asks
export interface StateContext {
  parked: boolean; // the Parked scope: a snapshot is neither awake nor snoozed (selectVisible agrees)
  duplicateKeys: ReadonlySet<string>; // duplicateKey of every page open more than once
}

export interface StateToken {
  name: string; // typed after the colon
  label: string; // what the suggestion list says it shows
  feature?: FeatureName; // the token exists only while this feature is on
  matches(tab: Tab, derived: DerivedTab, context: StateContext): boolean;
}

export interface StateFilter {
  token: StateToken;
  negated: boolean; // ":!pinned" — every tab the token does not keep
}

// the order is the suggestion list's, and decides which token a half-typed one means (":p" = protected)
const STATE_TOKENS: StateToken[] = [
  { name: "awake", label: "loaded tabs", matches: (tab, _derived, { parked }) => !parked && !isUnloaded(tab) },
  { name: "snoozed", label: "snoozed tabs", matches: (tab, _derived, { parked }) => !parked && isUnloaded(tab) },
  { name: "protected", label: "never snoozed", matches: (_tab, derived) => derived.protected },
  { name: "alive", label: "kept alive", feature: "KEEP_ALIVE", matches: (_tab, derived) => derived.keptAlive },
  { name: "pinned", label: "pinned tabs", matches: (tab) => tab.pinned === true },
  { name: "audio", label: "playing sound", feature: "TAB_AUDIO", matches: (tab) => tab.audible === true },
  { name: "muted", label: "muted tabs", feature: "TAB_AUDIO", matches: (tab) => tab.mutedInfo?.muted === true },
  { name: "tagged", label: "with a tag", feature: "TAGS", matches: (_tab, derived) => derived.tags.length > 0 },
  { name: "untagged", label: "without a tag", feature: "TAGS", matches: (_tab, derived) => derived.tags.length === 0 },
  {
    name: "named",
    label: "with a custom name",
    feature: "TAB_NAMES",
    matches: (_tab, derived) => derived.name !== undefined,
  },
  {
    name: "dup",
    label: "open more than once",
    feature: "DUPLICATES",
    matches: (tab, _derived, { duplicateKeys }) => duplicateKeys.has(duplicateKey(tab.url)),
  },
  { name: "active", label: "the active tab of a window", matches: (tab) => tab.active === true },
  // groupId is absent on a tab without the tabGroups API (and reads -1 outside a group)
  { name: "grouped", label: "in a tab group", feature: "TAB_GROUPS", matches: (tab) => (tab.groupId ?? -1) !== -1 },
  {
    name: "ungrouped",
    label: "outside tab groups",
    feature: "TAB_GROUPS",
    matches: (tab) => (tab.groupId ?? -1) === -1,
  },
  { name: "split", label: "in a split view", feature: "SPLIT_VIEW", matches: (tab) => isSplit(tab) },
];

// ":audio" as it shipped before SEARCH_TOKENS: playing or muted, like the 🔊 chip
const LEGACY_AUDIO: StateToken = { name: "audio", label: "", matches: (tab) => hasSound(tab) };

export function searchTokensOn(features: Features | undefined): boolean {
  return features !== undefined && featureEnabled(features, "SEARCH_TOKENS");
}

// the tokens this build offers, in list order
export function stateTokens(features: Features | undefined): StateToken[] {
  if (!features) {
    return [];
  }
  if (!searchTokensOn(features)) {
    return featureEnabled(features, "TAB_AUDIO") ? [LEGACY_AUDIO] : [];
  }
  return STATE_TOKENS.filter((token) => token.feature === undefined || featureEnabled(features, token.feature));
}

// a colon, an optional "!", letters — so ":8080", "host:9000" and "https://…" stay plain text
export const STATE_SHAPE = /^:(!?)([a-z]*)$/;

// the pages open more than once among these tabs
export function duplicateKeysOf(tabs: readonly Pick<Tab, "url">[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const tab of tabs) {
    const key = duplicateKey(tab.url);
    if (key !== "" && seen.has(key)) {
      twice.add(key);
    }
    seen.add(key);
  }
  return twice;
}

// The search as its parts: words, #tag tokens and :state tokens. A half-typed state means the
// first token it starts — the one the suggestion list highlights and Enter completes — so the
// list narrows while the word is still being typed. A name no token starts is `unknown`: it finds
// nothing and the empty list says why (as text, ":pro" would match "https://pro…" while typed).
// SEARCH_TOKENS off: only ":audio" exists, from two characters on, and everything else is text.
export function splitQuery(
  query: string,
  features: Features | undefined,
): { text: string[]; tags: string[]; states: StateFilter[]; unknown: string[] } {
  const { text: words, tags } = splitTagQuery(query);
  const tokens = stateTokens(features);
  const strict = searchTokensOn(features);
  const text: string[] = [];
  const states: StateFilter[] = [];
  const unknown: string[] = [];
  for (const word of words) {
    const shape = tokens.length > 0 ? STATE_SHAPE.exec(word) : null;
    const prefix = shape?.[2] ?? "";
    const negated = shape?.[1] === "!";
    const legacyText = !strict && (negated || prefix.length < 1);
    if (!shape || legacyText) {
      text.push(word);
      continue;
    }
    const token = tokens.find((candidate) => candidate.name.startsWith(prefix));
    if (strict && prefix === "") {
      continue; // a lone ":" is noise while typing, like a lone "#"
    }
    if (token) {
      states.push({ token, negated });
    } else if (strict) {
      unknown.push(word);
    } else {
      text.push(word);
    }
  }
  return { text, tags, states, unknown };
}

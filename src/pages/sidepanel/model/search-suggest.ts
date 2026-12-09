// Pure search suggestions: the :state or #tag token under the caret, the entries the list under the
// search box offers for it, and the query after one is picked. No DOM, no chrome.*.
import type { Tag } from "../../../app/types.ts";
import type { DerivedTabs } from "./derived.ts";
import { STATE_SHAPE, type StateContext, type StateToken } from "./search-tokens.ts";

type Tab = chrome.tabs.Tab;

export interface CaretToken {
  kind: "state" | "tag";
  prefix: string; // what is typed after the sigil (and the "!"), lowercased
  negated: boolean; // ":!…"
  start: number; // the token's span in the query, [start, end)
  end: number;
}

export interface Suggestion {
  text: string; // what completing writes: ":snoozed", "#work"
  label: string;
  count: number; // tabs the token would keep
  color?: string; // a tag's color name
  off?: boolean; // a disabled tag: listed struck through, finds nothing
}

// the whitespace-delimited word the caret is in or right after, when it is a token being typed
export function tokenAtCaret(query: string, caret: number): CaretToken | null {
  const start = query.slice(0, caret).search(/\S*$/);
  const tail = query.slice(caret).search(/\s/);
  const end = tail === -1 ? query.length : caret + tail;
  const word = query.slice(start, end).toLocaleLowerCase();
  if (word.startsWith("#")) {
    return { kind: "tag", prefix: word.slice(1), negated: false, start, end };
  }
  const shape = STATE_SHAPE.exec(word);
  return shape ? { kind: "state", prefix: shape[2] ?? "", negated: shape[1] === "!", start, end } : null;
}

// the query the counts are taken over: everything but the token being typed
export function withoutToken(query: string, at: CaretToken): string {
  return query.slice(0, at.start) + query.slice(at.end);
}

// the picked entry in the token's place, one space after it, the caret behind that space
export function completeToken(query: string, at: CaretToken, text: string): { value: string; caret: number } {
  const head = `${query.slice(0, at.start)}${text} `;
  return { value: head + query.slice(at.end).trimStart(), caret: head.length };
}

export function stateSuggestions(
  tokens: StateToken[],
  at: CaretToken,
  tabs: Tab[],
  derived: DerivedTabs,
  context: StateContext,
): Suggestion[] {
  return tokens
    .filter((token) => token.name.startsWith(at.prefix))
    .map((token) => ({
      text: `:${at.negated ? "!" : ""}${token.name}`,
      label: token.label,
      // derived.get()!: built from these same tabs
      count: tabs.filter((tab) => token.matches(tab, derived.get(tab.id)!, context) !== at.negated).length,
    }));
}

// `tags` in the order the pickers show them (orderedTags). A name with a space completes to its
// first word: "#bills due" would read as the tag token "#bills" and the word "due" anyway
export function tagSuggestions(tags: Tag[], at: CaretToken, tabs: Tab[], derived: DerivedTabs): Suggestion[] {
  return tags
    .filter((tag) => tag.name.toLocaleLowerCase().startsWith(at.prefix))
    .map((tag) => ({
      text: `#${tag.name.split(/\s/)[0] ?? ""}`,
      label: tag.name,
      // derived.get()!: built from these same tabs; a disabled tag is in no tab's live tags
      count: tabs.filter((tab) => derived.get(tab.id)!.tags.some((live) => live.id === tag.id)).length,
      color: tag.color,
      ...(tag.disabled ? { off: true } : {}),
    }));
}

// SEARCH_TOKENS: the suggestion list under the search box (#search-pop). It opens while the word at
// the caret is a :state or a #tag token, lists what the token can become with live counts, and
// takes ↓ ↑ Tab Enter Esc from the box while it is open — the focus never leaves the box.
import { orderedTags, tagColorHex } from "../../../app/tags.ts";
import { closest, getElementById } from "../../../lib/dom.ts";
import { searchInput } from "../foundation/elements.ts";
import { parkedScope, state } from "../foundation/state.ts";
import { duplicateKeysOf, highlightRanges, searchCandidates, searchTokensOn, stateTokens } from "../model/index.ts";
import { setTextWithMarks } from "../render/row.ts";
import {
  type CaretToken,
  completeToken,
  type Suggestion,
  stateSuggestions,
  tagSuggestions,
  tokenAtCaret,
  withoutToken,
} from "../model/search-suggest.ts";
import { setQuery } from "./toolbar-events.ts";

const pop = getElementById("search-pop");
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

// what is listed right now; empty = closed
let entries: Suggestion[] = [];
let token: CaretToken | null = null;
let highlighted = 0;
// Esc closed the list: it stays closed until the text changes, so the second Esc clears the search
let dismissed = false;

export function isSearchSuggestOpen(): boolean {
  return entries.length > 0;
}

// under the search box, as wide as it at least — call after the show: a hidden popover has no width
// (the remembered-searches list, search-history.ts, sits in the same place)
export function placeUnderSearch(list: HTMLElement): void {
  const anchor = (closest(searchInput, ".search-box") ?? searchInput).getBoundingClientRect();
  list.style.top = `${anchor.bottom + 4}px`;
  list.style.left = `${Math.max(4, Math.min(anchor.left, window.innerWidth - list.offsetWidth - 4))}px`;
  list.style.minWidth = `${anchor.width}px`;
}

function close(): void {
  if (!isSearchSuggestOpen()) {
    return;
  }
  entries = [];
  token = null;
  pop.textContent = "";
  pop.hidePopover?.();
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
}

function suggestionsFor(at: CaretToken): Suggestion[] {
  // counted over what the rest of the query leaves, like the chips' counts
  const counted = searchCandidates(state.allTabs, { ...state, query: withoutToken(searchInput.value, at) });
  if (at.kind === "tag") {
    const tags = orderedTags(state.tags, state.tagPages, state.ui, state.showDisabledInPanel);
    return tagSuggestions(tags, at, counted, state.derived);
  }
  const context = { parked: parkedScope(), duplicateKeys: duplicateKeysOf(state.allTabs) };
  return stateSuggestions(stateTokens(state.features), at, counted, state.derived, context);
}

function markHighlighted(): void {
  for (const [index, item] of [...pop.children].entries()) {
    item.setAttribute("aria-selected", String(index === highlighted));
  }
  searchInput.setAttribute("aria-activedescendant", `search-suggest-${highlighted}`);
  pop.children[highlighted]?.scrollIntoView?.({ block: "nearest" });
}

function fill(typed: string): void {
  pop.textContent = "";
  for (const [index, entry] of entries.entries()) {
    const item = document.createElement("div");
    item.className = entry.off ? "search-suggest off" : "search-suggest";
    item.id = `search-suggest-${index}`;
    item.setAttribute("role", "option");
    item.dataset.index = String(index);
    if (entry.color !== undefined) {
      const dot = document.createElement("span");
      dot.className = "win-dot";
      dot.style.background = tagColorHex(entry.color);
      item.append(dot);
    }
    const text = document.createElement("span");
    text.className = "suggest-text";
    // the typed part of the entry is marked, like a match in a row
    setTextWithMarks(text, entry.text, typed.length > 1 ? highlightRanges(entry.text, [typed]) : undefined);
    const label = document.createElement("span");
    label.className = "suggest-label";
    // a tag whose name is the token itself says it once
    label.textContent = entry.text.slice(1) === entry.label ? "" : entry.label;
    const count = document.createElement("span");
    count.className = "suggest-count";
    count.textContent = String(entry.count);
    item.append(text, label, count);
    pop.append(item);
  }
  markHighlighted();
}

function update(): void {
  const at = dismissed ? null : tokenAtCaret(searchInput.value, searchInput.selectionStart ?? searchInput.value.length);
  const found = at ? suggestionsFor(at) : [];
  const typed = at ? searchInput.value.slice(at.start, at.end).toLocaleLowerCase() : "";
  // the one entry left is what is typed already: nothing to pick, and ↓ / Enter belong to the list again
  const nothingToComplete = found.length === 1 && found[0]?.text.toLocaleLowerCase() === typed;
  if (!at || found.length === 0 || nothingToComplete) {
    close();
    return;
  }
  const wasOpen = isSearchSuggestOpen();
  entries = found;
  token = at;
  highlighted = 0;
  fill(typed);
  if (!wasOpen) {
    pop.showPopover?.(); // a second show while open would throw
    searchInput.setAttribute("aria-expanded", "true");
  }
  placeUnderSearch(pop);
}

function pick(index: number): void {
  const entry = entries[index];
  if (!entry || !token) {
    return;
  }
  const { value, caret } = completeToken(searchInput.value, token, entry.text);
  searchInput.value = value;
  searchInput.setSelectionRange(caret, caret);
  setQuery(value);
  update(); // the caret is behind the space: closes, or opens for a token that follows
}

export function initSearchSuggest(): void {
  if (!searchTokensOn(state.features)) {
    return;
  }
  searchInput.placeholder = "Search tabs…  ( / ,  : filters )";
  searchInput.setAttribute("role", "combobox");
  searchInput.setAttribute("aria-autocomplete", "list");
  searchInput.setAttribute("aria-controls", "search-pop");
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.addEventListener("input", () => {
    dismissed = false;
    update();
  });
  // the caret moved into or out of a token without the text changing
  searchInput.addEventListener("click", update);
  searchInput.addEventListener("keyup", (event) => {
    if (CARET_KEYS.has(event.key)) {
      update();
    }
  });
  searchInput.addEventListener("blur", close);
  // on the box itself, so the key is taken before the document's handlers (keyboard-nav.ts) see it:
  // while the list is open the arrows move its highlight, not the tab list's cursor, and Esc closes
  // it instead of clearing the search (preventDefault: Chrome's own Esc empties a type=search box)
  searchInput.addEventListener("keydown", (event) => {
    if (!isSearchSuggestOpen() || event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const completes = event.key === "Enter" || (event.key === "Tab" && !event.shiftKey);
    if (step !== 0) {
      highlighted = (highlighted + step + entries.length) % entries.length;
      markHighlighted();
    } else if (completes) {
      pick(highlighted);
    } else if (event.key === "Escape") {
      dismissed = true;
      close();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  // a press on an entry must not take the focus out of the box (the blur would close the list first)
  pop.addEventListener("pointerdown", (event) => event.preventDefault());
  pop.addEventListener("mousedown", (event) => event.preventDefault());
  pop.addEventListener("click", (event) => {
    const item = closest(event.target, ".search-suggest");
    if (item) {
      pick(Number(item.dataset.index));
    }
  });
}

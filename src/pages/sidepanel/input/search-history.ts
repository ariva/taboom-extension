// SEARCH_HISTORY: the searches the panel remembers (storage.local.searchHistory). A search is
// recorded when the box loses the focus; while typing, the newest one starting with the typed text
// is offered behind the caret (selected, so the next key replaces it) and the matching ones are
// listed under the box (#search-history-pop), the first one highlighted — the list works like the
// :token one (search-suggest.ts): ↓ ↑ move, Enter or Tab searches the highlighted entry, Esc closes
// the list. The offered tail is not part of the search until it is accepted: what filters, what the
// other panels get, what is recorded stays the typed text (typedQuery(): in a heavy list the search
// itself follows it a moment later, toolbar-events.ts).
import { featureEnabled } from "../../../app/core.ts";
import {
  inlineCompletion,
  matchingSearches,
  rememberSearch,
  removeSearch,
  SEARCH_HISTORY_DEFAULT,
} from "../../../app/search-history.ts";
import { editSearchHistory, localStore } from "../../../app/storage.ts";
import { closest, getElementById } from "../../../lib/dom.ts";
import { searchInput } from "../foundation/elements.ts";
import { state } from "../foundation/state.ts";
import { highlightRanges } from "../model/index.ts";
import { setTextWithMarks } from "../render/row.ts";
import { isSearchSuggestOpen, placeUnderSearch } from "./search-suggest.ts";
import { flushTyped, setQuery, typedQuery } from "./toolbar-events.ts";

const pop = getElementById("search-history-pop");
// right of the box: shows / hides the list with the mouse; dead while nothing is remembered
const button = getElementById<HTMLButtonElement>("search-history-btn");

// this page's copy of the stored list: read at boot, replaced by every write here or elsewhere
let history: string[] = [];
// what is listed right now; empty = closed. highlighted runs over the entries and one more stop
// after them: the forget-all row
let entries: string[] = [];
let highlighted = 0;

function syncButton(): void {
  const listed = entries.length > 0;
  button.disabled = history.length === 0 || limit() <= 0;
  button.classList.toggle("open", listed);
  button.setAttribute("aria-expanded", String(listed));
}

function setHistory(list: string[]): void {
  history = list;
  syncButton();
}

function limit(): number {
  return state.ui.searchHistoryLimit ?? SEARCH_HISTORY_DEFAULT;
}

function write(edit: (list: string[]) => string[] | undefined): void {
  void editSearchHistory((list) => {
    const next = edit(list);
    setHistory(next ?? list); // the write's own echo may come late (or, for an unchanged list, never)
    return next;
  });
}

// the completion offered behind the caret: the box holds more than the query, and that rest is selected
function tailOffered(): boolean {
  const { value, selectionStart, selectionEnd } = searchInput;
  const longer = value.length > typedQuery().length && value.startsWith(typedQuery());
  return longer && selectionStart === typedQuery().length && selectionEnd === value.length;
}

function close(): void {
  if (entries.length === 0) {
    return;
  }
  entries = [];
  pop.textContent = "";
  pop.hidePopover?.();
  syncButton();
}

function markHighlighted(): void {
  for (const [index, item] of [...pop.children].entries()) {
    item.setAttribute("aria-selected", String(index === highlighted)); // the forget-all row is the last child
  }
  pop.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
}

// the box back to the search that filters: a tail that was offered and not accepted goes
function dropTail(): void {
  if (tailOffered()) {
    searchInput.value = typedQuery();
  }
}

// `whole`: asked for by the button — when nothing remembered matches the text, everything is listed
// instead of nothing
function open(whole = false): void {
  const matching = limit() > 0 && !isSearchSuggestOpen() ? matchingSearches(history, typedQuery()) : [];
  const found = whole && matching.length === 0 && limit() > 0 ? matchingSearches(history, "") : matching;
  if (found.length === 0) {
    close();
    return;
  }
  const wasOpen = entries.length > 0;
  entries = found;
  highlighted = 0;
  pop.textContent = "";
  const typed = typedQuery().trim().toLocaleLowerCase();
  for (const [index, entry] of entries.entries()) {
    const item = document.createElement("div");
    item.className = "search-suggest";
    item.setAttribute("role", "option");
    item.dataset.index = String(index);
    const text = document.createElement("span");
    text.className = "suggest-text";
    setTextWithMarks(text, entry, typed === "" ? undefined : highlightRanges(entry, [typed]));
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "history-forget";
    forget.tabIndex = -1; // the focus stays in the box
    forget.title = "Forget this search";
    forget.setAttribute("aria-label", `Forget the search ${entry}`);
    forget.textContent = "✕";
    item.append(text, forget);
    pop.append(item);
  }
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "history-clear";
  clear.setAttribute("role", "option");
  clear.tabIndex = -1;
  clear.textContent = "Forget all searches";
  pop.append(clear);
  markHighlighted();
  if (!wasOpen) {
    pop.showPopover?.(); // a second show while open would throw
  }
  placeUnderSearch(pop);
  syncButton();
}

function forgetAll(): void {
  write((list) => (list.length > 0 ? [] : undefined));
  close();
  dropTail();
}

function pick(entry: string): void {
  searchInput.value = entry;
  searchInput.setSelectionRange(entry.length, entry.length);
  setQuery(entry);
  close();
}

// what is shown becomes the search: the offered tail is accepted
function acceptTail(): void {
  const { value } = searchInput;
  searchInput.setSelectionRange(value.length, value.length);
  setQuery(value);
  open();
}

function onInput(event: Event): void {
  if (limit() <= 0) {
    close();
    return;
  }
  // `as`: an "input" event on a text field is an InputEvent (a script-made plain Event has no inputType)
  const typing = (event as Partial<InputEvent>).inputType?.startsWith("insert") === true;
  const atEnd = searchInput.selectionStart === searchInput.value.length;
  // never while deleting (Backspace must not bring the tail back), mid-word, or under a :token list
  const offers = typing && !(event as Partial<InputEvent>).isComposing && atEnd && !isSearchSuggestOpen();
  const tail = offers ? inlineCompletion(history, typedQuery()) : undefined;
  if (tail !== undefined) {
    searchInput.value = typedQuery() + tail;
    searchInput.setSelectionRange(typedQuery().length, searchInput.value.length);
  }
  if (typedQuery() === "") {
    close(); // emptied by typing: the whole list is for a click or Alt+↓, not for every Backspace
  } else {
    open();
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey) {
    return;
  }
  if (tailOffered() && (event.key === "ArrowLeft" || event.key === "Home")) {
    // the caret walks back into the text, which keeps the tail as typed text (as an address bar does):
    // the search follows what the box shows; the key itself stays the box's
    setQuery(searchInput.value);
    return;
  }
  const listed = entries.length > 0;
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  const tab = event.key === "Tab" && !event.shiftKey;
  const toEnd = event.key === "ArrowRight" || event.key === "End";
  if (!event.altKey && tailOffered() && (toEnd || (tab && !listed))) {
    acceptTail();
  } else if (listed && step !== 0) {
    dropTail(); // the tail is the first entry's: it would sit in the box under another highlight
    const stops = entries.length + 1; // the forget-all row after the last entry
    highlighted = (highlighted + step + stops) % stops;
    markHighlighted();
  } else if (event.altKey && step === 1) {
    open(); // the whole list for an empty box, from the keyboard
    if (entries.length === 0) {
      return;
    }
  } else if (listed && highlighted === entries.length && event.key === "Enter") {
    forgetAll(); // the row after the entries — Enter only: Tab is too easy a key for forgetting everything
  } else if (listed && highlighted < entries.length && (event.key === "Enter" || tab)) {
    pick(entries[highlighted] ?? "");
  } else if (listed && event.key === "Escape") {
    close(); // the list only: the next Esc clears the search
    dropTail();
  } else {
    return;
  }
  // taken here, on the box: the document's handlers (keyboard-nav.ts) never see the key
  event.preventDefault();
  event.stopPropagation();
}

function onBlur(): void {
  close();
  dropTail(); // never accepted
  if (limit() > 0) {
    const max = limit();
    flushTyped(); // text still waiting is the search being left
    write((list) => rememberSearch(list, state.query, max));
  }
}

export function initSearchHistory(): void {
  if (!featureEnabled(state.features, "SEARCH_HISTORY")) {
    return;
  }
  button.hidden = false;
  localStore.get("searchHistory").then(({ searchHistory = [] }) => setHistory(searchHistory));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.searchHistory) {
      // StorageChange values are `unknown`; the key is only ever written as a string[]
      setHistory((changes.searchHistory.newValue as string[] | undefined) ?? []);
      if (entries.length > 0) {
        open(); // another panel recorded or forgot one: the open list follows
      }
    }
  });
  searchInput.addEventListener("input", onInput);
  searchInput.addEventListener("keydown", onKeydown);
  searchInput.addEventListener("blur", onBlur);
  // a click into the box: the empty one shows every remembered search; with a tail offered the
  // click moved the caret, which accepts what is shown
  searchInput.addEventListener("click", () => {
    if (searchInput.value !== typedQuery()) {
      setQuery(searchInput.value);
    }
    if (searchInput.value === "") {
      open();
    }
  });
  // a press in the list or on the button must not take the focus out of the box (the blur would
  // close the list first, and the button's click would open it again)
  for (const element of [pop, button]) {
    element.addEventListener("pointerdown", (event) => event.preventDefault());
    element.addEventListener("mousedown", (event) => event.preventDefault());
  }
  button.addEventListener("click", () => {
    if (entries.length > 0) {
      close();
      dropTail();
      return;
    }
    searchInput.focus(); // the list's keys are taken on the box
    open(true);
  });
  pop.addEventListener("click", (event) => {
    const item = closest(event.target, ".search-suggest");
    const entry = entries[Number(item?.dataset.index)];
    if (closest(event.target, ".history-clear")) {
      forgetAll();
    } else if (entry !== undefined && closest(event.target, ".history-forget")) {
      setHistory(removeSearch(history, entry) ?? history); // at once: the list is redrawn before the write lands
      write((list) => removeSearch(list, entry));
      open();
    } else if (entry !== undefined) {
      pick(entry);
    }
  });
}

// The remembered searches of the side panel (storage.local.searchHistory, newest first): what is
// recorded, how the list is capped, and what the search box offers from it. Pure — no DOM, no chrome.*.

export const SEARCH_HISTORY_DEFAULT = 100;
export const SEARCH_HISTORY_MAX = 1000;
// how many the list under the search box shows at once: a dropdown to pick from, not the archive
export const SEARCH_HISTORY_SHOWN = 10;

// the Settings field's raw value → the stored limit; 0 = remember nothing
export function clampSearchHistoryLimit(value: unknown): number {
  const text = String(value ?? "").trim();
  const limit = Math.trunc(Number(text));
  if (text === "" || Number.isNaN(limit)) {
    return SEARCH_HISTORY_DEFAULT;
  }
  return Math.min(SEARCH_HISTORY_MAX, Math.max(0, limit));
}

const same = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();

// The search on top, once (case ignored — the newer spelling stays), the list cut to the limit.
// undefined when nothing changes: no text, no memory, or the search is on top already
export function rememberSearch(list: string[], text: string, limit: number): string[] | undefined {
  const search = text.trim();
  if (search === "" || limit <= 0 || list[0] === search) {
    return undefined;
  }
  return [search, ...list.filter((entry) => !same(entry, search))].slice(0, limit);
}

// the limit got smaller (0: the memory is switched off — nothing is kept)
export function trimSearches(list: string[], limit: number): string[] | undefined {
  return list.length > limit ? list.slice(0, Math.max(0, limit)) : undefined;
}

export function removeSearch(list: string[], text: string): string[] | undefined {
  const next = list.filter((entry) => entry !== text);
  return next.length === list.length ? undefined : next;
}

// what the list under the search box offers: the entries starting with the typed text, then the
// ones holding it elsewhere, each group newest first — without the text that is typed already,
// and no more than SEARCH_HISTORY_SHOWN of them (typing more letters reaches the older ones)
export function matchingSearches(list: string[], typed: string): string[] {
  const text = typed.trim().toLocaleLowerCase();
  if (text === "") {
    return list.slice(0, SEARCH_HISTORY_SHOWN);
  }
  const others = list.filter((entry) => entry.toLocaleLowerCase() !== text);
  const starting = others.filter((entry) => entry.toLocaleLowerCase().startsWith(text));
  const holding = others.filter((entry) => !starting.includes(entry) && entry.toLocaleLowerCase().includes(text));
  return [...starting, ...holding].slice(0, SEARCH_HISTORY_SHOWN);
}

// what the box adds behind the caret while typing: the rest of the newest entry that starts
// with the typed text (the typed letters keep their case)
export function inlineCompletion(list: string[], typed: string): string | undefined {
  if (typed === "") {
    return undefined;
  }
  const lower = typed.toLocaleLowerCase();
  const entry = list.find(
    (candidate) => candidate.length > typed.length && candidate.toLocaleLowerCase().startsWith(lower),
  );
  return entry?.slice(typed.length);
}

// The typing buffer's rules (toolbar-events.ts): a list this long is not searched and redrawn per
// keystroke. Both numbers are judgment, not measurement: one redraw of 1100 rows took 190 ms.
export const HEAVY_TAB_COUNT = 300;
export const TYPING_BUFFER_MS = 150;

export function searchIsHeavy(tabCount: number): boolean {
  return tabCount >= HEAVY_TAB_COUNT;
}

// one character matches most of a long list: searching it is a full redraw that tells nothing
// (Enter asks for it anyway). By code point, so an emoji or a surrogate pair is one.
export function tooShortToSearch(query: string, tabCount: number): boolean {
  return searchIsHeavy(tabCount) && [...query.trim()].length === 1;
}

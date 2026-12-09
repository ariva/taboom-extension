// Pure row-level view models: what one tab row shows (badges, highlights, favicon, dot),
// the bulk-selection summary and the empty-list message. No DOM, no chrome.*.
import { formatAge, isSupportedUrl } from "../../../app/core.ts";
import { formatTimeLeft } from "../../../app/expiry.ts";
import { type TagOrigin, tagColorHex, tagMatches, usesDarkText } from "../../../app/tags.ts";
import type { Tag } from "../../../app/types.ts";
import { isUnloaded } from "../../../app/core.ts";
import { isSplit, type SplitEdge } from "../../../app/split.ts";
import type { DerivedTabs, TabId } from "./derived.ts";
import { highlightRanges } from "./search.ts";
import type { HighlightRange } from "./search.ts";

type Tab = chrome.tabs.Tab;

// a tag badge carries its fill color as the third element (kind "tag", "tag dark" on the
// light fills, "+ hit" while a search token matches it) and, when it is the one pill that cannot
// fit whole, the width it may take (px; the CSS ellipsizes it)
export type Badge = [label: string, kind: string, color?: string, maxWidth?: number];

export interface TipTag {
  name: string; // the pill label: glyph-prefixed when the tag comes from a domain or pattern entry
  color: string; // hex
  dark: boolean; // dark text on the light fills
  off?: true; // a disabled tag or a switched-off entry's: struck through
}

// the glyph before a pill's name says the tag is not the page's own: ⌂ a domain entry, ✱ a
// pattern — part of the label, so the fit measures what is drawn
export const ORIGIN_GLYPH: Record<TagOrigin, string> = { page: "", domain: "⌂ ", pattern: "✱ " };

export function tagLabel(tag: Tag, origins: ReadonlyMap<string, TagOrigin>): string {
  return `${ORIGIN_GLYPH[origins.get(tag.id) ?? "page"]}${tag.name}`;
}

export interface RowContext {
  index: number;
  cursor: number;
  now: number;
  currentWindowId: number | null;
  derived: DerivedTabs;
  selected: ReadonlySet<TabId>;
  dotColors: Map<number, string>;
  indexes: Map<number, number>;
  queryTokens?: string[];
  tagTokens?: string[]; // the #tokens of the search (splitTagQuery) — they light up matching badges
  fuzzy?: boolean;
  parked?: boolean; // the row is a parked snapshot, not a live tab
  fit?: PillFit; // the meta line's measured room for tag pills (absent: happy-dom / first paint)
  splitEdges?: Map<number, SplitEdge>; // where a split's rows sit in the visible order (splitPairEdges)
  muteControl?: boolean; // TAB_AUDIO: the row's sound icon is a mute toggle and shows 🔇 on a muted tab
}

// what fitTagPills needs from the DOM (render/meta-fit.ts measures it): the row's line from the
// meta's left edge to the actions' right edge, and text widths in the badge font; the CSS
// paddings, gaps and buttons are rem, hence `rem`
export interface PillFit {
  line: number; // px
  rem: number; // px per rem
  textWidth: (label: string) => number; // px, in the badge font
}

export interface RowViewModel {
  classes: string[];
  viewTransitionName: string;
  checked: boolean;
  favicon: { pageUrl: string } | { letter: string }; // no cached favicon for unsupported URLs — host initial instead
  title: string;
  titleRanges: HighlightRange[];
  host: string;
  hostRanges: HighlightRange[];
  age: string | null;
  audio: boolean; // the sound icon right after the host on the meta line: 🔊 playing, 🔇 muted
  muted: boolean; // TAB_AUDIO: the icon reads 🔇 — shown on a silent muted tab too, as the way to unmute it
  muteControl: boolean; // TAB_AUDIO: a click on the icon mutes / unmutes
  badges: Badge[];
  tip: string; // hover tip text: the url ("" for a url-less tab)
  tipBadges: Badge[]; // the tip's states line: the row's plain badges, same colors (no tags, no "url match")
  tipTags: TipTag[]; // the tip's own "Tags:" line, colored like the badges
  canSnooze: boolean;
  protected: boolean;
  protectLabel: string;
  dot: { color: string | undefined; title: string } | null;
}

export interface BulkSummary {
  hidden: boolean;
  text: string;
  allChecked: boolean;
  indeterminate: boolean;
  selectAllTitle: string;
}

const FALLBACK_PILLS = 3; // with no measured line: three pills, then "+N"
// CSS of the meta line, in rem: its gap, the two badge paddings, the host's floor, the cap on one
// pill; the row's action buttons (their width, their gap, the row gap before them) sit on the
// same line and differ per row (snooze-able or not, parked = none)
const META_GAP = 0.375;
const BADGE_PAD = 0.625;
const PILL_PAD = 0.75;
const HOST_FLOOR = 6;
const PILL_CAP = 7; // .badge.tag max-width: calc(100% - 7rem)
const PILL_MIN = 2; // a cut-short pill never narrower than this
const BUTTON = 1.5;
const BUTTON_GAP = 0.125;
const ROW_GAP = 0.375;
const TEXT_SCALE = 0.85 / 0.77; // the host and age are set in the meta's font, badges in a smaller one

export function badges(
  tab: Pick<Tab, "discarded" | "status" | "pinned" | "audible" | "splitViewId">,
  isProtectedTab: boolean | "off" | "temporary",
  isKeptAliveTab: boolean | "paused" | "temporary" = false,
  tags: Tag[] = [],
  hitTagIds: ReadonlySet<string> = new Set(),
  origins: ReadonlyMap<string, TagOrigin> = new Map(),
  offTags: Tag[] = [], // disabled tags / off entries the panel shows struck through, after the live pills
): Badge[] {
  const list: Badge[] = [];
  if (isUnloaded(tab)) {
    list.push(["snoozed", "warn"]);
  }
  // a temporary rule / mark says so in the badge (the hover tip adds the time left); a disabled
  // rule or a paused mark is struck through
  if (isProtectedTab) {
    list.push([
      isProtectedTab === "temporary" ? "temporary protected" : "protected",
      isProtectedTab === "off" ? "ok off" : "ok",
    ]);
  }
  if (isKeptAliveTab) {
    // same colour as protected: both mean "auto-snooze leaves this alone"
    const label = isKeptAliveTab === "temporary" ? "temporary keep alive" : "kept alive";
    list.push([label, isKeptAliveTab === "paused" ? "ok off" : "ok"]);
  }
  if (tab.pinned) {
    list.push(["pinned", ""]);
  }
  // one pill per tag, search hits first (so a hit never hides behind the "+N" that fitTagPills
  // folds the overflow into); the hover tip lists them all
  const shown = [...tags.filter((tag) => hitTagIds.has(tag.id)), ...tags.filter((tag) => !hitTagIds.has(tag.id))];
  for (const tag of shown) {
    // solid fill in the tag's color: tinted pastels of nine colors look alike
    const origin = origins.get(tag.id) ?? "page";
    const kind = [
      "tag",
      ...(usesDarkText(tag.color) ? ["dark"] : []),
      ...(hitTagIds.has(tag.id) ? ["hit"] : []),
      ...(origin === "page" ? [] : [origin]),
    ];
    list.push([tagLabel(tag, origins), kind.join(" "), tagColorHex(tag.color)]);
  }
  // off pills: no search ring (the tag is not a tag here), no origin glyph (origins come from live entries)
  for (const tag of offTags) {
    list.push([
      tag.name,
      ["tag", ...(usesDarkText(tag.color) ? ["dark"] : []), "off"].join(" "),
      tagColorHex(tag.color),
    ]);
  }
  if (isSplit(tab)) {
    list.push(["split", ""]); // one half of a Chrome split view
  }
  return list;
}

const isPill = ([, kind]: Badge): boolean => kind === "tag" || kind.startsWith("tag ");

// Keep the pills that fit on the meta line beside the host (its floor), the age and the plain
// badges, fold the rest into "+N" — the first pill always stays, cut to the room left when even
// it does not fit whole. The widths mirror the CSS (gap, paddings) so the host, the flexible
// item, absorbs the rounding.
export function fitTagPills(
  list: Badge[],
  age: string | null,
  host: string,
  buttons: number,
  fit: PillFit | undefined,
): Badge[] {
  const first = list.findIndex(isPill);
  if (first < 0) {
    return list;
  }
  const pills = list.filter(isPill);
  const before = list.slice(0, first);
  const after = list.slice(first + pills.length);
  const trimmed = (count: number, shown = pills.slice(0, count)): Badge[] => {
    const rest = pills.length - count;
    return [...before, ...shown, ...(rest > 0 ? [[`+${rest}`, "tag-more"] satisfies Badge] : []), ...after];
  };
  if (!fit) {
    return trimmed(Math.min(pills.length, FALLBACK_PILLS));
  }
  const { line, rem, textWidth } = fit;
  const available = line - (buttons > 0 ? (buttons * BUTTON + (buttons - 1) * BUTTON_GAP + ROW_GAP) * rem : 0);
  const plainWidth = ([label]: Badge): number => textWidth(label) + BADGE_PAD * rem;
  // a pill is drawn in capitals (.badge.tag's text-transform), wider than the name as typed
  const pillWidth = (pill: Badge, index: number): number =>
    Math.min(textWidth(pill[0].toUpperCase()) + PILL_PAD * rem, index === 0 ? available - PILL_CAP * rem : Infinity);
  const fixedItems = [...before, ...after].map(plainWidth);
  if (age) {
    fixedItems.push(textWidth(age) * TEXT_SCALE);
  }
  const hostWidth = Math.min(textWidth(host) * TEXT_SCALE, HOST_FLOOR * rem);
  const fixedWidth = fixedItems.reduce((sum, width) => sum + width, hostWidth);
  const fixedCount = fixedItems.length + 1;
  // everything but the pills, with `count` pills and the "+N" after them when some are left out
  const around = (count: number): number => {
    const rest = pills.length - count;
    const items = fixedCount + count + (rest > 0 ? 1 : 0);
    return fixedWidth + (rest > 0 ? textWidth(`+${rest}`) : 0) + META_GAP * rem * (items - 1);
  };
  for (let count = pills.length; count > 1; count--) {
    const width = around(count) + pills.slice(0, count).reduce((sum, pill, index) => sum + pillWidth(pill, index), 0);
    if (width <= available) {
      return trimmed(count);
    }
  }
  const [lead] = pills;
  if (!lead) {
    return list; // unreachable: `first` found a pill above (narrowing for noUncheckedIndexedAccess)
  }
  const room = available - around(1);
  if (pillWidth(lead, 0) <= room) {
    return trimmed(1);
  }
  const [label, kind, color] = lead;
  const cut: Badge = [label, kind, color, Math.max(room, PILL_MIN * rem)];
  return trimmed(1, [cut]);
}

export function emptyMessage(
  query: string,
  filter: string,
  parked = false,
  tagsTicked = false,
  unknownToken?: string, // SEARCH_TOKENS: the first :token of the query that names no state
): string {
  if (unknownToken !== undefined) {
    return `No filter "${unknownToken}" — type : for the list, Esc to clear the search.`;
  }
  if (query) {
    return "No tabs match — press Esc to clear the search.";
  }
  // the Parked scope keeps the Awake / Snoozed chips; a parked tab is neither, so the list says why
  if (parked && filter === "awake") {
    return "No awake tabs in parked windows — a parked tab is not open.";
  }
  if (parked && filter === "snoozed") {
    return "No snoozed tabs in parked windows — a parked tab is not open.";
  }
  if (parked) {
    return "No parked windows. Park one from a window header's ⋯ menu.";
  }
  if (filter === "snoozed") {
    return "Nothing snoozed yet. Hover a tab and use the pause button.";
  }
  if (filter === "awake") {
    return "Nothing awake — every tab is snoozed.";
  }
  if (filter === "tags" && tagsTicked) {
    return "No open tab carries the ticked tags. Untick some in the Tags chip.";
  }
  if (filter === "protected") {
    return "No protected tabs. Use the shield button on a tab to protect its site.";
  }
  if (filter === "audio") {
    return "No tab with sound in this window. Pick All open windows to see the others.";
  }
  if (filter === "tags") {
    return "No tagged tabs. Tag one from its row menu (Tag URL ▸).";
  }
  return "No open tabs.";
}

// everything renderRow needs to build the DOM, as plain data
// the favicon placeholder: the host's first letter, a bullet for a host-less tab
export function hostInitial(host: string): string {
  return (host[0] ?? "•").toUpperCase();
}

export function rowViewModel(
  tab: Tab,
  {
    index,
    cursor,
    now,
    currentWindowId,
    derived,
    selected,
    dotColors,
    indexes,
    queryTokens = [],
    tagTokens = [],
    fuzzy = false,
    parked = false,
    fit,
    splitEdges,
    muteControl = false,
  }: RowContext,
): RowViewModel {
  const d = derived.get(tab.id)!; // derived is built from the same tabs (deriveTabs, once per refresh)
  const splitEdge = tab.id === undefined ? undefined : splitEdges?.get(tab.id);
  // a badge lights up for a #token prefix or a plain token inside the tag name
  const hitTagIds = new Set(
    d.tags
      .filter(
        (tag) =>
          tagTokens.some((token) => tagMatches(tag, token)) ||
          queryTokens.some((token) => tag.name.toLocaleLowerCase().includes(token)),
      )
      .map((tag) => tag.id),
  );
  // a custom name (TAB_NAMES) stands in for the title; the tab's own title then opens the hover tip
  const title = (isUnloaded(tab) ? "⏸ " : "") + (d.name ?? (tab.title || tab.url || "(untitled)"));
  const host = d.host || tab.url || "";
  const titleRanges = highlightRanges(title, queryTokens, fuzzy);
  const hostRanges = highlightRanges(host, queryTokens, fuzzy);
  // searching but nothing to mark in the visible fields: the hit is inside the
  // raw URL — say so, otherwise the row looks like a false positive
  const urlOnlyMatch = queryTokens.length > 0 && titleRanges.length === 0 && hostRanges.length === 0;
  const age = !tab.active && tab.lastAccessed ? formatAge(now - tab.lastAccessed) : null;
  const muted = muteControl && tab.mutedInfo?.muted === true;
  const canSnooze = !parked && !isUnloaded(tab) && isSupportedUrl(tab.url);
  const badgeList = fitTagPills(
    [
      ...(parked ? [["parked", ""] satisfies Badge] : []),
      ...badges(
        tab,
        d.protectionOff ? "off" : d.protectedUntil === undefined ? d.protected : "temporary",
        d.keepAlivePaused ? "paused" : d.keptUntil === undefined ? d.keptAlive : "temporary",
        d.tags,
        hitTagIds,
        d.tagOrigins,
        d.offTags,
      ),
      ...(urlOnlyMatch ? [["url match", ""] satisfies Badge] : []),
    ],
    age,
    host,
    parked ? 0 : canSnooze ? 3 : 2, // the row's buttons: snooze (when it can), protect, close (renderRow)
    fit,
  );
  // the tip's states line reads the plain badges back; the tags get their own colored line, the
  // search-only "url match" stays out
  // a temporary state's badge in the tip carries the time left ("temporary protected · 5h 40m left")
  const until: Record<string, number | undefined> = {
    "temporary protected": d.protectedUntil,
    "temporary keep alive": d.keptUntil,
  };
  const tipBadges: Badge[] = [
    ...badgeList
      .filter(([label, kind]) => label !== "url match" && !kind.startsWith("tag"))
      .map(([label, kind]): Badge => {
        const ends = until[label];
        return ends === undefined ? [label, kind] : [`${label} · ${formatTimeLeft(ends, now)} left`, kind];
      }),
    // the row's sound icon follows the host; the tip lists it with the states
    ...(muted ? [["🔇", ""] satisfies Badge] : tab.audible ? [["🔊", ""] satisfies Badge] : []),
  ];
  return {
    classes: [
      "row",
      index === cursor && "cursor",
      isUnloaded(tab) && "snoozed",
      tab.active && "active-tab",
      tab.active && tab.windowId === currentWindowId && "current",
      parked && "parked",
      splitEdge !== undefined && "in-split", // nested under the Split sub-header (render/headers.ts)
      (splitEdge === "first" || splitEdge === "only") && "split-first", // the block's outer corners
      (splitEdge === "last" || splitEdge === "only") && "split-last",
    ].filter((name): name is string => Boolean(name)),
    viewTransitionName: `tab-${tab.id}`,
    checked: selected.has(tab.id),
    favicon: tab.url && isSupportedUrl(tab.url) ? { pageUrl: tab.url } : { letter: hostInitial(d.host) },
    title,
    titleRanges,
    host,
    hostRanges,
    age,
    audio: tab.audible === true || muted,
    muted,
    muteControl,
    badges: badgeList,
    tip: d.name !== undefined && tab.title ? `${tab.title}\n${tab.url ?? ""}` : (tab.url ?? ""),
    tipBadges,
    tipTags: [
      ...d.tags.map((tag) => ({
        name: tagLabel(tag, d.tagOrigins),
        color: tagColorHex(tag.color),
        dark: usesDarkText(tag.color),
      })),
      ...d.offTags.map((tag) => ({
        name: tag.name,
        color: tagColorHex(tag.color),
        dark: usesDarkText(tag.color),
        off: true as const,
      })),
    ],
    canSnooze,
    protected: d.protected,
    protectLabel: d.protected ? "Unprotect site" : "Protect site",
    dot:
      dotColors.size > 0
        ? {
            color: dotColors.get(tab.windowId),
            title: tab.windowId === currentWindowId ? "Current window" : `Window #${indexes.get(tab.windowId)}`,
          }
        : null,
  };
}

export function bulkSummary(visible: Tab[], selected: ReadonlySet<TabId>): BulkSummary {
  const selectedVisible = visible.filter((tab) => selected.has(tab.id)).length;
  const allChecked = visible.length > 0 && selectedVisible === visible.length;
  return {
    hidden: selected.size === 0,
    text: `${selected.size} selected`,
    allChecked,
    indeterminate: selectedVisible > 0 && !allChecked,
    selectAllTitle: allChecked ? "Unselect all" : `Select all ${visible.length} shown`,
  };
}

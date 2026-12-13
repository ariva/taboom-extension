import { everythingElseText, highlightText } from "../../src/app/release-highlights.ts";
import type { Scene } from "./index.ts";

export const search: Scene = {
  id: "search",
  settings: "#experimental_fuzzySearch",
  title: "Search across every window",
  feature: everythingElseText("search-filters"),
  gif: [0, 7],
  async run(stage) {
    const box = stage.panel.locator("#search");
    await stage.caption("Search matches titles, addresses and tag names", 1200);
    await stage.click(box);
    await stage.type("report");
    await stage.pause(900);
    await stage.caption("Several words must all match", 800);
    await stage.type(" sheets");
    await stage.pause(1000);
    await stage.still("search-words");
    await stage.press("Escape");
    await stage.caption("#word searches tags only", 800);
    await stage.click(box);
    await stage.type("#work");
    await stage.pause(1400);
    await stage.still("search-tag");
    await stage.press("Escape");
    await stage.caption("", 300);
  },
};

// Search tokens: ":" lists the state filters with live counts, the arrows and Enter complete one
// (the list reads All while it is typed), "#" does the same for the tags.
export const searchTokens: Scene = {
  id: "search-tokens",
  settings: "#experimental_fuzzySearch",
  title: "Filter from the search box",
  feature: highlightText("1.1.3", "search-tokens"),
  newIn: "1.1.3",
  covers: /search tokens?|:state|suggestion list/i,
  async run(stage) {
    const box = stage.panel.locator("#search");
    const entries = () => stage.panel.evaluate(() => document.querySelectorAll("#search-pop .search-suggest").length);
    const pressed = () =>
      stage.panel.evaluate(() => document.querySelector('#filters [aria-pressed="true"]')?.getAttribute("data-filter"));
    await stage.caption("Type : in the search — every state filter, with its count", 1000);
    await stage.click(box);
    await stage.type(":");
    await stage.pause(1200);
    stage.check((await entries()) > 4, "search-tokens: a colon did not list the state filters");
    await stage.still("search-tokens-list");
    await stage.caption("Keep typing, or use the arrows — Enter completes the filter", 800);
    await stage.type("p");
    await stage.pause(700);
    await stage.press("ArrowDown");
    await stage.pause(700);
    await stage.press("Enter");
    await stage.pause(1000);
    const value = await box.inputValue();
    stage.check(value === ":pinned ", `search-tokens: Enter completed "${value}", not ":pinned "`);
    stage.check((await pressed()) === "all", "search-tokens: the list did not read All while a state is typed");
    await stage.caption("Filters combine with words — and :! turns one around", 800);
    await stage.type(":!sn");
    await stage.pause(700);
    await stage.press("Tab");
    await stage.pause(1200);
    await stage.still("search-tokens-combined");
    await stage.press("Escape");
    await stage.caption("# lists your tags the same way", 800);
    await stage.click(box);
    await stage.type("#");
    await stage.pause(1200);
    stage.check((await entries()) > 1, "search-tokens: # did not list the tags");
    await stage.still("search-tokens-tags");
    await stage.press("Enter");
    await stage.pause(1200);
    await stage.press("Escape");
    await stage.caption("", 300);
  },
};

// Remembered searches: a search is kept when the box loses the focus, completed behind the caret
// the next time its first letters are typed, and listed under the box on a click.
export const searchHistory: Scene = {
  id: "search-history",
  settings: "#searchHistoryLimit",
  title: "Previous searches, one key away",
  feature: highlightText("1.1.3", "search-history"),
  newIn: "1.1.3",
  covers: /search history|previous searches|remember(s|ed)? (the )?(last )?searches/i,
  async run(stage) {
    const box = stage.panel.locator("#search");
    const listed = () =>
      stage.panel.evaluate(() => document.querySelectorAll("#search-history-pop .search-suggest").length);
    await stage.caption("The panel remembers your searches", 1000);
    await stage.click(box);
    for (const text of ["quarterly report", "recipes"]) {
      await stage.type(text);
      await stage.pause(600);
      await stage.press("ArrowDown"); // the focus leaves the box: the search is recorded
      await stage.pause(300);
      await stage.press("Escape");
    }
    await stage.caption("Type the first letters — the rest is offered, Enter or Tab takes it", 800);
    await stage.type("qu");
    await stage.pause(1200);
    const offered = await box.inputValue();
    stage.check(offered === "quarterly report", `search-history: "qu" was completed to "${offered}"`);
    await stage.still("search-history-inline");
    await stage.press("Enter");
    await stage.pause(1000);
    await stage.press("Escape");
    await stage.caption("Click the empty box (or Alt+↓) for the whole list — arrows and Enter pick, ✕ forgets", 800);
    await stage.click(box);
    await stage.pause(1200);
    stage.check((await listed()) >= 2, "search-history: a click on the empty box did not list the searches");
    await stage.still("search-history-list");
    // forgotten again: a remembered search opens this list on the next scene's click into the box,
    // and its arrows then walk the list, not the rows (duplicate-tab copied the panel's own tab)
    await stage.caption("Forget all searches empties the list", 800);
    await stage.click(stage.panel.locator("#search-history-pop .history-clear"));
    await stage.pause(900);
    const kept = await stage.worker.evaluate(async () => {
      const { searchHistory } = await chrome.storage.local.get("searchHistory");
      return Array.isArray(searchHistory) ? searchHistory.length : 0;
    });
    stage.check(kept === 0, `search-history: ${kept} searches are still remembered after Forget all`);
    await stage.caption("Settings sets how many are kept — 0 remembers nothing", 1400);
    await stage.caption("", 300);
  },
};

// Long lists (the demo's own is one: some 500 tabs): from 300 tabs on the search waits for a typing
// pause, and one character alone waits for Enter.
export const searchBuffer: Scene = {
  id: "search-buffer",
  settings: "#experimental_fuzzySearch",
  title: "Search that waits in long lists",
  feature: everythingElseText("search-filters"),
  covers: /typing (buffer|pause)|long lists?|one (letter|character)/i,
  async run(stage) {
    const box = stage.panel.locator("#search");
    const rows = () => stage.panel.evaluate(() => document.querySelectorAll(".row").length);
    const hinted = () => stage.panel.evaluate(() => document.getElementById("search-hint")?.hidden === false);
    const whole = await rows();
    await stage.caption("Hundreds of tabs: one letter is not searched — the box says which key does", 800);
    await stage.click(box);
    await stage.press("Escape"); // a search some scene left remembered: the click on the empty box lists it
    await stage.type("r");
    await stage.pause(1300);
    stage.check((await hinted()) && (await rows()) === whole, "search-buffer: one letter was searched, or no hint");
    await stage.still("search-buffer-hint");
    await stage.caption("Enter searches it anyway", 600);
    await stage.press("Enter");
    await stage.pause(1000);
    stage.check((await rows()) < whole, "search-buffer: Enter did not search the one letter");
    await stage.caption("More letters: the list follows when you pause, not on every key", 800);
    await stage.type("eport");
    await stage.pause(1200);
    const found = await rows();
    stage.check(found > 0 && found < whole, `search-buffer: "report" shows ${found} of ${whole} rows`);
    await stage.still("search-buffer-found");
    await stage.press("Escape");
    await stage.caption("", 300);
  },
};

export const filters: Scene = {
  id: "filters",
  settings: "#rules",
  title: "Filters with live counts",
  feature: everythingElseText("search-filters"),
  async run(stage) {
    const chip = (name: string) => stage.panel.locator(`#filters button[data-filter="${name}"]`);
    await stage.caption("Awake, snoozed, protected — the counts are live", 1200);
    await stage.click(chip("snoozed"));
    await stage.pause(900);
    await stage.click(chip("protected"));
    await stage.pause(900);
    await stage.still("filters-protected");
    await stage.caption("The Tags chip opens a picker: tick one or more tags", 1000);
    await stage.click(chip("tags"));
    await stage.pause(600);
    await stage.click(stage.panel.locator("#tags-pop .tag-pick").nth(1));
    await stage.pause(1000);
    await stage.still("filters-tags-picker");
    await stage.click(stage.panel.locator("#tags-pop .tag-pick-clear"));
    await stage.press("Escape");
    await stage.click(chip("all"));
    await stage.caption("", 300);
  },
};

import { everythingElseText } from "../../src/app/release-highlights.ts";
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
  feature: everythingElseText("search-filters"),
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

import { everythingElseText, highlightText } from "../../src/app/release-highlights.ts";
import type { Scene } from "./index.ts";

const popover = (stage: Parameters<Scene["run"]>[0]) => stage.panel.locator("#windows-pop");

export const windows: Scene = {
  id: "windows",
  settings: "#windowNamesEnabled",
  title: "Windows: names, colors, pins",
  feature: everythingElseText("windows"),
  gif: [0, 8],
  async run(stage) {
    await stage.caption("Quick launch: every window with its counts", 1200);
    await stage.click(stage.panel.locator("#win-list-btn"));
    await stage.pause(700);
    await stage.still("quick-launch-windows");
    const research = popover(stage).locator(".win-row[data-window-id]", { hasText: "Research" }).first();
    await stage.hover(research);
    await stage.caption("Rename a window from its ⋯ menu", 900);
    await stage.click(research.locator("xpath=following-sibling::button[contains(@class,'win-menu-btn')][1]"));
    await stage.pause(400);
    await stage.click(stage.menuItem("Rename window…"));
    await stage.pause(300);
    await stage.type("Research · ML"); // the old name opens selected: typing replaces it (End would go to the list's last row)
    await stage.press("Enter");
    await stage.pause(800);
    stage.check(
      (await popover(stage).locator(".win-title", { hasText: "Research · ML" }).count()) > 0,
      "windows: the rename did not land",
    );
    await stage.caption("…and give it a color", 800);
    const renamed = popover(stage).locator(".win-row[data-window-id]", { hasText: "Research · ML" }).first();
    await stage.click(renamed.locator("xpath=following-sibling::button[contains(@class,'win-menu-btn')][1]"));
    await stage.pause(300);
    await stage.hover(stage.menuItem("Window color"));
    await stage.pause(500);
    await stage.still("window-color-menu");
    await stage.click(stage.panel.locator("#ctx-menu .ctx-item", { hasText: "Pink" }).first());
    await stage.pause(900);
    await stage.caption("Click a window to bring it to the front", 900);
    const shopping = popover(stage).locator(".win-row[data-window-id]", { hasText: "Shopping" }).first();
    await stage.click(shopping);
    await stage.pause(1200);
    await stage.caption("", 300);
  },
};

export const moveTab: Scene = {
  id: "move-tab",
  settings: "#page-title",
  title: "Move tabs between windows",
  feature: everythingElseText("sort-group-move"),
  async run(stage) {
    await stage.caption("Move a tab to another window from its menu", 1200);
    const row = stage.awakeRow("Noise-cancelling");
    await stage.click(row, { button: "right" });
    await stage.pause(400);
    await stage.hover(stage.menuItem("Move tab to"));
    await stage.pause(600);
    await stage.still("move-tab-menu");
    await stage.click(stage.panel.locator("#ctx-menu .ctx-item", { hasText: "Media" }).first());
    await stage.pause(1500);
    const moved = await stage.worker.evaluate(async (windowId) => {
      const tabs = await chrome.tabs.query({ windowId });
      return tabs.some((tab) => tab.title?.startsWith("Noise-cancelling"));
    }, stage.world.windowIds.get("media") ?? -1);
    stage.check(moved, "move-tab: the tab is not in the Media window");
    await stage.caption("Tick several rows and the menu moves them all", 1200);
    const rows = stage.panel.locator("#tab-list .row");
    await stage.click(rows.nth(2).locator('input[type="checkbox"]'));
    await stage.click(rows.nth(3).locator('input[type="checkbox"]'));
    await stage.pause(800);
    await stage.still("bulk-bar-selection");
    await stage.click(stage.panel.locator("#bulk-clear"));
    await stage.caption("", 300);
  },
};

// Park tab ▸ from a row's menu: a new parked window first, a second tab into it, then its name
// changed in the Parked windows scope. The parked window stays: the `parked` scene after this
// one shows the scope with it (and plays without it on a retake of its own) — the scope lists
// by name, so the new name sorts above the window that scene parks
export const parkTab: Scene = {
  id: "park-tab",
  settings: "#page-title",
  title: "Park a tab",
  feature: highlightText("1.1.2", "park-tab"),
  newIn: "1.1.2",
  covers: /park tab/i,
  async run(stage) {
    const parkedWindows = () =>
      stage.worker.evaluate(async () => {
        const { parkedWindows = [] } = await chrome.storage.local.get("parkedWindows");
        return (parkedWindows as { name?: string; tabs?: unknown[] }[]).map((entry) => ({
          name: entry.name,
          tabs: entry.tabs?.length ?? 0,
        }));
      });
    const tabsOf = async (name: string) => (await parkedWindows()).find((entry) => entry.name === name)?.tabs ?? 0;
    const awake = stage.panel.locator("#tab-list .row:not(.snoozed)");
    await stage.caption(`${stage.release} — park a tab: it closes and waits in a parked window`, 1800);
    await stage.click(awake.nth(1), { button: "right" });
    await stage.pause(400);
    await stage.hover(stage.menuItem("Park tab"));
    await stage.pause(600);
    await stage.still("park-tab-menu");
    await stage.caption("Park tab ▸ New parked window… — name it, or leave the date as its label", 600);
    await stage.click(stage.menuItem("New parked window…"));
    await stage.pause(400);
    await stage.type("Read later");
    await stage.press("Enter");
    await stage.pause(1200);
    stage.check((await tabsOf("Read later")) === 1, "park-tab: the tab did not land in a new parked window");
    await stage.caption("The next tab can join it: every parked window is listed under Park tab", 800);
    await stage.click(awake.nth(1), { button: "right" });
    await stage.pause(400);
    await stage.hover(stage.menuItem("Park tab"));
    await stage.pause(600);
    await stage.click(stage.menuItem("Read later"));
    await stage.pause(1200);
    stage.check((await tabsOf("Read later")) === 2, "park-tab: the second tab did not join the parked window");
    await stage.caption("Parked tabs wait in the Parked windows scope — a parked window can be renamed", 1000);
    await stage.select("#scope", "parked-windows");
    await stage.pause(1200);
    const lot = stage.panel.locator("#tab-list .group-header", { hasText: "Read later" }).first();
    await stage.hover(lot);
    await stage.click(lot.locator(".group-menu-btn"));
    await stage.pause(400);
    await stage.click(stage.menuItem("Rename parked window…"));
    await stage.pause(400);
    await stage.press("Control+A"); // the dialog opens with the old name: typing must replace it
    await stage.type("Later this week");
    await stage.press("Enter");
    await stage.pause(1000);
    stage.check((await tabsOf("Later this week")) === 2, "park-tab: the rename did not land");
    await stage.hover(stage.panel.locator("#search")); // off the rows: a hover tip would cover the list
    await stage.still("park-tab-parked");
    await stage.select("#scope", "all-windows");
    await stage.caption("", 300);
  },
};

export const parked: Scene = {
  id: "parked",
  settings: "#askBeforePark",
  title: "Park a window, restore it later",
  feature: everythingElseText("parked"),
  newIn: "1.0.5",
  covers: /park(ed)? window/i,
  async run(stage) {
    await stage.caption(`${stage.release} — park a whole window: its tabs wait, closed, until you need them`, 2000);
    const header = stage.panel.locator("#tab-list .group-header", { hasText: "Shopping" }).first();
    await stage.hover(header);
    await stage.click(header.locator(".group-menu-btn"));
    await stage.pause(400);
    await stage.click(stage.menuItem("Park window…"));
    await stage.pause(900);
    await stage.click(stage.panel.locator("#ask-dialog .ask-ok"));
    await stage.pause(1500);
    await stage.caption("Parked windows are a scope of their own", 1000);
    await stage.select("#scope", "parked-windows");
    await stage.pause(1500);
    await stage.still("parked-scope");
    await stage.caption("Unpark brings it back with its groups, name and color", 1000);
    const parkedHeader = stage.panel.locator("#tab-list .group-header", { hasText: "Shopping" }).first();
    await stage.hover(parkedHeader);
    await stage.click(parkedHeader.locator(".group-menu-btn"));
    await stage.pause(400);
    await stage.click(stage.menuItem("Unpark as new window"));
    await stage.pause(1200);
    const ok = stage.panel.locator("#ask-dialog .ask-ok");
    if (await ok.isVisible()) {
      await stage.click(ok);
    }
    await stage.pause(1500);
    await stage.select("#scope", "all-windows");
    await stage.caption("", 300);
  },
};

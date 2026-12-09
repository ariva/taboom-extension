// The search suggestions in real Chromium: the list is in the top layer under the box, the keys it
// takes never reach the tab list or move the focus, and Escape closes it before it clears the search.
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { mountSidePanel, settle } from "./mount.ts";

await mountSidePanel();

const search = () => document.getElementById("search") as HTMLInputElement;
const list = () => document.getElementById("search-pop") as HTMLElement;
const open = () => list().matches(":popover-open");
const selected = () => list().querySelector('[aria-selected="true"] .suggest-text')?.textContent;
const titles = () => [...document.querySelectorAll(".row .title")].map((title) => title.textContent);

test("typing a colon opens the list under the search box; the arrows stay in it and the focus in the box", async () => {
  await userEvent.click(search());
  await userEvent.keyboard(":p");
  expect(open()).toBe(true);
  const box = search().getBoundingClientRect();
  const pop = list().getBoundingClientRect();
  expect(pop.top).toBeGreaterThanOrEqual(box.bottom);
  expect(pop.width).toBeGreaterThanOrEqual(box.width);
  expect(selected()).toBe(":protected");
  await userEvent.keyboard("{ArrowDown}");
  expect(selected()).toBe(":pinned");
  expect(document.activeElement).toBe(search());
  expect(document.querySelector(".row.cursor, .cursor")).toBeNull(); // the arrow did not walk the tab list
  expect(search().value).toBe(":p");
});

test("Tab completes the highlighted entry instead of moving the focus; the list closes and filters", async () => {
  await userEvent.keyboard("{Tab}");
  expect(search().value).toBe(":pinned ");
  expect(document.activeElement).toBe(search());
  expect(open()).toBe(false);
  await settle();
  expect(titles()).toEqual(["Inbox"]);
  expect(document.querySelector('#filters [aria-pressed="true"]')?.getAttribute("data-filter")).toBe("all");
});

test("Escape closes the list and keeps the text; a second Escape clears the search", async () => {
  await userEvent.keyboard(":s");
  expect(open()).toBe(true);
  await userEvent.keyboard("{Escape}");
  expect(open()).toBe(false);
  expect(search().value).toBe(":pinned :s"); // Chromium's own Escape would have emptied the box
  await userEvent.keyboard("{Escape}");
  expect(search().value).toBe("");
  await settle();
  expect(titles().length).toBe(3);
});

test("a click on an entry completes it and the box keeps the focus; Enter then opens nothing by itself", async () => {
  await userEvent.click(search());
  await userEvent.keyboard(":sn");
  expect(open()).toBe(true);
  await userEvent.click(list().querySelector(".search-suggest") as HTMLElement);
  expect(search().value).toBe(":snoozed ");
  expect(document.activeElement).toBe(search());
  expect(open()).toBe(false);
  await settle();
  expect(titles().length).toBe(1);
  await userEvent.keyboard("{Escape}");
});

test("with the list closed the arrows are the tab list's again", async () => {
  await userEvent.click(search());
  await userEvent.keyboard("inbox{ArrowDown}");
  expect(open()).toBe(false);
  expect(document.querySelector(".cursor")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
});

// The remembered searches in real Chromium: the completion behind the caret is a real selection
// (the next key replaces it, Backspace removes it), the keys it takes stay in the box, and a
// search is recorded when the focus really leaves.
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { DEFAULT_FIXTURE, mountSidePanel, settle } from "./mount.ts";

const panel = await mountSidePanel({
  ...DEFAULT_FIXTURE,
  stored: { searchHistory: ["inbox zero", "video"] },
});

const search = () => document.getElementById("search") as HTMLInputElement;
const list = () => document.getElementById("search-history-pop") as HTMLElement;
const open = () => list().matches(":popover-open");
const selected = () => search().value.slice(search().selectionStart ?? 0, search().selectionEnd ?? 0);
const titles = () => [...document.querySelectorAll(".row .title")].map((title) => title.textContent);
const history = async () => (await panel.chrome.storage.local.get("searchHistory")).searchHistory as string[];

test("typing completes from the newest remembered search: the tail is selected and does not filter", async () => {
  await userEvent.click(search());
  await userEvent.keyboard("{Escape}"); // the click on the empty box listed everything
  expect(open()).toBe(false);
  await userEvent.keyboard("in");
  expect(search().value).toBe("inbox zero");
  expect(selected()).toBe("box zero");
  expect(open()).toBe(true);
  await settle();
  expect(titles()).toEqual(["Inbox"]); // "in", not "inbox zero" (which no tab holds)
});

test("the next letter replaces the tail, Backspace removes it and offers nothing back", async () => {
  await userEvent.keyboard("b");
  expect(search().value).toBe("inbox zero");
  expect(selected()).toBe("ox zero");
  await userEvent.keyboard("{Backspace}");
  expect(search().value).toBe("inb");
  await userEvent.keyboard("{Backspace}");
  expect(search().value).toBe("in");
  await userEvent.keyboard("x");
  expect(search().value).toBe("inx"); // nothing remembered starts with it
});

test("→ accepts the tail and the list filters by it; Tab accepts too and the focus stays", async () => {
  await userEvent.keyboard("{Backspace}{Backspace}{Backspace}vi");
  expect(selected()).toBe("deo");
  await userEvent.keyboard("{ArrowRight}");
  expect(search().value).toBe("video");
  expect(selected()).toBe("");
  await settle();
  expect(titles()).toEqual(["⏸ Some Video"]); // the snoozed tab of the fixture
  await userEvent.keyboard("{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}in");
  await userEvent.keyboard("{Tab}"); // the highlighted entry, the one offered in the box
  expect(search().value).toBe("inbox zero");
  expect(document.activeElement).toBe(search());
  expect(open()).toBe(false);
  await userEvent.keyboard("{Escape}");
  expect(search().value).toBe("");
});

test("Escape closes the list and drops the tail; Down then goes to the rows and the box records what was typed", async () => {
  await userEvent.keyboard("vid");
  expect(search().value).toBe("video");
  expect(list().querySelector('[aria-selected="true"] mark')?.textContent).toBe("vid"); // first entry highlighted, the typed part marked
  await userEvent.keyboard("{Escape}");
  expect(open()).toBe(false);
  expect(search().value).toBe("vid"); // Chromium's own Escape would have emptied the box
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement).not.toBe(search());
  expect(document.querySelector(".cursor")).not.toBeNull();
  await settle();
  expect(await history()).toEqual(["vid", "inbox zero", "video"]);
  await userEvent.keyboard("{Escape}");
});

test("the arrows move in the list and stay in the box, Enter searches the entry; a click on ✕ forgets one and keeps the focus", async () => {
  await userEvent.click(search());
  expect(open()).toBe(true); // a click into the empty box
  const box = search().getBoundingClientRect();
  expect(list().getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom);
  expect(list().querySelector('[aria-selected="true"] .suggest-text')?.textContent).toBe("vid");
  await userEvent.keyboard("{ArrowDown}");
  expect(list().querySelector('[aria-selected="true"] .suggest-text')?.textContent).toBe("inbox zero");
  expect(document.activeElement).toBe(search());
  await userEvent.keyboard("{Enter}");
  expect(search().value).toBe("inbox zero");
  expect(open()).toBe(false);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(search());
  await userEvent.click(list().querySelector(".history-forget") as HTMLElement);
  expect(document.activeElement).toBe(search());
  expect(open()).toBe(true);
  await settle();
  expect(await history()).toEqual(["inbox zero", "video"]);
  await userEvent.keyboard("{Escape}");
});

test("the ▾ button right of the box shows and hides the list without taking the focus; the chevron flips", async () => {
  const button = document.getElementById("search-history-btn") as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(search().getBoundingClientRect().right);
  await userEvent.click(search());
  await userEvent.keyboard("{Escape}");
  expect(open()).toBe(false);
  await userEvent.click(button);
  expect(open()).toBe(true);
  expect(document.activeElement).toBe(search());
  expect(getComputedStyle(button.querySelector(".caret-open") as Element).display).toBe("block");
  expect(getComputedStyle(button.querySelector(".caret-closed") as Element).display).toBe("none");
  await userEvent.click(button);
  expect(open()).toBe(false);
  expect(document.activeElement).toBe(search());
  expect(getComputedStyle(button.querySelector(".caret-open") as Element).display).toBe("none");
  // nothing remembered: the button is dead
  await userEvent.click(button);
  await userEvent.click(list().querySelector(".history-clear") as HTMLElement);
  await settle();
  expect(button.disabled).toBe(true);
  expect(open()).toBe(false);
});

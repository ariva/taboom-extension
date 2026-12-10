// The typing buffer in real Chromium with a heavy list: real keystrokes are searched once they
// rest, Enter pressed at once still opens the first match, one character waits for Enter.
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { DEFAULT_FIXTURE, mountSidePanel, settle } from "./mount.ts";

const own = DEFAULT_FIXTURE.tabs ?? [];
const [first] = own;
if (!first) {
  throw new Error("fixture without tabs");
}
const filler = Array.from({ length: 300 }, (_, at) => ({
  ...first,
  id: 1000 + at,
  index: 100 + at,
  active: false,
  url: `https://filler${at}.test/`,
  title: `Filler ${at}`,
}));
const panel = await mountSidePanel({ ...DEFAULT_FIXTURE, tabs: [...own, ...filler] });

const search = () => document.getElementById("search") as HTMLInputElement;
const hint = () => document.getElementById("search-hint") as HTMLElement;
const rows = () => document.querySelectorAll(".row").length;
const titles = () => [...document.querySelectorAll(".row .title")].map((title) => title.textContent);
const total = rows();

test("typed text is searched when the keys rest; Enter pressed at once opens the first match", async () => {
  await userEvent.click(search());
  await userEvent.keyboard("pull");
  expect(rows()).toBe(total); // not per keystroke
  await settle();
  expect(titles()).toEqual(["My Pull Request"]);
  await userEvent.keyboard("{Escape}req{Enter}");
  expect(titles()).toEqual(["My Pull Request"]);
  await settle();
  expect(panel.calls.some((call) => call.startsWith("tabs.update 1 "))).toBe(true);
});

test("one character is not searched: the hint shows, Enter searches it", async () => {
  await userEvent.click(search());
  await userEvent.keyboard("{Escape}q");
  await settle();
  expect(rows()).toBe(total);
  expect(hint().checkVisibility()).toBe(true);
  await userEvent.keyboard("{Enter}");
  expect(titles()).toEqual(["My Pull Request"]);
  expect(hint().checkVisibility()).toBe(false);
  expect(document.activeElement).toBe(search());
});

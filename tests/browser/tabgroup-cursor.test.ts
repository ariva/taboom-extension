// The keyboard cursor on a tab-group line inside a window's rows: only a real layout says the amber
// outline is painted on it, and only real key presses say the fold keeps the cursor where it was.
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { DEFAULT_FIXTURE, mountSidePanel, settle } from "./mount.ts";

const fixture = structuredClone(DEFAULT_FIXTURE);
for (const tab of fixture.tabs ?? []) {
  if (tab.id === 2) {
    tab.groupId = 7;
  }
}
await mountSidePanel(fixture);

const line = () => document.querySelector('.tabgroup-header[data-tab-group-id="7"]') as HTMLElement;
const rowOfGroup = () => document.querySelector('.row[data-tab-id="2"]');

test("arrows stop on the tab-group line: outlined like a window header, Left folds it, Right unfolds", async () => {
  await userEvent.click(document.getElementById("search") as HTMLElement);
  for (let step = 0; step < 10 && !line().classList.contains("cursor"); step++) {
    await userEvent.keyboard("{ArrowDown}");
  }
  expect(line().classList.contains("cursor")).toBe(true);
  expect(document.querySelectorAll(".cursor").length).toBe(1);
  const header = document.querySelector(".group-header") as HTMLElement;
  expect(getComputedStyle(line()).outlineStyle).toBe("solid");
  expect(getComputedStyle(line()).outlineWidth).not.toBe("0px");
  expect(getComputedStyle(header).outlineStyle).not.toBe("solid"); // the cursor's outline, not every header's

  await userEvent.keyboard("{ArrowLeft}");
  await settle();
  expect(rowOfGroup()).toBeNull();
  expect(line().classList.contains("cursor")).toBe(true);
  await userEvent.keyboard("{ArrowRight}");
  await settle();
  expect(rowOfGroup()).not.toBeNull();
  expect(line().classList.contains("cursor")).toBe(true);
});

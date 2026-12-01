// src/app/toolbar-icon.ts — which toolbar icon a stored choice means, and where its files are.
import assert from "node:assert/strict";
import { test } from "vitest";
import { TOOLBAR_ICON_COLORS, resolveToolbarIconColor, toolbarIconPaths } from "../../src/app/toolbar-icon.ts";

test("Toolbar icon - no stored choice: the stock yellow, blue on a dev build", () => {
  assert.equal(resolveToolbarIconColor(undefined, false), "yellow");
  assert.equal(resolveToolbarIconColor(undefined, true), "blue");
});

test("Toolbar icon - a stored choice wins on both builds", () => {
  assert.equal(resolveToolbarIconColor("teal", false), "teal");
  assert.equal(resolveToolbarIconColor("yellow", true), "yellow");
  assert.equal(resolveToolbarIconColor("blue", false), "blue");
});

test("Toolbar icon - an unknown stored value reads as no choice", () => {
  assert.equal(resolveToolbarIconColor("mauve", false), "yellow");
  assert.equal(resolveToolbarIconColor(7, true), "blue");
});

test("Toolbar icon - paths: the manifest's files for yellow, a folder per other color, root-relative", () => {
  assert.deepEqual(toolbarIconPaths("yellow"), { 16: "/icons/icon16.png", 32: "/icons/icon32.png" });
  assert.deepEqual(toolbarIconPaths("teal"), {
    16: "/icons/colors/teal/icon16.png",
    32: "/icons/colors/teal/icon32.png",
  });
});

test("Toolbar icon - every color's files exist in the repo", async () => {
  const { existsSync } = await import("node:fs");
  for (const color of TOOLBAR_ICON_COLORS) {
    for (const path of Object.values(toolbarIconPaths(color))) {
      assert.ok(existsSync(`icons/prod${path.replace(/^\/icons/, "")}`), `${color}: ${path}`);
    }
  }
});

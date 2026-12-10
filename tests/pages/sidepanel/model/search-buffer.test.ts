// Pure tests for the typing buffer's rules: when a list is big enough to wait for the typist, and
// which typed text is too short to be searched in it.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  HEAVY_TAB_COUNT,
  searchIsHeavy,
  tooShortToSearch,
} from "../../../../src/pages/sidepanel/model/search-buffer.ts";

test("Search buffer - a list is heavy from HEAVY_TAB_COUNT tabs on", () => {
  assert.equal(searchIsHeavy(HEAVY_TAB_COUNT - 1), false);
  assert.equal(searchIsHeavy(HEAVY_TAB_COUNT), true);
});

test("Search buffer - one character is too short only in a heavy list", () => {
  assert.equal(tooShortToSearch("a", HEAVY_TAB_COUNT), true);
  assert.equal(tooShortToSearch(" a ", HEAVY_TAB_COUNT), true, "spaces around it do not count");
  assert.equal(tooShortToSearch("😀", HEAVY_TAB_COUNT), true, "one character, two code units");
  assert.equal(tooShortToSearch("ab", HEAVY_TAB_COUNT), false);
  assert.equal(tooShortToSearch("", HEAVY_TAB_COUNT), false, "an empty box ends the search, it is not held back");
  assert.equal(tooShortToSearch("a", HEAVY_TAB_COUNT - 1), false, "a small list searches every letter");
});

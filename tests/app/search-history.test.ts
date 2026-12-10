// Pure tests for the remembered searches: what is recorded, trimmed, offered and completed.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  clampSearchHistoryLimit,
  inlineCompletion,
  matchingSearches,
  rememberSearch,
  removeSearch,
  trimSearches,
} from "../../src/app/search-history.ts";

test("Search history - a search goes on top, trimmed, once whatever its case, capped at the limit", () => {
  assert.deepEqual(rememberSearch([], "  mail  ", 100), ["mail"]);
  assert.deepEqual(rememberSearch(["b", "a"], "c", 100), ["c", "b", "a"]);
  assert.deepEqual(rememberSearch(["b", "Mail", "a"], "mail", 100), ["mail", "b", "a"], "the newer spelling wins");
  assert.deepEqual(rememberSearch(["b", "a"], "c", 2), ["c", "b"]);
  assert.deepEqual(rememberSearch(["c", "b", "a"], "d", 1), ["d"], "a list longer than the limit is cut too");
});

test("Search history - nothing to record returns undefined, so no write happens", () => {
  assert.equal(rememberSearch(["a"], "", 100), undefined);
  assert.equal(rememberSearch(["a"], "   ", 100), undefined);
  assert.equal(rememberSearch(["a"], "b", 0), undefined, "0 = no memory");
  assert.equal(rememberSearch(["mail", "a"], "mail", 100), undefined, "already on top");
});

test("Search history - trimming keeps the newest, removing drops one entry; unchanged is undefined", () => {
  assert.deepEqual(trimSearches(["c", "b", "a"], 2), ["c", "b"]);
  assert.deepEqual(trimSearches(["c", "b", "a"], 0), []);
  assert.equal(trimSearches(["c", "b"], 2), undefined);
  assert.equal(trimSearches([], 0), undefined);
  assert.deepEqual(removeSearch(["c", "b", "a"], "b"), ["c", "a"]);
  assert.equal(removeSearch(["c"], "x"), undefined);
});

test("Search history - the limit is a whole number from 0 to 1000, 100 when unreadable", () => {
  assert.equal(clampSearchHistoryLimit("250"), 250);
  assert.equal(clampSearchHistoryLimit(0), 0);
  assert.equal(clampSearchHistoryLimit("-5"), 0);
  assert.equal(clampSearchHistoryLimit(5000), 1000);
  assert.equal(clampSearchHistoryLimit("12.7"), 12);
  assert.equal(clampSearchHistoryLimit(""), 100);
  assert.equal(clampSearchHistoryLimit("abc"), 100);
  assert.equal(clampSearchHistoryLimit(undefined), 100);
});

test("Search history - the list offers entries starting with the typed text first, then those holding it", () => {
  const list = ["gmail inbox", "Mail", "maps", "invoice", "mail"];
  assert.deepEqual(matchingSearches(list, ""), list, "nothing typed: the newest, newest first");
  assert.deepEqual(matchingSearches(list, "ma"), ["Mail", "maps", "mail", "gmail inbox"]);
  assert.deepEqual(matchingSearches(list, "MAIL"), ["gmail inbox"], "what is typed already is not offered");
  assert.deepEqual(matchingSearches(list, "zz"), []);
  const many = Array.from({ length: 25 }, (_, index) => `mail ${index}`);
  assert.deepEqual(matchingSearches(many, ""), many.slice(0, 10), "the ten newest, however many are remembered");
  assert.deepEqual(matchingSearches(["gmail", ...many], "mail"), many.slice(0, 10), "the cut comes after the ordering");
});

test("Search history - the inline completion is the rest of the newest entry the typed text starts", () => {
  const list = ["gmail inbox", "Mail order", "maps"];
  assert.equal(inlineCompletion(list, "ma"), "il order", "newest first, case ignored; the typed letters stay");
  assert.equal(inlineCompletion(list, "map"), "s");
  assert.equal(inlineCompletion(list, "maps"), undefined, "nothing left to add");
  assert.equal(inlineCompletion(list, "inbox"), undefined, "a start, not a part");
  assert.equal(inlineCompletion(list, ""), undefined);
});

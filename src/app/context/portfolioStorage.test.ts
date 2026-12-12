import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalStorageMock, withMockWindow } from "../testUtils";
import {
  STORAGE_KEY, STORAGE_BACKUP_KEY, SAVED_BACKTESTS_KEY,
  clearPortfolioExtras, replacePortfolio, withPortfolioLock,
} from "./portfolioStorage";

test("a stale second view cannot overwrite holdings or backtests", async () => {
  const { localStorage, store } = createLocalStorageMock({ [STORAGE_KEY]: "original" });
  await withMockWindow({ localStorage: localStorage as Storage }, async () => {
    const save = (value: string) => withPortfolioLock(() => replacePortfolio("original", () => {
      localStorage.setItem(STORAGE_KEY, value);
      return true;
    }, [value]));
    assert.deepEqual(await Promise.all([save("edit"), save("refresh")]), ["saved", "conflict"]);
    assert.equal(store.get(STORAGE_KEY), "edit");
    assert.equal(store.get(SAVED_BACKTESTS_KEY), '["edit"]');
  });
});

test("a storage failure rolls back staged backtests", async () => {
  const { localStorage, store } = createLocalStorageMock({ [SAVED_BACKTESTS_KEY]: "old" });
  await withMockWindow({ localStorage: localStorage as Storage }, () => {
    assert.equal(replacePortfolio(null, () => false, ["new"]), "failed");
    assert.equal(store.get(SAVED_BACKTESTS_KEY), "old");
    assert.throws(() => replacePortfolio(null, () => { throw new Error("quota"); }, []));
    assert.equal(store.get(SAVED_BACKTESTS_KEY), "old");
  });
});

test("reset removes recovery data and backtests while preserving research and blank portfolio", () => {
  const { localStorage, store } = createLocalStorageMock({
    [STORAGE_KEY]: "blank", [SAVED_BACKTESTS_KEY]: "old", [STORAGE_BACKUP_KEY]: "old",
    "asset-helper:research-providers:v2": "keep", "asset-helper:chart-cache:v5": "remove",
  });
  clearPortfolioExtras({ ...localStorage, length: store.size, key: i => [...store.keys()][i] ?? null });
  assert.deepEqual([...store.values()], ["blank", "keep"]);
});

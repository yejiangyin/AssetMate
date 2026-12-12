export const STORAGE_KEY = "asset-helper:v2";
export const STORAGE_BACKUP_KEY = "asset-helper:v2:backup";
export const SAVED_BACKTESTS_KEY = "asset-helper:saved-backtests:v1";

// All extension views share this lock. Compare the original serialized value
// inside the lock so a delayed refresh cannot replace a newer portfolio.
export async function withPortfolioLock<T>(work: () => T | Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request(STORAGE_KEY, work);
  return work();
}

export function readPortfolioRaw(): string | null {
  return window.localStorage.getItem(STORAGE_KEY);
}

export function replacePortfolio(
  expected: string | null,
  write: () => boolean,
  backtests?: unknown[],
) {
  const storage = window.localStorage;
  if (readPortfolioRaw() !== expected) return "conflict";
  const previous = storage.getItem(SAVED_BACKTESTS_KEY);
  if (backtests) storage.setItem(SAVED_BACKTESTS_KEY, JSON.stringify(backtests.slice(0, 8)));
  let committed = false;
  try {
    committed = write();
    if (committed) return "saved";
    return "failed";
  } finally {
    if (backtests && !committed) {
      if (previous === null) storage.removeItem(SAVED_BACKTESTS_KEY);
      else storage.setItem(SAVED_BACKTESTS_KEY, previous);
    }
  }
}

export function clearPortfolioExtras(storage: Storage) {
  const keys = [STORAGE_BACKUP_KEY, SAVED_BACKTESTS_KEY];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith("asset-helper:") && key !== STORAGE_KEY && !key.startsWith("asset-helper:research-")) {
      keys.push(key);
    }
  }
  for (const key of new Set(keys)) storage.removeItem(key);
}

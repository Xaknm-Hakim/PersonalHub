/**
 * localStorage access that never throws. Browsers throw on access when site
 * data is blocked, in some private modes, or when the quota is full; UI
 * preferences must degrade to defaults rather than crash the page.
 */
export function browserStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function readPreference(key: string): string | null {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): boolean {
  try {
    const store = browserStorage();
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

const LEGACY_KEYS: Record<string, string> = {
  projects: "applens-projects",
  "active-project": "applens-active-project",
  "target-url": "applens-target-url",
  "test-cases": "applens-test-cases",
  "console-logs": "applens-console-logs",
  screenshots: "applens-screenshots",
  videos: "applens-videos",
  reports: "applens-reports",
};

export function userStorageKey(userId: string, baseKey: string): string {
  return `applens-u-${userId}-${baseKey}`;
}

/** One-time move of pre-auth shared localStorage into the first logged-in user on this browser. */
export function migrateLegacyStorage(userId: string, baseKey: string): void {
  const scopedKey = userStorageKey(userId, baseKey);
  if (localStorage.getItem(scopedKey) !== null) return;

  const legacyKey = LEGACY_KEYS[baseKey];
  if (!legacyKey) return;

  const legacyValue = localStorage.getItem(legacyKey);
  if (legacyValue === null) return;

  localStorage.setItem(scopedKey, legacyValue);
  localStorage.removeItem(legacyKey);
}

export function readUserStorage<T>(userId: string, baseKey: string, fallback: T): T {
  migrateLegacyStorage(userId, baseKey);
  try {
    const raw = localStorage.getItem(userStorageKey(userId, baseKey));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeUserStorage<T>(userId: string, baseKey: string, value: T): void {
  localStorage.setItem(userStorageKey(userId, baseKey), JSON.stringify(value));
}

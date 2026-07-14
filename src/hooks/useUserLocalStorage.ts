import { useCallback, useEffect, useState } from "react";
import { readUserStorage, userStorageKey, writeUserStorage } from "../services/userStorage";

export function useUserLocalStorage<T>(
  userId: string | null,
  baseKey: string,
  initialValue: T,
) {
  const [storedValue, setStoredValue] = useState<T>(initialValue);

  useEffect(() => {
    if (!userId) {
      setStoredValue(initialValue);
      return;
    }
    setStoredValue(readUserStorage(userId, baseKey, initialValue));
  }, [userId, baseKey]);

  const setValue = useCallback(
    (value: T | ((prev: T) => T)) => {
      if (!userId) return;
      setStoredValue((prev) => {
        const next = value instanceof Function ? value(prev) : value;
        writeUserStorage(userId, baseKey, next);
        return next;
      });
    },
    [userId, baseKey],
  );

  useEffect(() => {
    if (!userId) return;
    const storageKey = userStorageKey(userId, baseKey);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue) {
        setStoredValue(JSON.parse(e.newValue) as T);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [userId, baseKey]);

  return [storedValue, setValue] as const;
}

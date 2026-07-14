import { screenshotDbName } from "./mediaStorageScope";
const STORE = "images";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(screenshotDbName(), DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error("Failed to open screenshot database."));
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
  });
}

/** Decode data URLs without fetch() — fetch() truncates large base64 payloads in some browsers. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) {
    throw new Error("Invalid image data.");
  }

  const header = dataUrl.slice(0, comma);
  const base64 = dataUrl.slice(comma + 1);
  const mime = header.match(/:(.*?);/)?.[1] ?? "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new Blob([bytes], { type: mime });
}

export function readPngDimensions(buffer: ArrayBuffer): { width: number; height: number } | null {
  const view = new DataView(buffer);
  if (view.byteLength < 24) return null;
  const signature = view.getUint32(0);
  if (signature !== 0x89504e47) return null;
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
  };
}

export async function saveScreenshotBlob(id: string, dataUrl: string): Promise<Blob> {
  const blob = dataUrlToBlob(dataUrl);
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Failed to save screenshot."));
    tx.objectStore(STORE).put(blob, id);
  });

  return blob;
}

export async function getScreenshotBlob(id: string): Promise<Blob | null> {
  const db = await openDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(id);
    request.onsuccess = () => resolve((request.result as Blob | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Failed to read screenshot."));
  });
}

export async function deleteScreenshotBlob(id: string): Promise<void> {
  const db = await openDb();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Failed to delete screenshot."));
    tx.objectStore(STORE).delete(id);
  });
}

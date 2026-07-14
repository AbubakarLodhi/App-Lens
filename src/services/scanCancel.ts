export class ScanCancelledError extends Error {
  constructor(message = "Scan cancelled") {
    super(message);
    this.name = "ScanCancelledError";
  }
}

export function isScanCancelledError(err: unknown): boolean {
  return err instanceof ScanCancelledError;
}

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ScanCancelledError();
  }
}

/** Carries gRPC's DEADLINE_EXCEEDED code, so it is reported like any other storage failure. */
export class StorageTimeoutError extends Error {
  code = 4;
}

/** Firestore retries internally for a minute or more; stop waiting long before the request times out. */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new StorageTimeoutError(`Storage did not respond within ${ms} ms.`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs storage reads a page can do without. A slow or failing read gives `fallback`, and reads then
 * pause briefly so an outage does not add the full wait to every request.
 */
export function createOptionalReader({ timeoutMs = 4000, pauseMs = 15_000 } = {}) {
  let pausedUntil = 0;
  return async function readOptional<T, F>(label: string, read: () => Promise<T>, fallback: F): Promise<T | F> {
    if (Date.now() < pausedUntil) return fallback;
    const work = read();
    // A read that succeeds late, such as the first one on a cold server, ends the pause.
    work.then(() => { pausedUntil = 0; }, () => undefined);
    try {
      return await withTimeout(work, timeoutMs);
    } catch (err) {
      console.error(`${label} unavailable; continuing without it:`, err);
      pausedUntil = Date.now() + pauseMs;
      return fallback;
    }
  };
}

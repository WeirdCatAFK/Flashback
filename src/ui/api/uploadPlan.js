export const RETRY_WAITS_MS = [1000, 2000, 4000, 8000, 16000];
export const STALL_LIMIT_MS = 5 * 60 * 1000;
export const PARALLEL_CHUNKS = 3;

/** The byte ranges of the chunks of a file. An empty file is one empty chunk, so it still uploads. */
export function chunkRanges(size, chunkSize) {
  const count = Math.max(1, Math.ceil(size / chunkSize));
  return Array.from({ length: count }, (_, index) => ({
    index,
    start: index * chunkSize,
    end: Math.min(size, (index + 1) * chunkSize),
  }));
}

export const pollWait = (attempt) => Math.min(5000, 1000 * (attempt + 1));

/** A failure that a later try can fix: a lost connection, a busy or restarting server, or a rate limit. */
export const isRetryable = (err) => err?.status === undefined || err.status >= 500 || err.status === 408 || err.status === 429;

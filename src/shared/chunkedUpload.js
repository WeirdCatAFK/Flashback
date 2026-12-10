/**
 * The chunked-upload protocol of /api/uploads, independent of where the bytes come from and how they travel.
 * The UI drives it with fetch and a File; Electron main drives it with fetch and a file on disk.
 */
export const RETRY_WAITS_MS = [1000, 2000, 4000, 8000, 16000];
export const STALL_LIMIT_MS = 5 * 60 * 1000;
export const PARALLEL_CHUNKS = 3;
/** How long a server may stay busy (503) while it imports, as when it swaps in a whole vault. */
export const IMPORT_BUSY_LIMIT_MS = 60 * 60 * 1000;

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

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs fn again after each failure that a later try can fix, with longer waits, and gives up after the last wait. */
export async function withRetries(fn, sleep = wait) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_WAITS_MS.length) throw err;
      await sleep(RETRY_WAITS_MS[attempt]);
    }
  }
}

/** Runs fn on every item, a few at a time, and returns the errors instead of stopping at the first. */
async function inParallel(items, fn) {
  const errors = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (err) {
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_CHUNKS, items.length) }, worker));
  return errors;
}

/**
 * Opens an upload session, sends the chunks, then waits for the server to import the file and returns the import's result.
 * It sends a lost chunk again, and after a long outage only the missing chunks. onProgress gets 0 to 100.
 * http.request(method, path, body) and http.sendBytes(method, path, bytes, headers) throw errors that carry .status.
 * An error from opening the session is thrown with phase "open", so the caller can fall back for an older server.
 */
export async function runChunkedUpload({ size, name, target, readChunk, sha256, http, onProgress = () => {}, sleep = wait, now = Date.now }) {
  let session;
  try {
    session = await withRetries(() => http.request("POST", "/api/uploads", { name, size, target }), sleep);
  } catch (err) {
    err.phase = "open";
    throw err;
  }

  const base = `/api/uploads/${session.id}`;
  const ranges = chunkRanges(size, session.chunkSize);
  const received = new Set();
  const report = () => {
    const bytes = ranges.filter((r) => received.has(r.index)).reduce((sum, r) => sum + r.end - r.start, 0);
    onProgress(size ? Math.min(99, Math.floor((bytes / size) * 100)) : 99);
  };
  const send = async ({ index, start, end }) => {
    const bytes = await readChunk(start, end);
    const hash = await sha256(bytes);
    await withRetries(() => http.sendBytes("PUT", `${base}/${index}`, bytes, hash ? { "X-Flashback-Chunk-Sha256": hash } : {}), sleep);
    received.add(index);
    report();
  };

  try {
    let lastProgress = now();
    while (received.size < ranges.length) {
      const before = received.size;
      const errors = await inParallel(ranges.filter((r) => !received.has(r.index)), send);
      const fatal = errors.find((err) => !isRetryable(err));
      if (fatal) throw fatal;
      if (!errors.length) break;
      const state = await withRetries(() => http.request("GET", base), sleep);
      for (const index of state.received ?? []) received.add(index);
      if (received.size > before) lastProgress = now();
      else if (now() - lastProgress >= STALL_LIMIT_MS) throw errors[0];
      else await sleep(RETRY_WAITS_MS.at(-1));
    }

    onProgress(100);
    await withRetries(() => http.request("POST", `${base}/complete`), sleep);
    const importStarted = now();
    for (let attempt = 0; ; attempt += 1) {
      let state;
      try {
        state = await withRetries(() => http.request("GET", base), sleep);
      } catch (err) {
        if (err?.status !== 503 || now() - importStarted >= IMPORT_BUSY_LIMIT_MS) throw err;
        await sleep(pollWait(attempt));
        continue;
      }
      if (state.state === "done") return state.result;
      if (state.state === "failed") throw new Error(state.error);
      await sleep(pollWait(attempt));
    }
  } catch (err) {
    http.request("DELETE", base).catch(() => {});
    throw err;
  }
}

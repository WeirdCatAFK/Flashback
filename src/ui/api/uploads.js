import { request, sendBytes, uploadWithProgress } from "./client.js";
import { chunkRanges, isRetryable, pollWait, PARALLEL_CHUNKS, RETRY_WAITS_MS, STALL_LIMIT_MS } from "./uploadPlan.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetries(fn, sleep) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryable(err) || attempt >= RETRY_WAITS_MS.length) throw err;
      await sleep(RETRY_WAITS_MS[attempt]);
    }
  }
}

async function sha256(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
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

/** An older server has no upload sessions. It takes the whole file in one request, as before. */
function uploadWhole(file, target, onProgress) {
  const form = new FormData();
  form.append("file", file);
  form.append("name", file.name);
  if (target.kind === "document") {
    form.append("parentPath", target.parentPath ?? "");
    return uploadWithProgress("/api/documents/import", form, onProgress);
  }
  form.append("targetPath", target.targetPath ?? "");
  return uploadWithProgress("/api/documents/import/zip", form, onProgress);
}

/**
 * Uploads a file in chunks, then waits for the server to import it, and returns the result of the import.
 * It sends a lost chunk again, and after a long outage only the missing chunks. onProgress gets 0 to 100.
 */
export async function uploadFile(file, target, onProgress = () => {}, { sleep = wait, now = Date.now } = {}) {
  let session;
  try {
    session = await withRetries(() => request("POST", "/api/uploads", { name: file.name, size: file.size, target }), sleep);
  } catch (err) {
    if (err.code === 404) return uploadWhole(file, target, onProgress);
    throw err;
  }

  const base = `/api/uploads/${session.id}`;
  const ranges = chunkRanges(file.size, session.chunkSize);
  const received = new Set();
  const report = () => {
    const bytes = ranges.filter((r) => received.has(r.index)).reduce((sum, r) => sum + r.end - r.start, 0);
    onProgress(file.size ? Math.min(99, Math.floor((bytes / file.size) * 100)) : 99);
  };
  const send = async ({ index, start, end }) => {
    const bytes = await file.slice(start, end).arrayBuffer();
    const hash = await sha256(bytes);
    await withRetries(() => sendBytes("PUT", `${base}/${index}`, bytes, hash ? { "X-Flashback-Chunk-Sha256": hash } : {}), sleep);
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
      const state = await withRetries(() => request("GET", base), sleep);
      for (const index of state.received ?? []) received.add(index);
      if (received.size > before) lastProgress = now();
      else if (now() - lastProgress >= STALL_LIMIT_MS) throw errors[0];
      else await sleep(RETRY_WAITS_MS.at(-1));
    }

    onProgress(100);
    await withRetries(() => request("POST", `${base}/complete`), sleep);
    for (let attempt = 0; ; attempt += 1) {
      const state = await withRetries(() => request("GET", base), sleep);
      if (state.state === "done") return state.result;
      if (state.state === "failed") throw new Error(state.error);
      await sleep(pollWait(attempt));
    }
  } catch (err) {
    request("DELETE", base).catch(() => {});
    throw err;
  }
}

/**
 * Moves a vault onto a Flashback server: the local API writes a bundle, main uploads it in chunks, then checks the server holds the same counts.
 * Main does the transfer, so a remote token never reaches the renderer. Plain Node: no Electron import, so tests run it directly.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import AdmZip from "adm-zip";
import { runChunkedUpload, wait } from "../shared/chunkedUpload.js";

function migrationError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

const sameCounts = (a, b) => ["documents", "cards", "reviews"].every((k) => Number(a?.[k]) === Number(b?.[k]));

/** Reads bundle.json without unpacking the rest. */
export function readBundleMeta(file) {
  const entry = new AdmZip(file).getEntry("bundle.json");
  if (!entry) throw migrationError("not-a-bundle", "This file is not a Flashback vault bundle.");
  return JSON.parse(entry.getData().toString("utf8"));
}

/** How long each kind of request may go unanswered. A chunk is 8 MB, so it gets room for a slow uplink; packing a large vault takes minutes. */
export const TIMEOUTS = { request: 60_000, chunk: 300_000, bundle: 600_000 };

/** Fetches with a time limit, so a server that stops answering becomes an error instead of a wait that never ends. */
function timedFetch(fetchImpl, ms) {
  return async (url, init = {}) => {
    const timer = new AbortController();
    const clock = setTimeout(() => timer.abort(), ms);
    const signal = init.signal ? AbortSignal.any([init.signal, timer.signal]) : timer.signal;
    try {
      return await fetchImpl(url, { ...init, signal });
    } catch (err) {
      if (timer.signal.aborted && !init.signal?.aborted) {
        throw migrationError("timeout", `${new URL(url).host} did not answer within ${Math.round(ms / 1000)} seconds. Check that it is running and reachable, then try again.`);
      }
      throw err;
    } finally {
      clearTimeout(clock);
    }
  };
}

export function createMigrationClient({ fetchImpl = fetch, sleep = wait, timeouts = {} } = {}) {
  const limits = { ...TIMEOUTS, ...timeouts };
  const requestFetch = timedFetch(fetchImpl, limits.request);
  const chunkFetch = timedFetch(fetchImpl, limits.chunk);
  const bundleFetch = timedFetch(fetchImpl, limits.bundle);
  /** A JSON client for one server. A token that stops working mid-job can hand over to fallbackToken. */
  function httpFor({ url, token, fallbackToken = null }) {
    let current = token;
    const send = async (method, p, init, fetcher = requestFetch) => {
      let res = await fetcher(`${url}${p}`, { method, ...init, headers: { Authorization: `Bearer ${current}`, ...init.headers } });
      if (res.status === 401 && fallbackToken && current !== fallbackToken) {
        current = fallbackToken;
        res = await fetcher(`${url}${p}`, { method, ...init, headers: { Authorization: `Bearer ${current}`, ...init.headers } });
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw Object.assign(new Error(body.error ?? body.message ?? `Server responded ${res.status}.`), { status: res.status, code: res.status });
      }
      return res.json();
    };
    return {
      request: (method, p, body = null) => send(method, p, body === null ? { headers: {} } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      sendBytes: (method, p, bytes, headers = {}) => send(method, p, { headers: { "Content-Type": "application/octet-stream", ...headers }, body: bytes }, chunkFetch),
    };
  }

  /** What the server reports before a migration, plus the role of this token there. Refuses a token that is not the Author's. */
  async function preflight(target) {
    const http = httpFor(target);
    const identity = await http.request("GET", "/api/identity");
    if (identity?.account?.role !== "author") {
      throw migrationError("not-author", "This token does not belong to the server's Author. Use the author token printed on the server's first start.");
    }
    return { ...(await http.request("GET", "/api/vault/migration")), role: identity.account.role };
  }

  /** Saves a vault bundle from a Flashback API to destFile. onProgress gets 0 to 100 when the size is known. */
  async function downloadBundle(sourceConn, destFile, { onProgress = () => {}, signal } = {}) {
    const res = await bundleFetch(`${sourceConn.url}/api/vault/migration-bundle`, {
      headers: { Authorization: `Bearer ${sourceConn.token}` },
      signal,
    });
    if (!res.ok) throw Object.assign(new Error(`The vault could not be bundled (${res.status}).`), { status: res.status });
    const total = Number(res.headers.get("content-length")) || 0;
    let received = 0;
    const counter = new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (total) onProgress(Math.min(99, Math.floor((received / total) * 100)));
        controller.enqueue(chunk);
      },
    });
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    await pipeline(Readable.fromWeb(res.body.pipeThrough(counter)), fs.createWriteStream(destFile));
    onProgress(100);
    return { file: destFile, size: fs.statSync(destFile).size };
  }

  /** Uploads a bundle to a server's vault target and returns the import's result. */
  async function uploadBundle(target, file, { onProgress = () => {} } = {}) {
    const size = fs.statSync(file).size;
    const handle = await fs.promises.open(file, "r");
    try {
      return await runChunkedUpload({
        size,
        name: path.basename(file),
        target: { kind: "vault" },
        readChunk: async (start, end) => {
          const buffer = Buffer.alloc(end - start);
          await handle.read(buffer, 0, buffer.length, start);
          return buffer;
        },
        sha256: async (bytes) => crypto.createHash("sha256").update(bytes).digest("hex"),
        http: httpFor(target),
        onProgress,
        sleep,
      });
    } finally {
      await handle.close();
    }
  }

  /** Checks a bundle against a target before sending it, so a refusal comes before a long upload. */
  function assertFits(status, meta, size) {
    if (!status.empty) throw migrationError("not-empty", "This server already holds a vault. Move into a new, empty server.");
    if (Number(meta.formatVersion ?? 0) > Number(status.formatVersion ?? 0)) {
      throw migrationError("newer-format", "This vault was saved by a newer Flashback than the server runs. Update the server first.");
    }
    if (status.maxUpload && size > status.maxUpload) {
      throw migrationError("too-large", "The vault is larger than the server's upload limit.", { size, limit: status.maxUpload });
    }
    const remaining = status.storage?.remaining;
    if (remaining != null && size > remaining) {
      throw migrationError("no-space", "The server does not have room for this vault.", { size, remaining });
    }
  }

  /** Sends a bundle file to a server and checks the counts afterwards. Used for a local vault and for a downloaded bundle alike. */
  async function sendBundle({ file, target, onEvent = () => {} }) {
    const meta = readBundleMeta(file);
    onEvent({ phase: "preflight" });
    const before = await preflight(target);
    assertFits(before, meta, fs.statSync(file).size);

    onEvent({ phase: "upload", percent: 0 });
    let importing = false;
    const result = await uploadBundle(target, file, {
      onProgress: (percent) => {
        if (percent >= 100 && !importing) {
          importing = true;
          onEvent({ phase: "import" });
        } else if (!importing) onEvent({ phase: "upload", percent });
      },
    });
    if (!importing) onEvent({ phase: "import" });

    onEvent({ phase: "verify" });
    const after = await httpFor(target).request("GET", "/api/vault/migration");
    if (!sameCounts(meta.counts, after.counts)) {
      throw migrationError("mismatch", "The server does not hold everything that was sent.", { expected: meta.counts, actual: after.counts });
    }
    return { counts: after.counts, result, meta };
  }

  /**
   * Moves the vault behind source (the local API) to target (an empty server). archive runs only after the counts match.
   * Events: preflight, bundle, upload (with percent), import, verify, done.
   */
  async function migrate({ source, target, tmpDir, onEvent = () => {}, archive = async () => {} }) {
    onEvent({ phase: "preflight" });
    const status = await preflight(target);
    if (!status.empty) throw migrationError("not-empty", "This server already holds a vault. Move into a new, empty server.");

    const file = path.join(tmpDir, `migration-${Date.now()}.zip`);
    try {
      onEvent({ phase: "bundle", percent: 0 });
      await downloadBundle(source, file, { onProgress: (percent) => onEvent({ phase: "bundle", percent }) });
      const { counts, meta } = await sendBundle({
        file,
        target,
        onEvent: (e) => { if (e.phase !== "preflight") onEvent(e); },
      });
      const local = await httpFor(source).request("GET", "/api/vault/migration");
      if (!sameCounts(meta.counts, local.counts)) {
        throw migrationError("changed-during-move", "This vault changed while it was moving, so the server is missing the latest changes. Your local vault was not archived.", { expected: local.counts, actual: counts });
      }
      await archive();
      onEvent({ phase: "done" });
      return { counts };
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  return { preflight, downloadBundle, uploadBundle, sendBundle, migrate };
}

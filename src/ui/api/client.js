import { readEtag } from "../../shared/etag.js";
import { wait, withRetries } from "./uploadPlan.js";

const RANGE_BYTES = 8 * 1024 * 1024;
const PROBE_BYTES = 64 * 1024;
const MAX_RESTARTS = 3;

let baseUrl = null;
let apiToken = null;

let connectionId = 0;

export function initClient(url, token = null) {
  baseUrl = url;
  apiToken = token || null;
  connectionId += 1;
}

export function getConnectionId() {
  return connectionId;
}

export function getBaseUrl() {
  return baseUrl;
}

export function getToken() {
  return apiToken;
}

function authHeaders(extra = {}) {
  return apiToken
    ? { ...extra, Authorization: `Bearer ${apiToken}` }
    : { ...extra };
}

export function appendToken(url) {
  if (!apiToken) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}token=${encodeURIComponent(apiToken)}`;
}

export async function pingApi() {
  if (!baseUrl) return false;
  try {
    const res = await fetch(`${baseUrl}/`, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}

async function failure(res) {
  const err = await res.json().catch(() => ({ error: res.statusText }));
  return Object.assign(new Error(err.error ?? res.statusText), {
    status: res.status,
    code: err.code,
    etag: err.etag,
    items: err.items,
  });
}

export async function request(method, path, body = null) {
  const options = {
    method,
    headers: authHeaders({ "Content-Type": "application/json" }),
  };
  if (body !== null) options.body = JSON.stringify(body);

  const res = await fetch(`${baseUrl}${path}`, options);
  if (!res.ok) throw await failure(res);
  return res.json();
}

export async function sendBytes(method, path, bytes, headers = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: authHeaders({ "Content-Type": "application/octet-stream", ...headers }),
    body: bytes,
  });
  if (!res.ok) throw await failure(res);
  return res.json();
}

export async function requestWithEtag(method, path) {
  const options = { method, headers: authHeaders() };
  const res = await fetch(`${baseUrl}${path}`, options);
  if (res.status === 404) return { data: null, etag: null };
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw Object.assign(new Error(err.error ?? res.statusText), { status: res.status });
  }
  return { data: await res.json(), etag: readEtag(res.headers) };
}

/**
 * Downloads a file in ranges, so a dropped connection costs one range and not the whole file.
 * A file that changes midway starts the download over. A server without ranges sends the whole file.
 * known is a copy from an earlier download: when its ETag still matches, only a small first range moves.
 */
export async function downloadInRanges(path, { sleep = wait, rangeSize = RANGE_BYTES, known = null, onDone = () => {} } = {}) {
  const get = (range, expected) => withRetries(async () => {
    const res = await fetch(`${baseUrl}${path}`, { headers: authHeaders(range ? { Range: range } : {}) });
    if (res.status === 416) return { res, bytes: null };
    if (!res.ok) throw await failure(res);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const sameFile = !expected || res.headers.get("ETag") === expected.etag;
    if (res.status === 206 && sameFile && expected && bytes.byteLength !== expected.length) throw new TypeError("A range arrived cut short.");
    return { res, bytes };
  }, sleep);
  const done = (res, buffer) => {
    onDone({ etag: res.headers.get("ETag"), buffer });
    return buffer;
  };
  const whole = async () => {
    const { res, bytes } = await get(null);
    return done(res, bytes.buffer);
  };
  const firstSize = known ? Math.min(PROBE_BYTES, Math.floor(rangeSize / 2)) : rangeSize;

  for (let restart = 0; restart <= MAX_RESTARTS; restart += 1) {
    const first = await get(`bytes=0-${firstSize - 1}`);
    if (!first.bytes) return whole();
    const etag = first.res.headers.get("ETag");
    if (known && etag && etag === known.etag) return known.buffer;
    if (first.res.status !== 206) return done(first.res, first.bytes.buffer);
    const total = Number(first.res.headers.get("Content-Range")?.split("/")[1]);
    if (!Number.isInteger(total)) return whole();

    const out = new Uint8Array(total);
    out.set(first.bytes, 0);
    let changed = false;
    for (let start = first.bytes.byteLength; start < total && !changed; start += rangeSize) {
      const end = Math.min(total, start + rangeSize);
      const part = await get(`bytes=${start}-${end - 1}`, { etag, length: end - start });
      changed = !part.bytes || part.res.status !== 206 || part.res.headers.get("ETag") !== etag;
      if (!changed) out.set(part.bytes, start);
    }
    if (!changed) return done(first.res, out.buffer);
  }
  return whole();
}

export async function download(path) {
  const res = await fetch(`${baseUrl}${path}`, { headers: authHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw Object.assign(new Error(err.error ?? res.statusText), { status: res.status });
  }
  return res.blob();
}

export function isStale(err) {
  return err?.status === 409 && err?.code === "stale";
}

export function isItemConflict(err) {
  return err?.status === 409 && err?.code === "item_conflict";
}

export async function upload(path, formData) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    body: formData,
    headers: authHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw Object.assign(new Error(err.error ?? res.statusText), {
      status: res.status,
    });
  }
  return res.json();
}

export function uploadWithProgress(path, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${baseUrl}${path}`);
    if (apiToken) xhr.setRequestHeader("Authorization", `Bearer ${apiToken}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          resolve({});
        }
      } else {
        try {
          reject(
            Object.assign(new Error(JSON.parse(xhr.responseText).error), {
              status: xhr.status,
            }),
          );
        } catch {
          reject(new Error(xhr.statusText));
        }
      }
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(formData);
  });
}

import { request, sendBytes, uploadWithProgress } from "./client.js";
import { runChunkedUpload, wait } from "../../shared/chunkedUpload.js";

async function sha256(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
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
  try {
    return await runChunkedUpload({
      size: file.size,
      name: file.name,
      target,
      readChunk: async (start, end) => file.slice(start, end).arrayBuffer(),
      sha256,
      http: { request, sendBytes },
      onProgress,
      sleep,
      now,
    });
  } catch (err) {
    if (err.phase === "open" && err.code === 404) return uploadWhole(file, target, onProgress);
    throw err;
  }
}

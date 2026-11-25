/** Saves a text body with its highlights. A failed read stops the save, because a write without the sidecar would erase the cards and tags. */
export async function saveText({ path, body, etag, seen, force = false, reconcile, transform, readFile, updateFile }) {
  const read = (await readFile(path)).metadata ?? {};
  const base = transform ? transform(read) : read;
  const existing = base.highlights ?? [];
  const { highlights: shown } = reconcile(existing);
  const shownIds = new Set(shown.map((h) => h.id));
  const unseen = existing.filter((h) => !seen.has(h.id) && !shownIds.has(h.id));
  const metadata = { ...base, highlights: [...shown, ...unseen] };
  const res = await updateFile(path, body, metadata, { ifMatch: force ? undefined : etag });
  return { etag: res?.etag ?? null, metadata, shownIds };
}

/** A draft keeps the version that it started from, so a newer document on the server is a conflict. */
export function draftOf(draft, data) {
  return { body: draft.content, etag: draft.etag, metadata: data?.metadata ?? {} };
}

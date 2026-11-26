import { diffHighlights } from './highlightSaver.js';
import { mergeRegistry } from './highlightAnchors.js';

const KEPT_ATTEMPTS = 5;

const changeOf = (shown, mine) => diffHighlights(shown, mine) ?? ((list) => list);

/** Saves a text body with the highlights that changed since the editor showed them. The rest of the sidecar stays. */
export async function saveText({ path, body, marks, base, shown, transform, saveDocument }) {
  const mine = mergeRegistry(new Map(marks), shown);
  const change = diffHighlights(shown, mine);
  base.sent = [...(base.sent ?? []), { body, shown: mine }].slice(-KEPT_ATTEMPTS);
  const { etag, metadata } = await saveDocument(path, { base, body }, (read) => {
    const meta = transform ? transform(read) : read;
    return change ? { ...meta, highlights: change(meta.highlights ?? []) } : meta;
  });
  return { metadata, saved: { body, marks, base: { body, norm: body, etag }, shown: mine } };
}

/** Finds the text of a save whose answer got lost. That text becomes the base of the next save. */
export function ownSave(base, data) {
  const attempt = base.sent?.findLast((sent) => sent.body === data.content);
  if (!attempt) return null;
  return { base: { body: attempt.body, norm: attempt.body, etag: data.etag ?? null }, shown: attempt.shown };
}

/**
 * Puts the edits of an editor on the highlights that the server has now.
 * The baseline holds what the next save compares with. A highlight that the editor cannot paint is not in it, so it stays.
 */
export function rebaseHighlights(shown, marks, fresh) {
  const mine = mergeRegistry(new Map(marks), shown);
  const paint = changeOf(shown, mine)(fresh);
  const mineById = new Map(mine.map((h) => [h.id, h]));
  const freshById = new Map(fresh.map((h) => [h.id, h]));
  const claimed = new Set([...shown, ...mine].map((h) => h.id));
  const baseline = (painted) => [
    ...shown
      .filter((h) => painted.has(h.id) || !mineById.has(h.id))
      .map((h) => (mineById.get(h.id) === h ? freshById.get(h.id) ?? h : h)),
    ...fresh.filter((h) => !claimed.has(h.id) && painted.has(h.id)),
  ];
  return { paint, baseline };
}

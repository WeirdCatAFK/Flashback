const TEXT_SNAPSHOT_LIMIT = 240;

export function snapshot(text) {
  const trimmed = (text ?? '').trim();
  return trimmed.length > TEXT_SNAPSHOT_LIMIT
    ? trimmed.slice(0, TEXT_SNAPSHOT_LIMIT - 1) + '…'
    : trimmed;
}

/** Finds a highlight at its offsets, or at the nearest place with its quote. The sidecar holds a long quote clipped. */
export function locateQuote(fullText, { start, end, text }) {
  if (typeof start !== 'number' || typeof end !== 'number') return null;
  if (!text || snapshot(fullText.slice(start, end)) === text) return { start, end: Math.min(end, fullText.length) };
  const clipped = text.length === TEXT_SNAPSHOT_LIMIT && text.endsWith('…');
  const needle = clipped ? text.slice(0, -1) : text;
  const before = fullText.lastIndexOf(needle, start);
  const after = fullText.indexOf(needle, start);
  if (before === -1 && after === -1) return null;
  const found = after === -1 || (before !== -1 && start - before <= after - start) ? before : after;
  return { start: found, end: Math.min(found + (clipped ? end - start : needle.length), fullText.length) };
}

/** The highlights of the marks that an editor shows. An entry that did not change keeps its date. */
export function mergeRegistry(current, existing = []) {
  const now = new Date().toISOString();
  const next = [];
  const seen = new Set();

  for (const entry of existing) {
    const live = entry?.id ? current.get(entry.id) : undefined;
    if (!live) continue;
    const shown = { ...live, color: live.color ?? entry.color ?? null, text: snapshot(live.text) };
    const changed = Object.keys(shown).some((name) => shown[name] !== entry[name]);
    next.push(changed ? { ...entry, ...shown, updatedAt: now } : entry);
    seen.add(entry.id);
  }

  for (const [id, live] of current) {
    if (seen.has(id)) continue;
    next.push({
      id,
      ...live,
      color: live.color ?? null,
      text: snapshot(live.text),
      createdAt: now,
      updatedAt: now,
      cardHashes: [],
      refIds: [],
    });
  }

  return next;
}

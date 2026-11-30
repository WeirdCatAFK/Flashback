const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = (value) => value;

function editOf(before, after) {
  const changed = {};
  for (const key of Object.keys(after)) if (!same(before[key], after[key])) changed[key] = after[key];
  return { after, changed };
}

/** The change from before to after, as a function on any list, or null when nothing changed. */
export function diffHighlights(before, after) {
  const was = new Map(before.map((h) => [h.id, h]));
  const kept = new Set(after.map((h) => h.id));
  const removed = new Set(before.filter((h) => !kept.has(h.id)).map((h) => h.id));
  const edits = new Map();
  for (const h of after) {
    if (!was.has(h.id)) edits.set(h.id, { after: h, changed: h });
    else if (!same(was.get(h.id), h)) edits.set(h.id, editOf(was.get(h.id), h));
  }
  if (!removed.size && !edits.size) return null;

  return (list) => {
    const present = new Set(list.map((h) => h.id));
    return [
      ...list.filter((h) => !removed.has(h.id)).map((h) => (edits.has(h.id) ? { ...h, ...edits.get(h.id).changed } : h)),
      ...[...edits.values()].map((e) => e.after).filter((h) => !present.has(h.id)),
    ];
  };
}

/**
 * Queues highlight edits as changes, and applies them to the list that the server has now.
 * A failed save keeps its changes, so a retry or a reload does not lose them.
 */
export function createHighlightSaver() {
  let known = [];
  let pending = [];
  let queue = Promise.resolve();

  const replay = (list) => pending.reduce((acc, step) => step.highlights(acc), list);

  const run = async (write) => {
    if (!pending.length) return null;
    const batch = [...pending];
    const saved = await write((meta) => batch.reduce((acc, step) => {
      const next = step.meta(acc);
      return { ...next, highlights: step.highlights(next.highlights ?? []) };
    }, meta));
    pending = pending.filter((step) => !batch.includes(step));
    known = replay(saved.highlights ?? []);
    return saved;
  };

  return {
    current: () => known,
    load(list) {
      known = replay(list);
      return known;
    },
    record(next, transform = null) {
      const highlights = diffHighlights(known, next);
      if (highlights || transform) pending.push({ highlights: highlights ?? identity, meta: transform ?? identity });
      known = next;
    },
    flush(write) {
      queue = queue.catch(() => {}).then(() => run(write));
      return queue;
    },
    discard() {
      pending = [];
    },
  };
}

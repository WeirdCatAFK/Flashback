/**
 * The one change between two texts, in UTF-16 units, or null when they are equal.
 * shortcut: two distant edits send the text between them, use several splices when that is common
 */
export function makeSplice(before, after) {
  if (before === after) return null;
  const shorter = Math.min(before.length, after.length);
  let at = 0;
  while (at < shorter && before.charCodeAt(at) === after.charCodeAt(at)) at += 1;
  let tail = 0;
  while (tail < shorter - at && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail += 1;
  return { at, remove: before.length - at - tail, insert: after.slice(at, after.length - tail), length: before.length };
}

export function applySplice(text, splice) {
  const { at, remove, insert } = splice ?? {};
  const valid = Number.isInteger(at) && Number.isInteger(remove) && typeof insert === 'string'
    && at >= 0 && remove >= 0 && at + remove <= text.length;
  if (!valid) throw new RangeError('The splice does not fit the text.');
  return text.slice(0, at) + insert + text.slice(at + remove);
}

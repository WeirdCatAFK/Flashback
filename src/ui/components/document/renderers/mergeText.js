import diff3 from 'diff3';

/** shortcut: no merge above 2 MB, raise the limit when the merge runs in a worker */
const MAX_LENGTH = 2_000_000;
const MAX_CHANGED_LINES = 1000;

/** Myers' edit distance with a limit, because diff3 takes minutes on texts that have little in common. */
function withinDistance(a, b, max) {
  const reach = new Int32Array(2 * max + 3);
  const mid = max + 1;
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && reach[mid + k - 1] < reach[mid + k + 1]);
      let x = down ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1;
      reach[mid + k] = x;
      if (x >= a.length && x - k >= b.length) return true;
    }
  }
  return false;
}

/** Merges two edits of one text by line. Returns null when both changed the same place. */
export function mergeText(base, mine, theirs) {
  if (mine === theirs || base === theirs) return mine;
  if (base === mine) return theirs;
  if (Math.max(base.length, mine.length, theirs.length) > MAX_LENGTH) return null;
  const [a, o, b] = [mine, base, theirs].map((text) => text.split('\n'));
  if (!withinDistance(o, a, MAX_CHANGED_LINES) || !withinDistance(o, b, MAX_CHANGED_LINES)) return null;
  const parts = diff3(a, o, b);
  return parts.some((part) => part.conflict) ? null : parts.flatMap((part) => part.ok).join('\n');
}

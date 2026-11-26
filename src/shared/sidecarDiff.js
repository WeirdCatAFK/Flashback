/** A sidecar change as a list of ops, so a save sends only what changed and conflicts only where two people changed the same field. */
const LISTS = { highlights: 'id', flashcards: 'globalHash' };
const SETS = ['tags', 'excludedTags'];
const KEYS = new Set(Object.values(LISTS));
const NEVER_CONFLICTS = new Set(['createdAt', 'updatedAt']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (object, name) => (Object.hasOwn(object, name) ? object[name] : undefined);
const keysOf = (object) => Object.keys(object).filter((name) => object[name] !== undefined);

function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => same(value, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const names = keysOf(a);
  return names.length === keysOf(b).length && names.every((name) => same(a[name], own(b, name)));
}

/** The items by key, or null when an item has no key or repeats one. */
function byKey(list, keyName) {
  if (list === undefined) return new Map();
  if (!Array.isArray(list)) return null;
  const map = new Map();
  for (const item of list) {
    const key = isObject(item) ? item[keyName] : null;
    if (typeof key !== 'string' || map.has(key)) return null;
    map.set(key, item);
  }
  return map;
}

function asSet(list) {
  if (list === undefined) return new Set();
  if (!Array.isArray(list) || list.some((value) => typeof value !== 'string')) return null;
  const set = new Set(list);
  return set.size === list.length ? set : null;
}

function changedFields(was, now) {
  const fields = [];
  for (const name of new Set([...keysOf(was), ...keysOf(now)])) {
    const before = own(was, name);
    const after = own(now, name);
    if (!same(before, after)) fields.push({ name, was: before, now: after });
  }
  return fields;
}

function diffList(list, was, now) {
  const ops = [];
  for (const [key, item] of now) {
    if (!was.has(key)) ops.push({ op: 'insert', list, item });
    else {
      const fields = changedFields(was.get(key), item);
      if (fields.length) ops.push({ op: 'edit', list, key, fields });
    }
  }
  for (const key of was.keys()) if (!now.has(key)) ops.push({ op: 'remove', list, key });
  return ops;
}

function diffSet(set, was, now) {
  const ops = [];
  const excluded = [...was].filter((value) => !now.has(value));
  const included = [...now].filter((value) => !was.has(value));
  if (excluded.length) ops.push({ op: 'exclude', set, values: excluded });
  if (included.length) ops.push({ op: 'include', set, values: included });
  return ops;
}

/** The ops that turn base into next. An absent list equals an empty one, and the order inside a list is not a change. */
export function diffSidecar(base, next) {
  const ops = [];
  for (const name of new Set([...keysOf(base), ...keysOf(next)])) {
    const before = own(base, name);
    const after = own(next, name);
    const isList = Object.hasOwn(LISTS, name);
    const read = isList ? (value) => byKey(value, LISTS[name]) : asSet;
    const was = isList || SETS.includes(name) ? read(before) : null;
    const now = was && after !== undefined ? read(after) : null;
    if (was && now) ops.push(...(isList ? diffList(name, was, now) : diffSet(name, was, now)));
    else if (!same(before, after)) ops.push({ op: 'field', name, was: before, now: after });
  }
  return ops;
}

function put(object, name, value) {
  if (value === undefined) delete object[name];
  else object[name] = value;
}

/** Applies ops to a copy. An op whose result already holds is a success, so a repeated request is safe. */
export function applyOps(sidecar, ops) {
  const next = { ...sidecar };
  const conflicts = [];
  const lists = new Map();

  const openList = (name) => {
    if (!lists.has(name)) lists.set(name, byKey(own(sidecar, name), LISTS[name]));
    return lists.get(name);
  };

  const applyItem = (op) => {
    const { list } = op;
    const items = openList(list);
    if (!items) {
      if (!conflicts.some((c) => c.list === list && c.key === undefined)) conflicts.push({ list });
      return;
    }
    if (op.op === 'remove') {
      items.delete(op.key);
      return;
    }
    const key = op.op === 'insert' ? op.item[LISTS[list]] : op.key;
    const current = items.get(key);
    if (op.op === 'insert') {
      if (!current) items.set(key, op.item);
      else if (changedFields(current, op.item).some(({ name }) => !NEVER_CONFLICTS.has(name))) conflicts.push({ list, key });
      return;
    }
    if (!current) {
      conflicts.push({ list, key });
      return;
    }
    const edited = { ...current };
    for (const { name, was, now } of op.fields) {
      const value = own(current, name);
      if (same(value, now)) continue;
      if (!same(value, was) && !NEVER_CONFLICTS.has(name)) conflicts.push({ list, key, field: name });
      else put(edited, name, now);
    }
    items.set(key, edited);
  };

  const applySetOp = (op) => {
    const current = own(next, op.set);
    if (current !== undefined && !Array.isArray(current)) {
      conflicts.push({ field: op.set });
      return;
    }
    const values = current ?? [];
    if (op.op === 'exclude') {
      if (current) next[op.set] = values.filter((value) => !op.values.includes(value));
    } else next[op.set] = [...values, ...op.values.filter((value) => !values.includes(value))];
  };

  const applyField = (op) => {
    const value = own(next, op.name);
    if (same(value, op.now)) return;
    if (!same(value, op.was)) conflicts.push({ field: op.name });
    else put(next, op.name, op.now);
  };

  for (const op of ops) {
    if (op.op === 'field') applyField(op);
    else if (op.set) applySetOp(op);
    else applyItem(op);
  }

  for (const [name, items] of lists) {
    if (items && (items.size || Object.hasOwn(sidecar, name))) next[name] = [...items.values()];
  }
  return { next, conflicts };
}

const isName = (value) => typeof value === 'string' && value !== '' && value !== '__proto__';

function checkOp(op) {
  if (!isObject(op)) return 'an op must be an object';
  if (op.op === 'field') return isName(op.name) ? null : 'a field op needs a name';
  if (op.op === 'include' || op.op === 'exclude') {
    if (!SETS.includes(op.set)) return `unknown set: ${op.set}`;
    return Array.isArray(op.values) && op.values.every((value) => typeof value === 'string') ? null : 'set values must be strings';
  }
  if (!['insert', 'edit', 'remove'].includes(op.op)) return `unknown op: ${op.op}`;
  if (typeof op.list !== 'string' || !Object.hasOwn(LISTS, op.list)) return `unknown list: ${op.list}`;
  if (op.op === 'insert') return isObject(op.item) && isName(op.item[LISTS[op.list]]) ? null : 'an inserted item needs its key';
  if (!isName(op.key)) return `${op.op} needs a key`;
  if (op.op === 'remove') return null;
  if (!Array.isArray(op.fields) || !op.fields.every((field) => isObject(field) && isName(field.name))) return 'an edit needs its fields';
  return op.fields.some((field) => KEYS.has(field.name)) ? 'an edit cannot change the key of an item' : null;
}

/** An error message when the ops of a request have a bad shape, or null. */
export function checkOps(ops) {
  if (!Array.isArray(ops)) return 'ops must be a list';
  for (const op of ops) {
    const error = checkOp(op);
    if (error) return error;
  }
  return null;
}

/** Applies what a user changed in a set to the current set, so a value that someone else added stays. */
export function mergeSet(before, after, current) {
  const kept = current.filter((value) => after.includes(value) || !before.includes(value));
  return [...kept, ...after.filter((value) => !before.includes(value) && !kept.includes(value))];
}

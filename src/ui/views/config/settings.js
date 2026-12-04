import { keybindingActions } from '../../utils/keybindings.js';

export const SECTIONS = [
  { id: 'study', scope: 'vault' },
  { id: 'look', scope: null },
  { id: 'keys', scope: null },
  { id: 'you', scope: null },
  { id: 'ai', scope: 'computer' },
  { id: 'server', scope: null},
  { id: 'about', scope: null },
];

export function sectionName(id, t) {
  switch (id) {
    case 'study': return t('Study');
    case 'look': return t('Appearance');
    case 'keys': return t('Keyboard');
    case 'you': return t('You');
    case 'ai': return t('AI assistant');
    case 'server': return t('Local server');
    case 'about': return t('About');
    default: return id;
  }
}

const wordsOf = (text) => text.split(/[^\p{L}\p{N}-]+/u).filter(Boolean);

export function matches(text, query) {
  const terms = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const words = wordsOf(String(text ?? '').toLowerCase());
  return terms.every((term) => words.some((w) => w.startsWith(term)));
}

export function changedShortcuts(map, t = (s) => s) {
  return keybindingActions(t)
    .flatMap((g) => g.actions)
    .filter((a) => JSON.stringify(map?.[a.id] ?? a.default) !== JSON.stringify(a.default))
    .length;
}

export const diaryAccessOf = (value) => (value === true || value === 'full' ? 'full' : value === 'summaries' ? 'summaries' : 'none');

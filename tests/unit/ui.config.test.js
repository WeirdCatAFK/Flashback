import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, sectionName, matches, changedShortcuts, diaryAccessOf } from '../../src/ui/views/config/settings.js';

const t = (s, vars = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));

describe('sections', () => {
  test('every section has a name', () => {
    for (const { id } of SECTIONS) assert.notEqual(sectionName(id, t), id);
  });
});

describe('matches', () => {
  test('every term must start a word of the text', () => {
    assert.ok(matches('New cards a day', 'new card'));
    assert.ok(!matches('New cards a day', 'new deck'));
    assert.ok(!matches('Host api network', 'ost'), 'a word’s middle (h-ost) does not match');
  });

  test('case and punctuation do not matter', () => {
    assert.ok(matches('Card order · Interleaved', 'INTER'));
    assert.ok(matches('sm-2 fsrs', 'sm-2'));
  });

  test('an empty query matches everything', () => {
    assert.ok(matches('Zoom', '   '));
    assert.ok(matches('', ''));
  });
});

describe('summaries', () => {
  test('changed shortcuts count only what differs from the default', () => {
    assert.equal(changedShortcuts({}), 0);
    assert.equal(changedShortcuts({ 'trainer.undo': ['Backspace'] }), 0);
    assert.equal(changedShortcuts({ 'trainer.undo': ['U'], 'nav.decks': ['Ctrl+D'] }), 2);
  });

  test('diary access reads the legacy boolean', () => {
    assert.equal(diaryAccessOf(true), 'full');
    assert.equal(diaryAccessOf('summaries'), 'summaries');
    assert.equal(diaryAccessOf(undefined), 'none');
  });
});

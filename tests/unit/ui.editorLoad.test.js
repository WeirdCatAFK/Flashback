import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let Editor, StarterKit, loadWithoutHistory;
const dom = new JSDOM('<!doctype html><body></body>');
const globals = ['window', 'document', 'navigator', 'Node', 'HTMLElement', 'getComputedStyle', 'MutationObserver'];

before(async () => {
  for (const name of globals) Object.defineProperty(globalThis, name, { value: dom.window[name] ?? dom.window, configurable: true, writable: true });
  ({ Editor } = await import('@tiptap/core'));
  ({ default: StarterKit } = await import('@tiptap/starter-kit'));
  ({ loadWithoutHistory } = await import('../../src/ui/components/document/renderers/editorLoad.js'));
});
after(() => { for (const name of globals) delete globalThis[name]; });

const textOf = (editor) => editor.getText({ blockSeparator: '\n' });

describe('undo after a document opens', () => {
  test('takes back only what the user typed, never the opening', () => {
    const editor = new Editor({ extensions: [StarterKit], content: '' });
    loadWithoutHistory(editor, () => editor.commands.setContent('<p>opened text</p>', { emitUpdate: false }));
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' typed');
    editor.commands.undo();
    assert.equal(textOf(editor), 'opened text');
    editor.commands.undo();
    assert.equal(textOf(editor), 'opened text', 'a second undo does not empty the document');
    editor.destroy();
  });

  test('keeps the selection plugin and the editor working after it', () => {
    const editor = new Editor({ extensions: [StarterKit], content: '' });
    loadWithoutHistory(editor, () => editor.commands.setContent('<p>a</p>', { emitUpdate: false }));
    editor.commands.insertContentAt(2, 'b');
    assert.equal(textOf(editor), 'ab');
    editor.commands.undo();
    editor.commands.redo();
    assert.equal(textOf(editor), 'ab');
    editor.destroy();
  });
});

import { EditorState } from '@tiptap/pm/state';

/** Loads a document and starts a new undo history, so undo never takes back the loading itself. */
export function loadWithoutHistory(editor, load) {
  load();
  const { doc, selection, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ doc, selection, plugins }));
}

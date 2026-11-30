import { useEffect, useRef, useState } from 'react';
import { Editor, useEditor } from '@tiptap/react';
import { readFile, saveDocument } from '../../../api/documents';
import { isStale } from '../../../api/client';
import { createHighlightCommands } from './highlights';
import { mergeRegistry } from './highlightAnchors.js';
import { mergeText } from './mergeText.js';
import { saveText, ownSave, rebaseHighlights } from './textSave.js';
import { loadWithoutHistory } from './editorLoad.js';

const MAX_SAVE_ATTEMPTS = 3;

export function useHighlightableRenderer({
  path,
  extensions,
  editorClass,
  serialize,
  loadContent,
  collect,
  onDirtyChange,
  saveRef,
  highlightRef,
  onHighlightsChange,
  onSidecarRefresh,
  draft: savedDraft,
  onDraftChange,
  onDraftSaved,
  onSaveState,
  readOnly = false,
}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const isDirtyRef = useRef(false);
  const loadingIntoEditorRef = useRef(false);
  const draftRef = useRef(savedDraft);
  draftRef.current = savedDraft;
  const pathRef = useRef(path);
  pathRef.current = path;

  const loadContentRef = useRef(loadContent);
  loadContentRef.current = loadContent;
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const onHighlightsChangeRef = useRef(onHighlightsChange);
  onHighlightsChangeRef.current = onHighlightsChange;
  const onSidecarRefreshRef = useRef(onSidecarRefresh);
  onSidecarRefreshRef.current = onSidecarRefresh;
  const loadedPathRef = useRef(null);
  const baseRef = useRef({ body: '', norm: '', etag: null });
  const shownRef = useRef([]);
  const saveQueueRef = useRef(Promise.resolve());
  const [conflict, setConflict] = useState(null);

  const marksOf = (editor) => [...collect(editor)];

  const publishDraft = (editor) => onDraftChange?.(pathRef.current, {
    content: serialize(editor), marks: marksOf(editor), base: baseRef.current, shown: shownRef.current,
  });

  const editor = useEditor({
    extensions,
    content: '',
    editable: false,
    editorProps: { attributes: { class: editorClass, 'data-column': '' } },
    onUpdate: ({ editor }) => {
      if (loadingIntoEditorRef.current || loadedPathRef.current !== pathRef.current) return;
      if (!isDirtyRef.current) {
        isDirtyRef.current = true;
        onDirtyChange?.(pathRef.current, true);
      }
      publishDraft(editor);
    },
  });

  const [prevPathForLoad, setPrevPathForLoad] = useState(path);
  const [prevEditorForLoad, setPrevEditorForLoad] = useState(editor);
  if (prevPathForLoad !== path || prevEditorForLoad !== editor) {
    setPrevPathForLoad(path);
    setPrevEditorForLoad(editor);
    if (path && editor) {
      setLoading(true);
      setLoadError(null);
    }
  }

  const whileLoading = (change) => {
    loadingIntoEditorRef.current = true;
    try {
      change();
    } finally {
      loadingIntoEditorRef.current = false;
    }
  };

  /** Shows a text with the highlights of the server, plus the edits that a draft made to them. */
  const show = (content, metadata, { shown = [], marks = [] } = {}) => {
    const { paint, baseline } = rebaseHighlights(shown, marks, metadata.highlights ?? []);
    whileLoading(() => loadWithoutHistory(editor, () => loadContentRef.current(editor, content, { ...metadata, highlights: paint })));
    shownRef.current = baseline(new Set(collect(editor).keys()));
    return paint;
  };
  const showRef = useRef(show);
  showRef.current = show;

  const baseOf = (data, norm) => ({ body: data.content ?? '', norm, etag: data.etag ?? null });

  /** Loads a text in a second editor, so it has the form that this editor gives to every text. */
  const render = (content, metadata) => {
    const scratch = new Editor({ extensions, content: '' });
    try {
      loadContentRef.current(scratch, content, metadata);
      return { doc: scratch.getJSON(), norm: serialize(scratch) };
    } finally {
      scratch.destroy();
    }
  };

  /** Replaces only the part that differs, so the cursor stays at its text. */
  const replaceWith = (json) => {
    const next = editor.schema.nodeFromJSON(json);
    const now = editor.state.doc.content;
    const from = now.findDiffStart(next.content);
    if (from === null) return;
    const end = now.findDiffEnd(next.content);
    const overlap = Math.max(0, from - Math.min(end.a, end.b));
    const slice = next.slice(from, end.b + overlap);
    whileLoading(() => editor.view.dispatch(
      editor.state.tr.replace(from, end.a + overlap, slice).setMeta('addToHistory', false),
    ));
  };

  /** Merges the newer text of the server into the editor. Returns false when both changed the same place. */
  const mergeTheirs = async (savedPath, isCurrent) => {
    const data = await readFile(savedPath);
    if (!isCurrent()) return false;
    const metadata = data.metadata ?? {};
    const own = ownSave(baseRef.current, data);
    if (own) {
      baseRef.current = own.base;
      shownRef.current = own.shown;
    }
    const theirs = own ? own.base.norm : render(data.content ?? '', metadata).norm;
    const mine = serialize(editor);
    const merged = mergeText(baseRef.current.norm, mine, theirs);
    if (merged === null) return false;

    const { paint, baseline } = rebaseHighlights(shownRef.current, marksOf(editor), metadata.highlights ?? []);
    if (merged !== mine) replaceWith(render(merged, { ...metadata, highlights: paint }).doc);
    shownRef.current = baseline(new Set(collect(editor).keys()));
    baseRef.current = baseOf(data, theirs);
    publishDraft(editor);
    return true;
  };

  const handleSaveRef = useRef(null);
  const runSave = async (transform, force) => {
    const savedPath = pathRef.current;
    const isCurrent = () => !!editor && !editor.isDestroyed
      && pathRef.current === savedPath && loadedPathRef.current === savedPath;
    if (!isCurrent()) return;
    try {
      if (force) {
        const data = await readFile(savedPath);
        if (!isCurrent()) return;
        baseRef.current = baseOf(data, render(data.content ?? '', data.metadata ?? {}).norm);
      }
      for (let attempt = 1; ; attempt += 1) {
        try {
          const { metadata, saved } = await saveText({
            path: savedPath, body: serialize(editor), marks: marksOf(editor),
            base: baseRef.current, shown: shownRef.current, transform, saveDocument,
          });
          let changedSince = false;
          if (isCurrent()) {
            baseRef.current = saved.base;
            shownRef.current = saved.shown;
            setConflict(null);
            changedSince = serialize(editor) !== saved.body || JSON.stringify(marksOf(editor)) !== JSON.stringify(saved.marks);
            isDirtyRef.current = changedSince;
          }
          onDraftSaved?.(savedPath, saved);
          onSaveState?.(savedPath, null);
          onDirtyChange?.(savedPath, changedSince);
          onHighlightsChange?.(savedPath, metadata.highlights);
          onSidecarRefresh?.(savedPath, metadata);
          return;
        } catch (err) {
          if (!isStale(err) || attempt >= MAX_SAVE_ATTEMPTS || !(await mergeTheirs(savedPath, isCurrent))) throw err;
        }
      }
    } catch (err) {
      if (isStale(err) && isCurrent()) setConflict({ path: savedPath });
      onSaveState?.(savedPath, isStale(err) ? null : err);
      onDirtyChange?.(savedPath, true);
    }
  };
  handleSaveRef.current = (transform, { force = false } = {}) => {
    saveQueueRef.current = saveQueueRef.current.then(() => runSave(transform, force));
    return saveQueueRef.current;
  };

  useEffect(() => {
    if (saveRef) saveRef.current = (metaTransform) => handleSaveRef.current?.(metaTransform);
    return () => { if (saveRef) saveRef.current = null; };
  });

  const reloadFromDisk = async () => {
    const targetPath = pathRef.current;
    if (!editor || !targetPath) return;
    const data = await readFile(targetPath).catch(() => null);
    if (!data || pathRef.current !== targetPath) return;
    show(data.content ?? '', data.metadata ?? {});
    baseRef.current = baseOf(data, serialize(editor));
    isDirtyRef.current = false;
    setConflict(null);
    onDirtyChangeRef.current?.(targetPath, false);
    onDraftChange?.(targetPath, undefined);
    onSidecarRefreshRef.current?.(targetPath, data.metadata ?? {});
  };

  const overwrite = () => handleSaveRef.current?.(undefined, { force: true });

  useEffect(() => {
    if (!highlightRef || !editor) return;
    highlightRef.current = createHighlightCommands(editor);
    return () => { if (highlightRef) highlightRef.current = null; };
  }, [editor, highlightRef]);

  useEffect(() => {
    if (!editor || !path) return;
    let isMounted = true;
    const draft = draftRef.current;
    const targetPath = path;
    loadedPathRef.current = null;
    editor.setEditable(false, false);

    const apply = (data) => {
      if (!isMounted || pathRef.current !== targetPath) return;
      const meta = data?.metadata ?? {};
      setConflict(null);
      let paint;
      if (draft) {
        const fresh = data ? meta.highlights ?? [] : mergeRegistry(new Map(draft.marks), draft.shown);
        paint = showRef.current(draft.content, { ...meta, highlights: fresh }, draft);
        baseRef.current = draft.base;
      } else {
        paint = showRef.current(data.content ?? '', meta);
        baseRef.current = { body: data.content ?? '', norm: serialize(editor), etag: data.etag ?? null };
      }
      isDirtyRef.current = !!draft;
      loadedPathRef.current = targetPath;
      editor.setEditable(!readOnly, false);
      if (!draft) onDirtyChangeRef.current?.(targetPath, false);
      onHighlightsChangeRef.current?.(targetPath, paint);
      onSidecarRefreshRef.current?.(targetPath, meta);
      setLoading(false);
    };

    const read = readFile(targetPath);
    (draft ? read.catch(() => null) : read).then(apply).catch((err) => {
      if (!isMounted) return;
      setLoadError(err.message);
      setLoading(false);
    });

    return () => { isMounted = false; };
  }, [editor, path, readOnly, serialize]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSaveRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return { editor, loading, loadError, conflict, reloadFromDisk, overwrite };
}

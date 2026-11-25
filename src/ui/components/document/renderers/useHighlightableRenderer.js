import { useEffect, useRef, useState } from 'react';
import { useEditor } from '@tiptap/react';
import { readFile, updateFile } from '../../../api/documents';
import { isStale } from '../../../api/client';
import { createHighlightCommands } from './highlights';
import { saveText, draftOf } from './textSave.js';

export function useHighlightableRenderer({
  path,
  extensions,
  editorClass,
  serialize,
  loadContent,
  reconcile,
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
  const loadedEtagRef = useRef(null);
  const seenRef = useRef(new Set());
  const saveQueueRef = useRef(Promise.resolve());
  const [conflict, setConflict] = useState(null);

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
      onDraftChange?.(pathRef.current, { content: serialize(editor), etag: loadedEtagRef.current });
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

  const handleSaveRef = useRef(null);
  const runSave = async (transform, force) => {
    if (!editor || editor.isDestroyed) return;
    const savedPath = pathRef.current;
    if (loadedPathRef.current !== savedPath) return;
    const body = serialize(editor);
    try {
      const { etag, metadata, shownIds } = await saveText({
        path: savedPath, body, etag: loadedEtagRef.current, seen: seenRef.current, force, transform,
        reconcile: (existing) => reconcile(editor, existing), readFile, updateFile,
      });
      loadedEtagRef.current = etag;
      for (const id of shownIds) seenRef.current.add(id);
      setConflict(null);
      const typedSince = !editor.isDestroyed && serialize(editor) !== body;
      isDirtyRef.current = typedSince;
      onDraftSaved?.(savedPath, body, etag);
      onSaveState?.(savedPath, null);
      onDirtyChange?.(savedPath, typedSince);
      onHighlightsChange?.(savedPath, metadata.highlights);
      onSidecarRefresh?.(savedPath, metadata);
    } catch (err) {
      if (isStale(err)) setConflict({ path: savedPath, etag: err.etag ?? null });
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
    loadingIntoEditorRef.current = true;
    loadContentRef.current(editor, data.content ?? '', data.metadata ?? {});
    loadingIntoEditorRef.current = false;
    loadedEtagRef.current = data.etag ?? null;
    seenRef.current = new Set((data.metadata?.highlights ?? []).map((h) => h.id));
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

    const apply = (body, isDraft, metadata, etag = null) => {
      if (!isMounted || pathRef.current !== targetPath) return;
      const meta = metadata ?? {};
      loadedEtagRef.current = etag;
      seenRef.current = new Set((meta.highlights ?? []).map((h) => h.id));
      setConflict(null);
      loadingIntoEditorRef.current = true;
      loadContentRef.current(editor, body, meta);
      loadingIntoEditorRef.current = false;
      isDirtyRef.current = isDraft;
      loadedPathRef.current = targetPath;
      editor.setEditable(!readOnly, false);
      if (!isDraft) onDirtyChangeRef.current?.(targetPath, false);
      onHighlightsChangeRef.current?.(targetPath, meta.highlights ?? []);
      onSidecarRefreshRef.current?.(targetPath, meta);
      setLoading(false);
    };

    const restore = (data) => {
      const restored = draftOf(draft, data);
      apply(restored.body, true, restored.metadata, restored.etag);
    };
    const load = draft !== undefined
      ? readFile(targetPath).catch(() => null).then(restore)
      : readFile(targetPath).then((data) => apply(data.content ?? '', false, data.metadata, data.etag));
    load.catch((err) => {
      if (!isMounted) return;
      setLoadError(err.message);
      setLoading(false);
    });

    return () => { isMounted = false; };
  }, [editor, path, readOnly]);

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

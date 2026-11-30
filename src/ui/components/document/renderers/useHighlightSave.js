import { useEffect, useRef } from 'react';
import { mergeMetadata } from '../../../api/documents';

export function useHighlightSave({
  path, saver, loadedPathRef, highlightsRef, show, saveRef, onHighlightsChange, onSidecarRefresh, onSaveState,
}) {
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const saveHandlerRef = useRef(null);
  saveHandlerRef.current = async (transform) => {
    if (loadedPathRef.current !== path) return;
    saver.record(highlightsRef.current, transform);
    onSaveState?.(path, null, true);
    try {
      const saved = await saver.flush((apply) => mergeMetadata(path, apply));
      if (saved) {
        const merged = saver.current();
        if (mountedRef.current && loadedPathRef.current === path) show(merged);
        onHighlightsChange?.(path, merged);
        onSidecarRefresh?.(path, saved);
      }
      onSaveState?.(path, null);
    } catch (err) {
      onSaveState?.(path, err);
    }
  };

  useEffect(() => {
    if (saveRef) saveRef.current = (transform) => saveHandlerRef.current?.(transform);
    return () => { if (saveRef) saveRef.current = null; };
  });

  return saveHandlerRef;
}

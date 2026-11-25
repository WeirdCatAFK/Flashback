import { useState, useCallback } from "react";
import { mergeMetadata, readFile } from "../../api/documents";
import { useDataInvalidation } from "../../utils/dataBus";
import { cleanCover } from "../../../shared/covers.js";
import { mergeSet } from "../../../shared/sidecarDiff.js";
import { createHighlightSaver } from "./renderers/highlightSaver.js";
import {
  relocateSet,
  relocateMap,
  pruneSet,
  pruneMap,
  toggleIn,
  setOrDelete,
  settleDraft,
} from "./tabsState.js";

export default function useDocumentEditor({ activeTab, openTabs, relocation }) {
  const [dirtyPaths, setDirtyPaths] = useState(() => new Set());
  const [drafts, setDrafts] = useState(() => new Map());
  const [savers, setSavers] = useState(() => new Map());
  const [saveErrors, setSaveErrors] = useState(() => new Map());
  const [highlights, setHighlights] = useState([]);
  const [flashcards, setFlashcards] = useState([]);
  const [tags, setTags] = useState([]);
  const [excludedTags, setExcludedTags] = useState([]);
  const [cover, setCover] = useState(null);
  const [sourceTitle, setSourceTitle] = useState(null);
  const [dataVersion, setDataVersion] = useState(0);

  const applyMeta = useCallback((meta) => {
    setFlashcards(meta?.flashcards ?? []);
    setTags(meta?.tags ?? []);
    setExcludedTags(meta?.excludedTags ?? []);
    setCover(cleanCover(meta?.cover));
    setSourceTitle(meta?.source?.title || null);
  }, []);

  const [prevActiveTab, setPrevActiveTab] = useState(activeTab);
  if (prevActiveTab !== activeTab) {
    setPrevActiveTab(activeTab);
    setHighlights([]);
    applyMeta({});
  }

  if (activeTab && !savers.has(activeTab)) setSavers(setOrDelete(savers, activeTab, createHighlightSaver()));

  const [prevRelocation, setPrevRelocation] = useState(relocation);
  if (prevRelocation !== relocation) {
    setPrevRelocation(relocation);
    if (relocation) {
      const { from, to } = relocation;
      setDirtyPaths((set) => relocateSet(set, from, to));
      setDrafts((map) => relocateMap(map, from, to));
      setSavers((map) => relocateMap(map, from, to));
      setSaveErrors((map) => relocateMap(map, from, to));
    }
  }

  const [syncedTabs, setSyncedTabs] = useState(openTabs);
  if (syncedTabs !== openTabs) {
    setSyncedTabs(openTabs);
    const openSet = new Set(openTabs.map((tab) => tab.path));
    setDirtyPaths((set) => pruneSet(set, openSet));
    setDrafts((map) => pruneMap(map, openSet));
    setSavers((map) => pruneMap(map, openSet));
    setSaveErrors((map) => pruneMap(map, openSet));
  }

  const refreshSidecar = useCallback(
    async (path) => {
      try {
        const meta = (await readFile(path)).metadata ?? {};
        if (path === activeTab) {
          setHighlights(meta.highlights ?? []);
          applyMeta(meta);
        }
      } catch {}
    },
    [activeTab, applyMeta],
  );

  useDataInvalidation(() => {
    setDataVersion((v) => v + 1);
    if (activeTab) refreshSidecar(activeTab);
  });

  const handleTagsChange = useCallback(
    async (newTags, newExcludedTags) => {
      if (!activeTab) return;
      const saved = await mergeMetadata(activeTab, (meta) => ({
        ...meta,
        tags: mergeSet(tags, newTags, meta.tags ?? []),
        excludedTags: mergeSet(excludedTags, newExcludedTags, meta.excludedTags ?? []),
      }));
      setTags(saved.tags ?? []);
      setExcludedTags(saved.excludedTags ?? []);
    },
    [activeTab, tags, excludedTags],
  );

  const handleDirtyChange = useCallback(
    (path, isDirty) => setDirtyPaths((set) => toggleIn(set, path, isDirty)),
    [],
  );

  const handleSaveState = useCallback(
    (path, err, saving = false) => {
      setSaveErrors((map) => setOrDelete(map, path, err ? err.message : undefined));
      handleDirtyChange(path, saving || !!err);
    },
    [handleDirtyChange],
  );

  const discardChanges = (path) => {
    savers.get(path)?.discard();
    setDrafts((map) => setOrDelete(map, path, undefined));
    handleSaveState(path, null);
    setDataVersion((v) => v + 1);
    refreshSidecar(path);
  };

  return {
    dirtyPaths,
    savers,
    saveErrors,
    handleSaveState,
    discardChanges,
    drafts,
    highlights,
    flashcards,
    tags,
    excludedTags,
    cover,
    setCover,
    sourceTitle,
    dataVersion,
    refreshSidecar,
    handleTagsChange,
    handleDirtyChange,
    handleDraftChange: useCallback(
      (path, draft) => setDrafts((map) => setOrDelete(map, path, draft)),
      [],
    ),
    handleDraftSaved: useCallback(
      (path, body, etag) => setDrafts((map) => settleDraft(map, path, body, etag)),
      [],
    ),
    handleHighlightsChange: useCallback(
      (path, hls) => {
        if (path === activeTab) setHighlights(hls ?? []);
      },
      [activeTab],
    ),
    handleSidecarRefresh: useCallback(
      (path, meta) => {
        if (path === activeTab) applyMeta(meta);
      },
      [activeTab, applyMeta],
    ),
  };
}

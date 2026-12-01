import { useState } from 'react';
import { THEMES, themeLabel } from './themes.js';
import { useT } from '../translations/index';
import { THEME_VARS, saveCustomTheme, deleteCustomTheme, loadCustomThemes, resolvedThemeColors, themeRule } from './customThemes.js';
import { DARK_DEFAULTS, PREVIEW_THEME } from '../views/config/themeDefaults.js';

const KEYS = { name: 'fb-editor-name', colors: 'fb-editor-colors:v1', editing: 'fb-editor-editing' };
const PREVIEW_STYLE_ID = 'fb-preview-style';

const previewRule = (colors) => themeRule(PREVIEW_THEME, colors);

function parseThemeImport(text, t) {
  const parsed = JSON.parse(text);
  if (typeof parsed.name !== 'string' || !parsed.name.trim()) throw new Error(t('Missing or invalid "name" field.'));
  if (typeof parsed.colors !== 'object' || parsed.colors === null) throw new Error(t('Missing or invalid "colors" field.'));
  const missing = THEME_VARS.filter(({ key }) => !(key in parsed.colors));
  if (missing.length > THEME_VARS.length / 2) throw new Error(t('Missing variables: {list}', { list: missing.map((v) => v.key).join(', ') }));
  return { name: parsed.name.trim(), colors: parsed.colors };
}

export default function useThemeEditor({ onSaved, onThemeChange, currentTheme }) {
  const { t } = useT();
  const [name, setName] = useState(() => localStorage.getItem(KEYS.name) ?? '');
  const [colors, setColors] = useState(() => {
    try { return JSON.parse(localStorage.getItem(KEYS.colors)) ?? DARK_DEFAULTS; } catch { return DARK_DEFAULTS; }
  });
  const [editing, setEditing] = useState(() => localStorage.getItem(KEYS.editing) ?? null);
  const [draft, setDraft] = useState(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [importError, setImportError] = useState(null);
  const [previewing, setPreviewing] = useState(() => !!document.getElementById(PREVIEW_STYLE_ID));

  // Any change from the form drops the JSON draft, so the JSON box shows the new state.
  const persistName = (v) => { localStorage.setItem(KEYS.name, v); setName(v); setDraft(null); setImportError(null); };
  const persistColors = (v) => { localStorage.setItem(KEYS.colors, JSON.stringify(v)); setColors(v); setDraft(null); setImportError(null); };
  const persistEditing = (v) => {
    if (v) localStorage.setItem(KEYS.editing, v); else localStorage.removeItem(KEYS.editing);
    setEditing(v);
  };

  const applyPreview = (nextColors) => {
    let el = document.getElementById(PREVIEW_STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = PREVIEW_STYLE_ID;
      document.head.appendChild(el);
    }
    el.textContent = previewRule(nextColors);
    onThemeChange(PREVIEW_THEME);
  };

  const stopPreview = () => {
    document.getElementById(PREVIEW_STYLE_ID)?.remove();
    onThemeChange(currentTheme === PREVIEW_THEME ? 'light-workbench' : currentTheme);
    setPreviewing(false);
  };

  const togglePreview = () => {
    if (previewing) { stopPreview(); return; }
    applyPreview(colors);
    setPreviewing(true);
  };

  const setColor = (key, value) => {
    const next = { ...colors, [key]: value };
    persistColors(next);
    if (previewing) applyPreview(next);
  };

  const startNew = (baseTheme) => {
    const next = resolvedThemeColors(baseTheme);
    persistName('');
    persistEditing(null);
    persistColors(next);
    if (previewing) applyPreview(next);
  };

  const seedFromCurrent = () => {
    if (currentTheme === PREVIEW_THEME) { persistColors(resolvedThemeColors()); return; }
    if (loadCustomThemes().some((custom) => custom.name === currentTheme)) { loadExisting(currentTheme); return; }
    persistColors(resolvedThemeColors());
    persistName(themeLabel(t, currentTheme));
    persistEditing(null);
  };

  const leave = () => { if (previewing) stopPreview(); };

  const loadExisting = (themeName) => {
    const found = loadCustomThemes().find((entry) => entry.name === themeName);
    if (!found) return;
    persistName(found.name);
    persistColors(found.colors);
    persistEditing(found.name);
  };

  const exportText = JSON.stringify({ name: name.trim() || 'my-theme', colors }, null, 2);

  const applyJson = (text) => {
    const theme = parseThemeImport(text, t);
    persistName(theme.name);
    persistColors(theme.colors);
    if (previewing) applyPreview(theme.colors);
    return theme;
  };

  const importTheme = (text) => {
    try {
      applyJson(text);
      persistEditing(null);
    } catch (err) {
      setImportError(err.message);
    }
  };

  /** Typing in the JSON box: valid JSON updates the form at once; invalid JSON waits, with its error. */
  const editJson = (text) => {
    try {
      const theme = applyJson(text);
      if (theme.name !== editing) persistEditing(null);
      setDraft(text);
    } catch (err) {
      setDraft(text);
      setImportError(err.message);
    }
  };

  const tidyJson = () => { if (!importError) setDraft(null); };

  const importFile = async (file) => {
    if (file) importTheme(await file.text());
  };

  const downloadExport = () => {
    const url = URL.createObjectURL(new Blob([exportText], { type: 'application/json' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `${name.trim() || 'my-theme'}.json` });
    link.click();
    URL.revokeObjectURL(url);
  };

  const copyExport = async () => {
    await navigator.clipboard.writeText(exportText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggleJson = () => setJsonOpen(!jsonOpen);

  const loadExample = () => importTheme(JSON.stringify({ name: 'my-theme', colors: resolvedThemeColors('light-workbench') }));

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed || THEMES.includes(trimmed)) return;
    saveCustomTheme({ name: trimmed, colors });
    onSaved(trimmed);
    onThemeChange(trimmed);
    persistEditing(trimmed);
  };

  const remove = () => {
    if (!editing) return;
    deleteCustomTheme(editing);
    onSaved(null);
    persistName('');
    persistColors(DARK_DEFAULTS);
    persistEditing(null);
  };

  const isNameTaken = THEMES.includes(name.trim()) && name.trim() !== '';

  return {
    name, colors, editing, jsonText: draft ?? exportText, importError, previewing, isNameTaken, jsonOpen, copied,
    canSave: !!name.trim() && !isNameTaken,
    setName: persistName, setColor, startNew, editJson, tidyJson, leave, togglePreview, loadExisting, importTheme, importFile, toggleJson, loadExample, downloadExport, copyExport, save, remove,
    seedFromCurrent,
  };
}

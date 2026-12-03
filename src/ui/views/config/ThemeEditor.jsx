import { useRef, useState } from 'react';
import { getPref, setPref } from '../../utils/prefs.js';
import { NORMAL_CONTROLS } from '../../utils/themePresets.js';
import { THEME_VARS, loadCustomThemes } from '../../utils/customThemes';
import { useT } from '../../translations/index';
import useThemeEditor from '../../utils/useThemeEditor';
import useThemeVarLabels from '../../utils/useThemeVarLabels';

const MODE_KEY = '--color-bg-editor';

const EDITOR_MODE_PREF = 'fb-theme-editor-mode';

function ScaleInput({ label, value, onChange }) {
  const n = Number.isFinite(parseFloat(value)) ? parseFloat(value) : 1;
  return (
    <>
      <input type="range" min={0} max={3} step={0.1} aria-label={label} value={n} onChange={(e) => onChange(e.target.value)} />
      <span className="cf-var__scale">×{n.toFixed(1)}</span>
    </>
  );
}

function ChoiceInput({ label, choices, value, onChange }) {
  const { t } = useT();
  const known = choices.some((c) => c.value === value);
  return (
    <select className="field field--sm cf-select" aria-label={label} value={known ? value : ''} onChange={(e) => onChange(e.target.value)}>
      {!known && <option value="" disabled>{t('Custom (set in Advanced)')}</option>}
      {choices.map((c) => <option key={c.label} value={c.value}>{c.label}</option>)}
    </select>
  );
}

function VarInputs({ varKey, type, options, label, value, onChange, advanced }) {
  const { t } = useT();
  const control = !advanced && NORMAL_CONTROLS[varKey];
  if (control === 'scale') return <ScaleInput label={label} value={value} onChange={onChange} />;
  if (control) return <ChoiceInput label={label} choices={control(t)} value={value} onChange={onChange} />;
  const optionLabels = { on: t('On'), off: t('Off'), neutral: t('Neutral'), ink: t('Ink'), kind: t('By kind'), blend: t('Blended') };
  if (varKey === MODE_KEY) {
    return (
      <span className="segmented" role="group" aria-label={label}>
        <button type="button" className="segmented__option" aria-pressed={value === 'dark'} onClick={() => onChange('dark')}>{t('Dark')}</button>
        <button type="button" className="segmented__option" aria-pressed={value === 'light'} onClick={() => onChange('light')}>{t('Light')}</button>
      </span>
    );
  }
  if (options) {
    const current = options.includes(value) ? value : options[0];
    return (
      <span className="segmented" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o} type="button" className="segmented__option" aria-pressed={current === o} onClick={() => onChange(o)}>{optionLabels[o] ?? o}</button>
        ))}
      </span>
    );
  }
  if (type === 'text') {
    return <input type="text" className="field field--sm cf-var__text is-wide" aria-label={label} value={value || ''} onChange={(e) => onChange(e.target.value)} spellCheck={false} maxLength={2000} />;
  }
  return (
    <>
      <input type="color" className="cf-var__swatch" aria-label={t('{label} color picker', { label })} value={value || '#000000'} onChange={(e) => onChange(e.target.value)} />
      <input type="text" className="field field--sm cf-var__text" aria-label={t('{label} hex code', { label })} value={value || ''} onChange={(e) => onChange(e.target.value)} spellCheck={false} maxLength={25} />
    </>
  );
}

/** The first key of each field group, with the group's title. */
const groupTitles = (t) => ({
  '--color-bg-base': t('Surfaces'),
  '--color-fg-primary': t('Text'),
  '--color-accent': t('Accent and borders'),
  '--color-hl-1': t('Highlights'),
  '--color-on-review': t('Review grades'),
  '--color-graph-bg': t('Graph'),
  '--color-card': t('Flashcards'),
  '--color-kraft': t('Boxes and deck covers'),
  '--color-danger': t('Danger and shadows'),
  '--font-sans': t('Type, shape and texture'),
});

function fieldGroups(t, advanced) {
  const titles = groupTitles(t);
  const groups = [];
  for (const field of THEME_VARS) {
    if (field.key === MODE_KEY) continue;
    if (titles[field.key]) groups.push({ title: titles[field.key], fields: [] });
    if (!advanced && field.type === 'text' && !NORMAL_CONTROLS[field.key]) continue;
    groups.at(-1).fields.push(field);
  }
  return groups;
}

export default function ThemeEditor({ onSaved, onThemeChange, currentTheme, onClose }) {
  const { t } = useT();
  const varLabels = useThemeVarLabels();
  const ed = useThemeEditor({ onSaved, onThemeChange, currentTheme });
  const saved = loadCustomThemes();
  const fileRef = useRef(null);
  const [advanced, setAdvancedState] = useState(() => getPref(EDITOR_MODE_PREF) === 'advanced');
  const setAdvanced = (on) => { setPref(EDITOR_MODE_PREF, on ? 'advanced' : 'normal'); setAdvancedState(on); };
  const back = () => { ed.leave(); onClose(); };

  return (
    <div className="cf-editor">
      <nav className="cf-crumb" aria-label={t('Breadcrumb')}>
        <button type="button" className="link-action" onClick={back}>{t('Appearance')}</button>
        <span aria-hidden="true">›</span>
        <span>{t('Theme editor')}</span>
        <span className="cf-editor__spacer" />
        <span className="segmented" role="group" aria-label={t('Editor mode')}>
          <button type="button" className="segmented__option" aria-pressed={!advanced} onClick={() => setAdvanced(false)}
            title={t('Colors, fonts and textures from lists. No code needed.')}>{t('Normal')}</button>
          <button type="button" className="segmented__option" aria-pressed={advanced} onClick={() => setAdvanced(true)}
            title={t('Every field as raw CSS, and the theme as JSON')}>{t('Advanced')}</button>
        </span>
      </nav>

      <p className="cf-saved">
        <span>{t('Start from:')}</span>
        <button type="button" className="link-action" onClick={() => ed.startNew('light-workbench')}>{t('New light theme')}</button>
        <button type="button" className="link-action" onClick={() => ed.startNew('dark-workbench')}>{t('New dark theme')}</button>
        {saved.map((custom) => (
          <button type="button" key={custom.name} className="link-action" aria-current={ed.editing === custom.name ? 'true' : undefined}
            title={t('Edit a saved theme')} onClick={() => ed.loadExisting(custom.name)}>{custom.name}</button>
        ))}
      </p>

      <div className="cf-editor__head">
        <input className="field field--sm cf-in" placeholder={t('Theme name')} aria-label={t('Theme name')} value={ed.name} onChange={(e) => ed.setName(e.target.value)} spellCheck={false} />
        <VarInputs varKey={MODE_KEY} label={varLabels[MODE_KEY]} value={ed.colors[MODE_KEY]} onChange={(v) => ed.setColor(MODE_KEY, v)} />
        <span className="cf-editor__spacer" />
        <button type="button" className="btn btn--quiet btn--sm" onClick={ed.seedFromCurrent} title={t('Copy colors from the active theme')}>{t('Start from the current theme')}</button>
        <button type="button" className="btn btn--quiet btn--sm" aria-pressed={ed.previewing} onClick={ed.togglePreview} title={t('Apply colors temporarily without saving')}>
          {ed.previewing ? t('Stop preview') : t('Preview')}
        </button>
        {ed.editing && <button type="button" className="btn btn--danger-quiet btn--sm" onClick={ed.remove}>{t('Delete')}</button>}
        <button type="button" className="btn btn--quiet-accent btn--sm" onClick={ed.save} disabled={!ed.canSave}>
          {ed.editing ? t('Update') : t('Save and apply')}
        </button>
      </div>
      {ed.isNameTaken && <p className="cf-error">{t('“{name}” is a built-in theme name and cannot be overwritten.', { name: ed.name })}</p>}

      {fieldGroups(t, advanced).map((group, i) => (
        <details key={group.title} className="cf-fields" open={i === 0}>
          <summary>{group.title} <span className="cf-fields__count">{group.fields.length}</span></summary>
          <div className="cf-vars">
            {group.fields.map(({ key, label: fallback, type, options }) => {
              const label = varLabels[key] ?? fallback;
              return (
                <div key={key} className={`cf-var${type === 'text' ? ' is-text' : ''}`}>
                  <span className="cf-var__label" title={key}>{label}</span>
                  <span className="cf-var__inputs">
                    <VarInputs varKey={key} type={type} options={options} label={label} value={ed.colors[key]} onChange={(v) => ed.setColor(key, v)} advanced={advanced} />
                  </span>
                </div>
              );
            })}
          </div>
        </details>
      ))}

      <div className="cf-share">
        <span className="cf-group__label">{t('Share')}</span>
        <button type="button" className="btn btn--quiet btn--sm" onClick={ed.copyExport}>{ed.copied ? t('Copied') : t('Copy as JSON')}</button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={ed.downloadExport}>{t('Save as a file')}</button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => fileRef.current?.click()}>{t('Open a file')}</button>
        {advanced && <button type="button" className="btn btn--quiet btn--sm" aria-pressed={ed.jsonOpen} onClick={ed.toggleJson}>{t('Edit as JSON')}</button>}
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { ed.importFile(e.target.files[0]); e.target.value = ''; }} />
      </div>
      {advanced && ed.jsonOpen && (
        <div className="cf-code">
          <textarea className="cf-json__text" aria-label={t('Theme JSON')} value={ed.jsonText}
            placeholder={'{ "name": "…", "colors": { … } }'} onChange={(e) => ed.editJson(e.target.value)} onBlur={ed.tidyJson} spellCheck={false} rows={16} />
          <div className="cf-actions">
            <button type="button" className="btn btn--quiet btn--sm" onClick={ed.loadExample}>{t('Load an example')}</button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={ed.toggleJson}>{t('Close')}</button>
          </div>
          <p className="cf-dim">
            {t('Fields with a fixed choice take:')}{' '}
            {[[MODE_KEY, ['light', 'dark']], ...THEME_VARS.filter((v) => v.options).map((v) => [v.key, v.options])]
              .map(([key, values]) => `${key}: ${values.join(' | ')}`).join(' · ')}
          </p>
        </div>
      )}
      {ed.importError && <p className="cf-error">{ed.importError}</p>}
    </div>
  );
}

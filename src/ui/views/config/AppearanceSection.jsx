import { useState } from 'react';
import Stepper from '../../components/base/Stepper';
import Toggle from '../../components/base/Toggle';
import { treeIconsOn, setTreeIcons } from '../../utils/treeIcons.js';
import { coverMotionOn, setCoverMotion } from '../../utils/coverMotion.js';
import { themeLabel, themeGroup } from '../../utils/themes';
import { loadCustomThemes } from '../../utils/customThemes';
import { useT } from '../../translations/index';
import { LanguagePicker } from '../../translations/components.jsx';
import ConfigRow from './ConfigRow';

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const stepZoom = (z, d) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, parseFloat((z + d).toFixed(1))));

export default function AppearanceSection({ theme, onThemeChange, allThemes, zoom, onZoomChange, onOpenEditor }) {
  const { t } = useT();
  const [treeIcons, setTreeIconsState] = useState(treeIconsOn);
  const [coverMotion, setCoverMotionState] = useState(coverMotionOn);
  const current = theme ?? 'light-workbench';
  const customs = loadCustomThemes();
  const inGroup = (group) => allThemes.filter((id) => themeGroup(id, customs) === group);

  return (
    <>
      <ConfigRow label={t('Themes')} stack words="colours colors">
        {(s) => [
          [s('Light'), inGroup('light')],
          [s('Dark'), inGroup('dark')],
          [s('Advanced'), inGroup('advanced')],
        ].map(([label, ids]) => (
          <div key={label} role="radiogroup" aria-label={label}>
            <div className="cf-group__label">{label}</div>
            <div className="cf-themes">
              {ids.map((id) => (
                <button key={id} type="button" role="radio" aria-checked={id === current} className="cf-theme" onClick={() => onThemeChange(id)}>
                  <span className="cf-theme__swatch" data-theme={id} aria-hidden="true">
                    <i className="cf-theme__card" />
                    <i className="cf-theme__line" />
                    <i className="cf-theme__accent" />
                  </span>
                  <span className="cf-theme__name">{themeLabel(s, id)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </ConfigRow>

      <ConfigRow label={t('Theme editor')} words="custom colours colors json import export"
        hint={t('Make your own theme!')}>
        <button type="button" className="btn btn--quiet btn--sm" onClick={onOpenEditor}>{t('Open the theme editor')}</button>
      </ConfigRow>

      <ConfigRow label={t('Language')} hint={t('Interface language.')} htmlFor="cf-locale" words="locale translation">
        <LanguagePicker id="cf-locale" className="field field--sm cf-select" />
      </ConfigRow>

      {onZoomChange && (
        <ConfigRow label={t('Zoom')} hint={t('Also Ctrl + and Ctrl −; Ctrl 0 resets.')} words="size scale text">
          <Stepper
            label={t('Zoom')}
            display={`${Math.round(zoom * 100)}%`}
            onDecrease={() => onZoomChange(stepZoom(zoom, -0.1))}
            onIncrease={() => onZoomChange(stepZoom(zoom, 0.1))}
            onValueClick={() => onZoomChange(1)}
            valueTitle={t('Back to 100%')}
            canDecrease={zoom > ZOOM_MIN}
            canIncrease={zoom < ZOOM_MAX}
          />
        </ConfigRow>
      )}

      <ConfigRow label={t('Icons in the file tree')} words="file tree icons"
        hint={t('A small icon for each document and folder in the Documents tree.')}>
        <Toggle checked={treeIcons} onChange={(on) => { setTreeIcons(on); setTreeIconsState(on); }} ariaLabel={t('Icons in the file tree')} />
      </ConfigRow>

      <ConfigRow label={t('Moving covers')} words="cover animation motion animated"
        hint={t('Some drawn covers move slowly: a star turns, a figure draws itself. Off keeps every cover still and does no drawing work.')}>
        <Toggle checked={coverMotion} onChange={(on) => { setCoverMotion(on); setCoverMotionState(on); }} ariaLabel={t('Moving covers')} />
      </ConfigRow>
    </>
  );
}

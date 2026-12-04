import { restartApp } from '../../api/desktop';
import { useT } from '../../translations/index';
import ConfigRow from './ConfigRow';
import { useSearching } from './searchContext.js';

export default function ServerSection({ cfg }) {
  const { t } = useT();
  const searching = useSearching();
  const { form, isDirty, status, restartPending } = cfg;
  if (!form) return null;
  const failed = status && status !== 'saved' && status !== 'saving' ? status.replace(/^error: /, '') : null;

  return (
    <>
      {!searching && <p className="cf-lede">{t('For local vaults the configuration of the internal flashback server')}</p>}
      <ConfigRow label={t('Active vault')} hint={t('Switch vaults from the title bar.')} words="vault">
        <span className="cf-static">{form.vaultName ?? t('default')}</span>
      </ConfigRow>
      <ConfigRow label={t('Port')} htmlFor="cf-port" restart words="api network restart">
        <input id="cf-port" className="field field--sm cf-in cf-num" type="number" value={form.port ?? 50500}
          onChange={(e) => cfg.change('port', Number(e.target.value))} />
      </ConfigRow>
      <ConfigRow label={t('Host')} htmlFor="cf-host" restart words="api network localhost restart">
        <input id="cf-host" className="field field--sm cf-in" value={form.host ?? 'localhost'} onChange={(e) => cfg.change('host', e.target.value)} />
      </ConfigRow>
      {form.isCustomPath && (
        <ConfigRow label={t('Workspace path')} words="folder location">
          <span className="cf-static">{form.customPath || '—'}</span>
        </ConfigRow>
      )}

      {(isDirty || restartPending || failed) && (
        <div className="cf-bar" role="status">
          {restartPending && !isDirty ? (
            <>
              <span className="cf-bar__text">{t('Saved. The server uses the new settings after a restart.')}</span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={cfg.dismissRestart}>{t('Later')}</button>
              <button type="button" className="btn btn--quiet-accent btn--sm" onClick={restartApp}>{t('Restart now')}</button>
            </>
          ) : (
            <>
              <span className="cf-bar__dot" aria-hidden="true" />
              <span className="cf-bar__text">
                {failed ?? (cfg.hasRestartDirty ? t('Unsaved changes, applied after a restart.') : t('Unsaved changes.'))}
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={cfg.discard} disabled={status === 'saving'}>{t('Discard')}</button>
              <button type="button" className="btn btn--quiet-accent btn--sm" onClick={cfg.save} disabled={!isDirty || status === 'saving'}>
                {status === 'saving' ? t('Saving…') : t('Save')}
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

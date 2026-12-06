import { useT } from '../../translations/index';
import ProgressBar from '../../components/base/ProgressBar';
import SegmentedControl from '../../components/base/SegmentedControl';
import { StepHead, StepNav } from '../setup/SetupSteps';
import SetupGuide from './SetupGuide';
import SyncOffer from './SyncOffer';
import { canCancel } from './migrationState.js';

export function StepAbout({ onGuide, onSkip }) {
  const { t } = useT();
  return (
    <div className="ob-step">
      <StepHead
        title={t('Move this vault to a server')}
        lede={t('A Flashback server holds one shared vault that you and the people you invite open from anywhere, each with their own reviews.')}
      />
      <dl className="mg-facts">
        <div><dt>{t('What moves')}</dt><dd>{t('Every document, card, highlight and tag, the vault’s history, and your reviews, schedules and diary.')}</dd></div>
        <div><dt>{t('What stays')}</dt><dd>{t('This copy stays on your computer, archived, in case you need it. Other local vaults are not touched.')}</dd></div>
        <div><dt>{t('What you need')}</dt><dd>{t('A new, empty Flashback server that stays on, reachable over HTTPS, and the author token it printed on its first start.')}</dd></div>
      </dl>
      <SyncOffer />
      <div className="ob-nav">
        <button type="button" className="btn btn--ghost" onClick={onGuide}>{t('How to set up a server')}</button>
        <span className="ob-grow" />
        <button type="button" className="btn btn--quiet-accent" onClick={onSkip}>{t('I already have a server')}</button>
      </div>
    </div>
  );
}

export function StepGuide({ onBack, onNext }) {
  const { t } = useT();
  return (
    <div className="ob-step">
      <StepHead
        title={t('Set up a Flashback server')}
        lede={t('Run these steps on the machine that will host the vault. Docker is the simplest way to keep it running and up to date.')}
      />
      <SetupGuide />
      <SyncOffer />
      <StepNav onBack={onBack} onNext={onNext} nextLabel={t('I have my server, continue')} />
    </div>
  );
}

export function StepServer({ server, onChange, onBack, onGuide, onNext, busy }) {
  const { t } = useT();
  const ready = server.url.trim() && server.token.trim();
  return (
    <div className="ob-step">
      <StepHead
        title={t('Connect to your server')}
        lede={t('Enter the server’s address and the author token from its first start. The token stays on this computer.')}
      />
      <div className="ob-field">
        <span className="ob-label">{t('What to move')}</span>
        <SegmentedControl
          label={t('What to move')}
          value={server.source}
          onChange={(value) => onChange('source', value)}
          options={[
            { value: 'vault', label: t('This vault') },
            { value: 'file', label: t('A downloaded copy') },
          ]}
        />
      </div>
      <div className="ob-field">
        <label className="ob-label" htmlFor="mg-url">{t('Server address')}</label>
        <input id="mg-url" className="field ob-in" value={server.url} placeholder="https://flashback.example.com"
          onChange={(e) => onChange('url', e.target.value)} spellCheck={false} autoComplete="off" autoFocus />
      </div>
      <div className="ob-field">
        <label className="ob-label" htmlFor="mg-token">{t('Author token')}</label>
        <input id="mg-token" type="password" className="field ob-in" value={server.token}
          onChange={(e) => onChange('token', e.target.value)} spellCheck={false} autoComplete="off" />
      </div>
      {server.source === 'file' && (
        <div className="ob-field">
          <label className="ob-label" htmlFor="mg-old-token">{t('Author token of the old server (optional)')}</label>
          <input id="mg-old-token" type="password" className="field ob-in" value={server.oldToken}
            onChange={(e) => onChange('oldToken', e.target.value)} spellCheck={false} autoComplete="off" />
          <span className="ob-msg">{t('A copy downloaded from a server brings its accounts along, so afterwards the new server accepts the old server’s tokens, not its own.')}</span>
        </div>
      )}
      <div className="ob-field">
        <label className="ob-label" htmlFor="mg-label">{t('Name in your vault list (optional)')}</label>
        <input id="mg-label" className="field ob-in" value={server.label}
          onChange={(e) => onChange('label', e.target.value)} autoComplete="off" />
      </div>
      <button type="button" className="btn btn--quiet btn--sm mg-link" onClick={onGuide}>{t('Don’t have a server yet?')}</button>
      <div className="ob-nav">
        <button type="button" className="btn btn--ghost" onClick={onBack} disabled={busy}>{t('Back')}</button>
        <span className="ob-grow" />
        <button type="button" className="btn btn--quiet-accent" onClick={onNext} disabled={busy || !ready}>
          {busy ? t('Checking…') : t('Check the server')}
        </button>
      </div>
    </div>
  );
}

function checkLabel(id, t) {
  switch (id) {
    case 'author': return t('The token belongs to the server’s Author');
    case 'empty': return t('The server is empty');
    case 'version': return t('The server runs this Flashback or newer');
    default: return t('The server answers');
  }
}

function checkFix(check, t) {
  switch (check.id) {
    case 'author': return t('Use the author token printed on the server’s first start.');
    case 'empty': return t('A vault can only move into an empty server. Start the server with a new FLASHBACK_VAULT_NAME.');
    case 'version': return t('Update the server, then check again.');
    default: return check.detail ?? t('Check the address and that the server is running.');
  }
}

export function StepCheck({ checks, onBack, onRetry, onNext, busy }) {
  const { t } = useT();
  const allOk = checks?.every((c) => c.ok);
  return (
    <div className="ob-step">
      <StepHead
        title={t('Checking the server')}
        lede={allOk ? t('Everything is ready. Nothing has been sent yet.') : t('Fix what is marked below, then check again.')}
      />
      <ul className="mg-checks">
        {(checks ?? []).map((c) => (
          <li key={c.id} className={`mg-check${c.ok ? ' is-ok' : ' is-bad'}`}>
            <span className="mg-check__mark" aria-hidden="true">{c.ok ? '✓' : '✕'}</span>
            <span>
              <span className="mg-check__label">{checkLabel(c.id, t)}</span>
              {!c.ok && <span className="mg-check__fix">{checkFix(c, t)}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="ob-nav">
        <button type="button" className="btn btn--ghost" onClick={onBack} disabled={busy}>{t('Back')}</button>
        <span className="ob-grow" />
        {allOk
          ? <button type="button" className="btn btn--quiet-accent" onClick={onNext}>{t('Continue')}</button>
          : <button type="button" className="btn btn--quiet-accent" onClick={onRetry} disabled={busy}>{busy ? t('Checking…') : t('Check again')}</button>}
      </div>
    </div>
  );
}

const PHASES = ['bundle', 'upload', 'import', 'verify'];

function phaseLabel(id, t) {
  switch (id) {
    case 'bundle': return t('Packing the vault');
    case 'upload': return t('Sending it to the server');
    case 'import': return t('The server is opening it');
    default: return t('Comparing what arrived');
  }
}

function CountsTable({ expected, actual }) {
  const { t } = useT();
  const rows = [['documents', t('Documents')], ['cards', t('Cards')], ['reviews', t('Reviews')]];
  return (
    <table className="mg-counts">
      <thead><tr><th /><th>{t('On this computer')}</th><th>{t('On the server')}</th></tr></thead>
      <tbody>
        {rows.map(([key, label]) => (
          <tr key={key} className={Number(expected?.[key]) === Number(actual?.[key]) ? '' : 'is-bad'}>
            <th scope="row">{label}</th><td>{expected?.[key] ?? '—'}</td><td>{actual?.[key] ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function errorText(error, t) {
  switch (error?.code) {
    case 'too-large': return t('The vault is larger than the server’s upload limit. Raise FLASHBACK_MAX_UPLOAD on the server, then try again.');
    case 'no-space': return t('The server does not have room for this vault. Raise FLASHBACK_STORAGE_LIMIT or free space, then try again.');
    case 'not-empty': return t('The server already holds a vault. Start a new server with a new FLASHBACK_VAULT_NAME.');
    case 'changed-during-move': return t('This vault changed while it was moving, so the server is missing the latest changes. Your local vault was not archived; move it again into a new, empty server.');
    case 'mismatch': return t('The server does not hold everything that was sent. Your local vault was not archived; try again with a new, empty server.');
    default: return error?.error ?? t('The move failed.');
  }
}

export function StepTransfer({ state, onStart, onCancel, onBack }) {
  const { t } = useT();
  const running = state.phase && state.phase !== 'done' && !state.error;
  const current = PHASES.indexOf(state.phase);
  return (
    <div className="ob-step">
      <StepHead
        title={t('Moving the vault')}
        lede={t('Keep Flashback open until this finishes. Until the server starts opening the vault, you can cancel and nothing changes.')}
      />
      <ol className="mg-phases">
        {PHASES.map((id, i) => (
          <li key={id} className={`mg-phase${i < current ? ' is-done' : ''}${i === current ? ' is-here' : ''}`}>
            <span>{phaseLabel(id, t)}</span>
            {i === current && state.percent != null && <ProgressBar value={state.percent / 100} label={phaseLabel(id, t)} />}
          </li>
        ))}
      </ol>
      {state.error && (
        <div className="ob-error" role="alert">
          <p className="ob-p">{errorText(state.error, t)}</p>
          {state.error.code === 'mismatch' && <CountsTable expected={state.error.expected} actual={state.error.actual} />}
        </div>
      )}
      <div className="ob-nav">
        {!running && <button type="button" className="btn btn--ghost" onClick={onBack}>{t('Back')}</button>}
        {running && <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={!canCancel(state)}>{t('Cancel')}</button>}
        <span className="ob-grow" />
        {!running && (
          <button type="button" className="btn btn--quiet-accent" onClick={onStart}>
            {state.error ? t('Try again') : (state.server.source === 'file' ? t('Choose the copy and move it') : t('Move the vault'))}
          </button>
        )}
      </div>
    </div>
  );
}

export function StepVerify({ counts, onNext }) {
  const { t } = useT();
  return (
    <div className="ob-step">
      <StepHead title={t('Everything arrived')} lede={t('The server holds the same documents, cards and reviews as this computer.')} />
      <CountsTable expected={counts} actual={counts} />
      <StepNav onNext={onNext} nextLabel={t('Finish')} />
    </div>
  );
}

export function StepDone({ label, fromCopy, onClose }) {
  const { t } = useT();
  return (
    <div className="ob-step">
      <StepHead
        title={t('Now connected to {label}', { label })}
        lede={fromCopy
          ? t('The copy is on the new server. Keep the file somewhere safe, or delete it once you have checked the server.')
          : t('Your local copy is archived in Vaults. It is hidden from the vault switcher, and you can bring it back from Vaults at any time.')}
      />
      <StepNav onNext={onClose} nextLabel={t('Done')} />
    </div>
  );
}

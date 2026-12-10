import Modal from '../../components/base/Modal';
import { useT } from '../../translations/index';
import { StepLadder } from '../setup/SetupSteps';
import useMigrationWizard from './useMigrationWizard';
import { LADDER } from './migrationState.js';
import { StepAbout, StepGuide, StepServer, StepCheck, StepTransfer, StepVerify, StepDone } from './MigrationSteps';
import '../setup/Setup.css';
import './Migration.css';

export default function MigrationWizard({ onClose }) {
  const { t } = useT();
  const { state, dispatch, busy, check, start, cancel } = useMigrationWizard();
  const go = (step) => dispatch({ type: 'go', step });
  const running = state.step === 'transfer' && state.phase && !state.error;
  const ladderLabels = [t('Server'), t('Check'), t('Move'), t('Verify'), t('Done')];
  const rung = LADDER.indexOf(state.step);

  return (
    <Modal title={t('Move to a server')} onClose={onClose} dismissible={!running} size="lg" className="mg-modal">
      {rung >= 0 && <div className="mg-ladder"><StepLadder step={rung} labels={ladderLabels} /></div>}
      {state.step === 'about' && <StepAbout onGuide={() => go('guide')} onSkip={() => dispatch({ type: 'skipIntro' })} />}
      {state.step === 'guide' && <StepGuide onBack={() => go('about')} onNext={() => go('server')} />}
      {state.step === 'server' && (
        <StepServer
          server={state.server}
          busy={busy}
          onChange={(key, value) => dispatch({ type: 'field', key, value })}
          onBack={() => go('about')}
          onGuide={() => go('guide')}
          onNext={check}
        />
      )}
      {state.step === 'check' && (
        <StepCheck checks={state.checks} busy={busy} onBack={() => go('server')} onRetry={check} onNext={() => dispatch({ type: 'next' })} />
      )}
      {state.step === 'transfer' && <StepTransfer state={state} onStart={start} onCancel={cancel} onBack={() => go('check')} />}
      {state.step === 'verify' && <StepVerify counts={state.counts} onNext={() => dispatch({ type: 'next' })} />}
      {state.step === 'done' && <StepDone label={state.server.label || state.server.url} fromCopy={state.server.source === 'file'} onClose={onClose} />}
    </Modal>
  );
}

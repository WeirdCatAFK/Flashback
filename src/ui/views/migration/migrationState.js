/**
 * The migration wizard as a pure reducer, so its rules are testable without React.
 */
export const STEPS = ['about', 'guide', 'server', 'check', 'transfer', 'verify', 'done'];
export const LADDER = ['server', 'check', 'transfer', 'verify', 'done'];

const CANCELLABLE = new Set(['preflight', 'bundle', 'upload']);

export const initialState = {
  step: 'about',
  server: { url: '', token: '', label: '', source: 'vault', oldToken: '' },
  checks: null,
  phase: null,
  percent: null,
  error: null,
  counts: null,
};

/** The checks shown before a transfer, from the server's preflight answer and the local vault's format. Labels come from checkLabel in MigrationSteps. */
export function checksFrom(status, localFormatVersion) {
  return [
    { id: 'author', ok: true },
    { id: 'empty', ok: status.empty === true },
    { id: 'version', ok: Number(status.formatVersion ?? 0) >= Number(localFormatVersion ?? 0) },
  ];
}

function failedChecks(error) {
  if (error?.code === 'not-author') return [{ id: 'author', ok: false }];
  return [{ id: 'reach', ok: false, detail: error?.error ?? null }];
}

export function migrationReducer(state, action) {
  switch (action.type) {
    case 'go':
      return STEPS.includes(action.step) ? { ...state, step: action.step, error: null } : state;
    case 'skipIntro':
      return { ...state, step: 'server' };
    case 'field':
      return { ...state, server: { ...state.server, [action.key]: action.value }, checks: null };
    case 'checked':
      return {
        ...state,
        step: 'check',
        checks: action.error
          ? failedChecks(action.error)
          : checksFrom(action.status, state.server.source === 'file' ? 0 : action.localFormatVersion),
        status: action.status ?? null,
      };
    case 'next':
      if (state.step === 'check') {
        return state.checks?.length && state.checks.every((c) => c.ok) ? { ...state, step: 'transfer', error: null, phase: null, percent: null } : state;
      }
      if (state.step === 'verify') return { ...state, step: 'done' };
      return state;
    case 'progress':
      return { ...state, phase: action.phase, percent: Number.isFinite(action.percent) ? action.percent : null };
    case 'finished':
      return { ...state, step: 'verify', counts: action.counts, phase: 'done', percent: null, error: null };
    case 'failed':
      return { ...state, error: { code: action.code ?? null, error: action.error, expected: action.expected, actual: action.actual }, phase: null, percent: null };
    default:
      return state;
  }
}

/** Cancelling is safe until the server starts replacing its vault. */
export const canCancel = (state) => CANCELLABLE.has(state.phase);

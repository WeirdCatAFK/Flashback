import { useEffect, useReducer, useState } from 'react';
import { initialState, migrationReducer } from './migrationState.js';
import { migrationPreflight, migrationStart, migrationCancel, onMigrationProgress } from '../../api/migration.js';
import { getVaultIdentity } from '../../api/vaults.js';

export default function useMigrationWizard() {
  const [state, dispatch] = useReducer(migrationReducer, initialState);
  const [busy, setBusy] = useState(false);

  useEffect(() => onMigrationProgress((event) => dispatch({ type: 'progress', ...event })), []);

  const check = async () => {
    setBusy(true);
    try {
      const [result, local] = await Promise.all([
        migrationPreflight(state.server),
        getVaultIdentity().catch(() => null),
      ]);
      dispatch(result.ok
        ? { type: 'checked', status: result.status, localFormatVersion: local?.formatVersion ?? 0 }
        : { type: 'checked', error: result });
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    dispatch({ type: 'progress', phase: 'preflight' });
    const result = await migrationStart(state.server);
    dispatch(result.ok ? { type: 'finished', counts: result.counts } : { type: 'failed', ...result });
  };

  return { state, dispatch, busy, check, start, cancel: migrationCancel };
}

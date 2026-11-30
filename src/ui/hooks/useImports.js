import { useState, useCallback } from 'react';
import { applyAnkiMapping } from '../api/documents';
import { uploadFile } from '../api/uploads';
import { invalidateData } from '../utils/dataBus';
import { useT } from '../translations/index';

const isPackage = (fileName) => /\.(zip|apkg)$/i.test(fileName);

export default function useImports() {
  const { t } = useT();
  const [importing, setImporting] = useState(null);
  const [ankiMapping, setAnkiMapping] = useState(null);
  const [ankiBusy, setAnkiBusy] = useState(false);
  const [ankiError, setAnkiError] = useState(null);
  const [error, setError] = useState(null);

  const importFiles = useCallback(async (files, parent = '') => {
    if (!files || !files.length) return;
    setError(null);
    let current = null;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        current = file.name;
        const report = (pct) => setImporting({ done: i, total: files.length, pct, processing: pct >= 100, filename: file.name });
        const target = isPackage(file.name) ? { kind: 'package', targetPath: parent } : { kind: 'document', parentPath: parent };
        const result = await uploadFile(file, target, report);
        if (result?.needsMapping) {
          setAnkiMapping({ report: result, filename: file.name });
          continue;
        }
        setImporting({ done: i + 1, total: files.length, pct: 0, processing: false, filename: file.name });
      }
      invalidateData();
    } catch (err) {
      console.error('Import failed', err);
      setError({ message: err?.message, filename: current });
    } finally {
      setImporting(null);
    }
  }, []);

  const applyMapping = useCallback(async (mappings) => {
    setAnkiBusy(true);
    setAnkiError(null);
    try {
      await applyAnkiMapping(ankiMapping.report.sessionId, mappings);
      setAnkiMapping(null);
      invalidateData();
    } catch (err) {
      console.error('Anki import failed', err);
      setAnkiError(err.message || t('The import failed. Pick the file again to retry.'));
    } finally {
      setAnkiBusy(false);
    }
  }, [ankiMapping, t]);

  return {
    importing, ankiMapping, ankiBusy, ankiError, error, importFiles, applyMapping,
    clearError: () => setError(null),
    cancelMapping: () => { setAnkiMapping(null); setAnkiError(null); },
  };
}

import { useT } from '../../translations/index';

/**
 * A reserved place for a hosted Flashback Sync offer, the alternative to running a server.
 * Off until the service exists: the build sets VITE_FLASHBACK_SYNC_OFFER=1 to show it. It makes no network calls.
 */
export default function SyncOffer() {
  const { t } = useT();
  if (import.meta.env?.VITE_FLASHBACK_SYNC_OFFER !== '1') return null;
  return (
    <aside className="mg-offer" aria-label={t('Flashback Sync')}>
      <h3 className="mg-offer__title">{t('Don’t want to run a server?')}</h3>
      <p className="mg-offer__body">{t('Flashback Sync will host your vault for you. Coming soon.')}</p>
    </aside>
  );
}

import { useT } from "../../translations/index";
import "../base/ConflictBanner.css";

export default function SaveErrorBanner({ error, onRetry, onDiscard }) {
  const { t } = useT();
  return (
    <div className="conflict-banner" role="alert">
      <span className="conflict-banner__message">
        {t("Your changes are not saved: {error}", { error })}
      </span>
      <span className="conflict-banner__actions">
        <button type="button" className="btn btn--quiet btn--sm" onClick={onDiscard}>
          {t("Discard changes")}
        </button>
        <button type="button" className="btn btn--quiet-accent btn--sm" onClick={onRetry}>
          {t("Try again")}
        </button>
      </span>
    </div>
  );
}

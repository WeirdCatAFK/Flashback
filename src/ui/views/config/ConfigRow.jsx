import { useT } from '../../translations/index';
import { useSearchQuery } from './searchContext.js';
import { matches } from './settings.js';

/**
 * A settings row that hides itself when it does not match the search.
 * It matches its label, hint and `words`. Pass a function as children to get `s`,
 * which translates like `t` and adds the text to what the row matches.
 */
export default function ConfigRow({ label, hint, words = '', htmlFor, stack = false, restart = false, children }) {
  const { t } = useT();
  const query = useSearchQuery();
  const found = [label, hint, words];
  const s = (key, vars) => {
    const text = t(key, vars);
    found.push(text);
    return text;
  };
  const control = typeof children === 'function' ? children(s) : children;
  if (!matches(found.filter(Boolean).join(' '), query)) return null;
  const Label = htmlFor ? 'label' : 'span';
  return (
    <div className={`cf-row${stack ? ' is-stack' : ''}`}>
      <div className="cf-label">
        <Label className="cf-label__name" htmlFor={htmlFor}>
          {label}
          {restart && <span className="cf-flag" title={t('Takes effect after a restart')}>{t('restart')}</span>}
        </Label>
        {hint && <small>{hint}</small>}
      </div>
      <div className="cf-control">{control}</div>
    </div>
  );
}

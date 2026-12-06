import { useState } from 'react';
import { useT } from '../../translations/index';
import SegmentedControl from '../../components/base/SegmentedControl';
import { serverGuide } from './serverGuide.js';

function CodeBlock({ code }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mg-code">
      <pre><code>{code}</code></pre>
      <button
        type="button"
        className="btn btn--ghost btn--sm mg-code__copy"
        onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch {} }}
      >
        {copied ? t('Copied') : t('Copy')}
      </button>
    </div>
  );
}

export default function SetupGuide() {
  const { t } = useT();
  const [route, setRoute] = useState('docker');
  const guide = serverGuide(t);
  const steps = guide[route];
  return (
    <div className="mg-guide">
      <SegmentedControl
        label={t('How to run the server')}
        value={route}
        onChange={setRoute}
        options={[
          { value: 'docker', label: t('Docker (recommended)') },
          { value: 'zip', label: t('Server zip') },
        ]}
      />
      <ol className="mg-steps">
        {steps.map((step) => (
          <li key={step.title} className="mg-steps__item">
            <h3 className="mg-steps__title">{step.title}</h3>
            <p className="ob-p">{step.body}</p>
            {step.code && <CodeBlock code={step.code} />}
          </li>
        ))}
      </ol>
      <section className="mg-trouble">
        <h3 className="mg-steps__title">{t('If something goes wrong')}</h3>
        <dl className="mg-trouble__list">
          {guide.troubleshooting.map((item) => (
            <div key={item.problem} className="mg-trouble__item">
              <dt>{item.problem}</dt>
              <dd>
                {item.fix}
                {item.code && <CodeBlock code={item.code} />}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

import { useState, useEffect } from 'react';
import { getMcpConfig } from '../../api/desktop';
import { useT } from '../../translations/index';
import { Rich } from '../../translations/components.jsx';
import ConfigRow from './ConfigRow';
import { useSearching } from './searchContext.js';

const COPIED_MS = 1800;

function Snippet() {
  const { t } = useT();
  const [state, setState] = useState({ data: null, error: null });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getMcpConfig()
      .then((data) => setState({ data, error: null }))
      .catch((error) => setState({ data: null, error }));
  }, []);

  const copy = () => {
    if (!state.data) return;
    navigator.clipboard.writeText(state.data.json);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };

  if (state.error) return <p className="cf-error">{state.error.message}</p>;
  return (
    <div className="cf-code">
      <div className="cf-code__head">
        <span className="cf-group__label">{t('MCP config')}</span>
        <button type="button" className="btn btn--quiet btn--sm" onClick={copy} disabled={!state.data}>{copied ? t('Copied') : t('Copy')}</button>
      </div>
      <pre aria-label={t('MCP server configuration JSON')}>{state.data?.json ?? t('Loading…')}</pre>
    </div>
  );
}

export default function AssistantSection({ diaryAccess, onDiaryAccess }) {
  const { t } = useT();
  const searching = useSearching();
  return (
    <>
      {!searching && (
        <p className="cf-lede">
          {t('Connect an AI assistant to this vault. It can search your notes, draft cards from a document and add them to a deck, from a conversation.')}
        </p>
      )}
      <ConfigRow label={t('Connect an assistant')} stack words="mcp claude config token"
        hint={t('Paste this into the assistant’s settings; Flashback needs to be running.')}>
        <div className="cf-mcp">
          <Snippet />
          <ul className="cf-where">
            <li>
              <b>Claude Desktop</b>{': '}
              <Rich text={t('paste it into {file}, then restart Claude Desktop.')} values={{ file: <code>%APPDATA%\Claude\claude_desktop_config.json</code> }} />
            </li>
            <li>
              <b>Claude Code</b>{': '}
              <Rich text={t('save it as {file} in your project, restart, and run {command} to check.')} values={{ file: <code>.mcp.json</code>, command: <code>/mcp</code> }} />
            </li>
          </ul>
        </div>
      </ConfigRow>
      <ConfigRow label={t('What assistants may read from your diary')} htmlFor="cf-diary-access" words="mcp diary logs privacy access"
        hint={t('Summaries are review counts, pass rates and streaks; entries are anything you wrote. This governs Flashback’s assistant only: one that can run commands on this computer can read the files anyway.')}>
        {(s) => (
          <select id="cf-diary-access" className="field field--sm cf-select" value={diaryAccess} onChange={(e) => onDiaryAccess(e.target.value)}>
            <option value="none">{s('Nothing')}</option>
            <option value="summaries">{s('Daily summaries')}</option>
            <option value="full">{s('Summaries and entries')}</option>
          </select>
        )}
      </ConfigRow>
    </>
  );
}

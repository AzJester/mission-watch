import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { Bootstrap, FeedEnvelope } from '../../../shared/types';
import { getJson, send, useNow } from '../api';
import { Freshness, PlainPanel } from '../components/Panel';
import { ago, utc } from '../format';

interface Account {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  status: 'active' | 'invited' | 'disabled';
  builtIn: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
}

const STATUS_WORDS: Record<Account['status'], string> = { active: 'Active', invited: 'Invited, not set up yet', disabled: 'Disabled' };

function SetupLink({ name, url, onDone }: { name: string; url: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="notice notice--plain" role="status">
      <div className="stack">
        <strong>Setup link for {name}</strong>
        <span>
          Send this to them yourself, by a channel you trust. It works once, for 72 hours, and lets them choose a password and set up their authenticator app. It is not shown again.
        </span>
        <input className="input" readOnly value={url} onFocus={(event) => event.currentTarget.select()} aria-label={`Setup link for ${name}`} />
        <div className="row">
          <button
            type="button"
            className="button"
            onClick={() => {
              void navigator.clipboard.writeText(url).then(() => setCopied(true));
            }}
          >
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button type="button" className="button button--quiet" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export function AccountsView({ boot }: { boot: Bootstrap }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [persist, setPersist] = useState(boot.accountsPersist);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow(60_000);

  const load = useCallback(async () => {
    try {
      const answer = await getJson<{ accounts: Account[]; accountsPersist: boolean }>('/api/admin/accounts');
      setAccounts(answer.accounts);
      setPersist(answer.accountsPersist);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not load accounts');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError(null);
    const answer = await send<{ setupUrl: string }>('POST', '/api/admin/accounts', {
      username: String(values.get('username') ?? ''),
      displayName: String(values.get('displayName') ?? ''),
      role: String(values.get('role') ?? 'member'),
    });
    setBusy(false);
    if (!answer.ok) return setError(answer.body.error ?? 'Could not create the account');
    setLink({ name: String(values.get('username')), url: answer.body.setupUrl });
    form.reset();
    void load();
  }

  async function act(account: Account, action: 'reset' | 'disable' | 'enable' | 'delete') {
    const questions = {
      reset: `Reset ${account.username}? Their password and authenticator stop working and they need a new setup link.`,
      disable: `Disable ${account.username}? They are signed out at once and cannot sign in until you enable them again.`,
      enable: '',
      delete: `Delete ${account.username}? This cannot be undone.`,
    };
    if (questions[action] && !window.confirm(questions[action])) return;
    setError(null);
    const answer =
      action === 'reset'
        ? await send<{ setupUrl: string }>('POST', `/api/admin/accounts/${account.id}/reset`, {})
        : action === 'delete'
          ? await send('DELETE', `/api/admin/accounts/${account.id}`)
          : await send('POST', `/api/admin/accounts/${account.id}/disabled`, { disabled: action === 'disable' });
    if (!answer.ok) return setError(answer.body.error ?? 'That did not work');
    if (action === 'reset') setLink({ name: account.username, url: (answer.body as { setupUrl: string }).setupUrl });
    void load();
  }

  return (
    <div className="view">
      <header className="view__head">
        <h1 className="narrow">Accounts</h1>
        <p>Who can sign in. Everyone signs in with a password and a code from an authenticator app.</p>
      </header>
      <div className="view__grid view__grid--even">
        <div className="view__panels">
          {!persist && (
            <p className="notice">
              <span>
                Accounts you add here are kept in this server's memory or on a disk the host clears, so they are lost when the site restarts. The built-in administrator is not
                affected. Permanent storage is still to be set up.
              </span>
            </p>
          )}
          {error && <p className="notice notice--error">{error}</p>}
          {link && <SetupLink name={link.name} url={link.url} onDone={() => setLink(null)} />}
          <PlainPanel title="People">
            {accounts === null ? (
              <p className="empty">Loading accounts.</p>
            ) : (
              <ul className="rows">
                {accounts.map((account) => (
                  <li key={account.id}>
                    <div className="rows__main">
                      <strong>{account.displayName}</strong>
                      <span>
                        {account.username}, {account.role === 'admin' ? 'administrator' : 'member'}
                        {account.builtIn ? ', set in the host settings' : ''}
                      </span>
                      <span className="rows__sub">
                        {STATUS_WORDS[account.status]}. {account.lastSignInAt ? `Last signed in ${ago(account.lastSignInAt, now)}.` : 'Has not signed in since the last restart.'}
                      </span>
                    </div>
                    {!account.builtIn && (
                      <div className="rows__side rows__side--actions">
                        <button type="button" className="button button--quiet" onClick={() => void act(account, 'reset')}>
                          New setup link
                        </button>
                        <button type="button" className="button button--quiet" disabled={account.id === boot.user.id} onClick={() => void act(account, account.status === 'disabled' ? 'enable' : 'disable')}>
                          {account.status === 'disabled' ? 'Enable' : 'Disable'}
                        </button>
                        <button type="button" className="button button--quiet" disabled={account.id === boot.user.id} onClick={() => void act(account, 'delete')}>
                          Delete
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </PlainPanel>
        </div>
        <div className="view__panels">
          <PlainPanel title="Invite someone">
            <form className="stack" onSubmit={(event) => void invite(event)}>
              <div className="field">
                <label htmlFor="invite-username">Sign-in name</label>
                <input className="input" id="invite-username" name="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}" autoCapitalize="none" spellCheck={false} autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="invite-display">Name shown in the app</label>
                <input className="input" id="invite-display" name="displayName" maxLength={80} autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="invite-role">Role</label>
                <select className="input" id="invite-role" name="role" defaultValue="member">
                  <option value="member">Member: can view everything</option>
                  <option value="admin">Administrator: can also manage accounts</option>
                </select>
              </div>
              <button type="submit" className="button button--primary" disabled={busy}>
                Create account and setup link
              </button>
              <p className="small">No email is sent. You get a link to pass on, and the person chooses their own password.</p>
            </form>
          </PlainPanel>
        </div>
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<FeedEnvelope['status'], string> = { ok: 'Working', stale: 'Showing an older reading', error: 'Not answering', 'needs-key': 'Needs a key', pending: 'Starting' };

export function SourcesView() {
  const [feeds, setFeeds] = useState<FeedEnvelope[] | null>(null);
  const now = useNow(30_000);
  useEffect(() => {
    let live = true;
    const load = () =>
      getJson<{ feeds: FeedEnvelope[] }>('/api/status')
        .then((answer) => live && setFeeds(answer.feeds))
        .catch(() => undefined);
    void load();
    const id = window.setInterval(() => void load(), 60_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, []);

  return (
    <div className="view">
      <header className="view__head">
        <h1 className="narrow">Data sources</h1>
        <p>Every figure in the app comes from one of these public sources. This page shows whether each is answering, and the terms it is published under.</p>
      </header>
      <div className="view__panels view__panels--wide">
        <PlainPanel title="Feeds">
          {feeds === null ? (
            <p className="empty">Loading the list.</p>
          ) : (
            <div className="table-scroll table-scroll--page">
              <table className="sources">
                <thead>
                  <tr>
                    <th scope="col">Feed</th>
                    <th scope="col">State</th>
                    <th scope="col">Source and terms</th>
                  </tr>
                </thead>
                <tbody>
                  {feeds.map((feed) => (
                    <tr key={feed.id}>
                      <th scope="row">
                        {feed.title}
                        <span className="rows__sub">Checked every {feed.refreshSeconds >= 3600 ? `${Math.round(feed.refreshSeconds / 360) / 10} h` : `${Math.round(feed.refreshSeconds / 60)} min`}</span>
                      </th>
                      <td>
                        <span className="state">
                          <i className={`dot dot--${feed.status === 'ok' ? 'good' : feed.status === 'pending' ? 'idle' : feed.status === 'error' ? 'critical' : 'warning'}`} aria-hidden="true" />
                          {STATUS_LABEL[feed.status]}
                        </span>
                        {feed.status !== 'needs-key' && (
                          <span className="rows__sub">
                            <Freshness feed={feed} now={now} />
                          </span>
                        )}
                        {feed.error && <span className="rows__sub">{feed.error}</span>}
                        {feed.checkedAt && <span className="rows__sub">Last tried {utc(feed.checkedAt)}</span>}
                      </td>
                      <td>
                        <a href={feed.source.url} target="_blank" rel="noreferrer">
                          {feed.source.name}
                        </a>
                        <span className="rows__sub">{feed.source.terms}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PlainPanel>
        <PlainPanel title="Map and typeface">
          <p className="prose">
            Coastlines and borders are from Natural Earth, which is in the public domain. US state and county outlines are from the US Census Bureau, by way of the us-atlas package. The
            map is drawn in your browser by MapLibre GL; no outside map service is contacted. The typeface is Archivo, under the SIL Open Font License.
          </p>
        </PlainPanel>
      </div>
    </div>
  );
}

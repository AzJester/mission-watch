import type { ReactNode } from 'react';
import type { FeedEnvelope } from '../../../shared/types';
import { ago, utc } from '../format';

function every(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const hours = seconds / 3600;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" className="icon">
      <path d="M8 1.5 15 14H1L8 1.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 6v4M8 11.6v.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Says how fresh a feed is, or what is wrong with it. */
export function Freshness({ feed, now }: { feed: FeedEnvelope | undefined; now: number }) {
  if (!feed || feed.status === 'pending') return <span className="fresh">Loading</span>;
  if (feed.status === 'ok') return <span className="fresh">Updated {ago(feed.fetchedAt, now)}</span>;
  if (feed.status === 'needs-key') return <span className="fresh fresh--warn"><WarningIcon />Needs a key</span>;
  if (feed.status === 'stale') return <span className="fresh fresh--warn"><WarningIcon />Last good reading {ago(feed.fetchedAt, now)}</span>;
  return <span className="fresh fresh--warn"><WarningIcon />Source not answering</span>;
}

interface PanelProps<T> {
  title: string;
  feed: FeedEnvelope | undefined;
  now: number;
  /** Shown under the title, for a caveat the reader needs before the numbers. */
  caveat?: string;
  children: (data: T) => ReactNode;
}

/**
 * One block of the page fed by one source. It always says where the data came
 * from and how old it is, and says plainly when there is nothing to show.
 */
export function Panel<T>({ title, feed, now, caveat, children }: PanelProps<T>) {
  const data = feed && feed.data !== null ? (feed.data as T) : null;
  return (
    <section className="panel">
      <header className="panel__head">
        <h2 className="narrow">{title}</h2>
        <Freshness feed={feed} now={now} />
      </header>
      {caveat && <p className="panel__caveat">{caveat}</p>}
      <div className="panel__body">
        {feed?.status === 'stale' && (
          <p className="notice">
            <WarningIcon />
            <span>
              Showing the reading from {utc(feed.fetchedAt)}. The latest try failed: {feed.error}.
            </span>
          </p>
        )}
        {data !== null && children(data)}
        {data === null && (!feed || feed.status === 'pending') && <p className="empty">Waiting for the first reading.</p>}
        {data === null && feed?.status === 'needs-key' && <p className="empty">{feed.error}. Until then this panel stays empty.</p>}
        {data === null && feed?.status === 'error' && (
          <p className="empty">
            {feed.source.name} is not answering: {feed.error}. Trying again every {every(feed.refreshSeconds)}.
          </p>
        )}
      </div>
      {feed && (
        <footer className="panel__foot">
          Source:{' '}
          <a href={feed.source.url} target="_blank" rel="noreferrer">
            {feed.source.name}
          </a>
        </footer>
      )}
    </section>
  );
}

/** A block that is not tied to a feed. */
export function PlainPanel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <header className="panel__head">
        <h2 className="narrow">{title}</h2>
        {aside}
      </header>
      <div className="panel__body">{children}</div>
    </section>
  );
}

/** A number with its label, for a short row of headline figures. */
export function Figure({ label, value, tone, note }: { label: string; value: string; tone?: 'good' | 'warning' | 'serious' | 'critical'; note?: string }) {
  return (
    <div className="figure">
      <dt>{label}</dt>
      <dd>
        {tone && <i className={`dot dot--${tone}`} aria-hidden="true" />}
        <span className="figure__value narrow">{value}</span>
        {note && <span className="figure__note">{note}</span>}
      </dd>
    </div>
  );
}

import type { FeedEnvelope, SourceInfo } from '../../shared/types';

/** How this instance introduces itself to the sources it reads. */
export const USER_AGENT = 'mission-watch-prototype/0.1 (public-data dashboard)';

export interface FetchOptions {
  accept?: string;
  timeoutMs?: number;
}

export interface FeedContext {
  /** Fetches a URL and returns its text. Throws on a non-2xx answer. */
  text(url: string, options?: FetchOptions): Promise<string>;
  /** Fetches a URL and parses its JSON. */
  json<T = unknown>(url: string, options?: FetchOptions): Promise<T>;
  /** The time, injectable for tests. */
  now(): Date;
  env: Record<string, string | undefined>;
}

export interface FeedDefinition<T = unknown> {
  id: string;
  title: string;
  refreshSeconds: number;
  source: SourceInfo;
  /** Name of an environment variable the feed cannot work without. */
  requiresEnv?: string;
  load(context: FeedContext): Promise<T>;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`${new URL(url).host} answered ${status}`);
  }
}

export function createContext(env: Record<string, string | undefined> = process.env): FeedContext {
  async function text(url: string, options: FetchOptions = {}): Promise<string> {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: options.accept ?? 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
      redirect: 'follow',
    });
    if (!response.ok) throw new HttpError(response.status, url);
    return response.text();
  }
  return {
    text,
    async json<T>(url: string, options?: FetchOptions) {
      return JSON.parse(await text(url, options)) as T;
    },
    now: () => new Date(),
    env,
  };
}

/** Turns a failed fetch into one plain line for the log and the page. */
export function explain(error: unknown): string {
  if (error instanceof HttpError) return error.message;
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'The source did not answer in time';
    const cause = (error as { cause?: { code?: string } }).cause;
    if (cause?.code) return `Could not reach the source (${cause.code})`;
    return error.message.slice(0, 160);
  }
  return 'Unknown error';
}

/** Holds the last good result of every feed and refreshes each on its own clock. */
export class FeedRunner {
  private readonly envelopes = new Map<string, FeedEnvelope>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly feeds: FeedDefinition[],
    private readonly context: FeedContext,
    private readonly log: (line: string) => void = () => {},
  ) {
    for (const feed of feeds) {
      const missingKey = feed.requiresEnv !== undefined && !context.env[feed.requiresEnv];
      this.envelopes.set(feed.id, {
        id: feed.id,
        title: feed.title,
        status: missingKey ? 'needs-key' : 'pending',
        fetchedAt: null,
        checkedAt: null,
        refreshSeconds: feed.refreshSeconds,
        error: missingKey ? `Set ${feed.requiresEnv} to turn this feed on` : null,
        source: feed.source,
        data: null,
      });
    }
  }

  get(id: string): FeedEnvelope | undefined {
    return this.envelopes.get(id);
  }

  all(): FeedEnvelope[] {
    return [...this.envelopes.values()];
  }

  /** Runs one feed once and records the outcome. Never throws. */
  async refresh(id: string): Promise<FeedEnvelope> {
    const feed = this.feeds.find((candidate) => candidate.id === id);
    const envelope = this.envelopes.get(id);
    if (!feed || !envelope) throw new Error(`No feed named ${id}`);
    if (envelope.status === 'needs-key') return envelope;
    const checkedAt = this.context.now().toISOString();
    try {
      const data = await feed.load(this.context);
      const next: FeedEnvelope = { ...envelope, status: 'ok', data, fetchedAt: checkedAt, checkedAt, error: null };
      this.envelopes.set(id, next);
      return next;
    } catch (error) {
      const message = explain(error);
      this.log(`[feed ${id}] ${message}`);
      const next: FeedEnvelope = {
        ...envelope,
        status: envelope.data === null ? 'error' : 'stale',
        checkedAt,
        error: message,
      };
      this.envelopes.set(id, next);
      return next;
    }
  }

  /** Starts every feed, spread over the first seconds so sources are not hit at once. */
  start(): void {
    this.feeds.forEach((feed, index) => {
      const first = setTimeout(() => {
        void this.refresh(feed.id);
        const timer = setInterval(() => void this.refresh(feed.id), feed.refreshSeconds * 1000);
        timer.unref();
        this.timers.set(feed.id, timer);
      }, index * 700);
      first.unref();
    });
  }

  stop(): void {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
  }
}

/** Reads a number out of loosely typed source data. */
export function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Turns a source timestamp into ISO, or null when it is not a date. */
export function iso(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

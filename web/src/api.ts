import { useEffect, useRef, useState } from 'react';
import type { Bootstrap, FeedEnvelope } from '../../shared/types';

/** Sends the browser back to sign-in when the session has ended. */
function signedOut(): never {
  window.location.replace('/signin');
  throw new Error('Signed out');
}

export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (response.status === 401) signedOut();
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return (await response.json()) as T;
}

export interface SendResult<T> {
  ok: boolean;
  status: number;
  body: T & { error?: string };
}

export async function send<T = Record<string, unknown>>(method: 'POST' | 'DELETE', path: string, payload?: object): Promise<SendResult<T>> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (payload !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(payload);
  }
  const response = await fetch(path, init);
  if (response.status === 401) signedOut();
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  return { ok: response.ok, status: response.status, body };
}

export function useBootstrap(): { data: Bootstrap | null; error: string | null } {
  const [state, setState] = useState<{ data: Bootstrap | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    getJson<Bootstrap>('/api/bootstrap')
      .then((data) => live && setState({ data, error: null }))
      .catch((error: unknown) => live && setState({ data: null, error: error instanceof Error ? error.message : 'Could not load' }));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

export type Feeds = Record<string, FeedEnvelope | undefined>;

const POLL_MS = 60_000;

/**
 * Keeps a set of feeds current. Asks once a minute while the tab is visible,
 * and again as soon as the tab comes back into view. The last answer stays on
 * screen while the next one loads.
 */
export function useFeeds(ids: string[]): { feeds: Feeds; offline: boolean } {
  const key = ids.join(',');
  const [feeds, setFeeds] = useState<Feeds>({});
  const [offline, setOffline] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    async function load() {
      if (document.hidden) return;
      try {
        const answer = await getJson<{ feeds: FeedEnvelope[] }>(`/api/feeds?ids=${encodeURIComponent(key)}`);
        if (!live) return;
        setFeeds((previous) => {
          const next: Feeds = { ...previous };
          for (const feed of answer.feeds) next[feed.id] = feed;
          return next;
        });
        setOffline(false);
      } catch {
        if (live) setOffline(true);
      }
    }
    void load();
    timer.current = window.setInterval(() => void load(), POLL_MS);
    const onVisible = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      window.clearInterval(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key]);

  return { feeds, offline };
}

/** Reads a feed's data with its type, or null when there is none yet. */
export function dataOf<T>(feed: FeedEnvelope | undefined): T | null {
  return feed && feed.data !== null ? (feed.data as T) : null;
}

/** The current time, refreshed on a timer, for clocks and "minutes ago" labels. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (value: number) => String(value).padStart(2, '0');

/** "Dec 9, 22:16 UTC". Times are shown in UTC throughout, as operations logs are. */
export function utc(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;
}

/** "Dec 9" */
export function utcDay(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "3 min ago", "2 h ago", "4 d ago" */
export function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'never';
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} d ago`;
}

/** "in 3 h", "in 2 d", for things that have not happened yet. */
export function until(iso: string, now: number): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  if (seconds <= 0) return 'now';
  if (seconds < 3600) return `in ${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 172_800) return `in ${Math.round(seconds / 3600)} h`;
  return `in ${Math.round(seconds / 86_400)} d`;
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** 1,284 below ten thousand, 12.9K above. */
export function count(value: number): string {
  return Math.abs(value) < 10_000 ? whole.format(value) : compact.format(value);
}

export function full(value: number): string {
  return whole.format(value);
}

/** Distance in words a person can picture. */
export function distance(km: number | null): string {
  if (km === null) return 'Unknown';
  if (km >= 149_597_870) return `${(km / 149_597_870.7).toFixed(km >= 1_495_978_707 ? 0 : 1)} AU`;
  if (km >= 1_000_000) return `${(km / 1_000_000).toFixed(km >= 10_000_000 ? 0 : 1)} million km`;
  return `${whole.format(km)} km`;
}

/** Round-trip light time: "22 min", "1.3 s", "18.6 h". */
export function lightTime(seconds: number | null): string {
  if (seconds === null) return '';
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

export function dataRate(bps: number | null): string {
  if (bps === null) return '';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mb/s`;
  if (bps >= 1000) return `${(bps / 1000).toFixed(bps >= 10_000 ? 0 : 1)} kb/s`;
  return `${Math.round(bps)} b/s`;
}

/** Splits a countdown into the parts a range clock shows. */
export function clockParts(targetIso: string, now: number): { sign: 'T−' | 'T+'; days: number; text: string } {
  const delta = new Date(targetIso).getTime() - now;
  const total = Math.floor(Math.abs(delta) / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return { sign: delta >= 0 ? 'T−' : 'T+', days, text: `${two(hours)}:${two(minutes)}:${two(seconds)}` };
}

/** Pulls the video id out of a YouTube address, for an embed. */
export function youtubeId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = parsed.pathname.slice(1);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
      else {
        const match = /^\/(?:live|embed|shorts)\/([^/]+)/.exec(parsed.pathname);
        id = match?.[1] ?? null;
      }
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

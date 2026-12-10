import type { Launch } from '../../../shared/types';
import { useNow } from '../api';
import { clockParts, until, utc } from '../format';

const DESTINATION: Record<Launch['destination'], string> = {
  lunar: 'Moon',
  'deep-space': 'Deep space',
  'earth-orbit': 'Earth orbit',
  suborbital: 'Suborbital',
  unknown: 'Not announced',
};

export function destinationLabel(launch: Launch): string {
  return launch.destination === 'earth-orbit' && launch.orbit !== 'Unknown' ? launch.orbit : DESTINATION[launch.destination];
}

/** The next launch that has a firm time: confirmed first, otherwise the soonest listed. */
export function nextLaunch(launches: Launch[], now: number): Launch | null {
  const upcoming = launches.filter((launch) => new Date(launch.net).getTime() > now - 10 * 60_000);
  return upcoming.find((launch) => launch.status === 'Go') ?? upcoming[0] ?? null;
}

/** The range clock: the one large element on a page, counting down to the next launch. */
export function RangeClock({ launch }: { launch: Launch }) {
  const now = useNow(1000);
  const { sign, days, text } = clockParts(launch.net, now);
  return (
    <div className="clock">
      <p className="clock__label">
        Next launch{launch.status === 'Go' ? ', time confirmed' : `, ${launch.statusName.toLowerCase()}`}
      </p>
      <p className="clock__time narrow" aria-label={`${sign === 'T−' ? 'T minus' : 'T plus'} ${days > 0 ? `${days} days ` : ''}${text}`}>
        <span className="clock__sign">{sign}</span>
        {days > 0 && <span className="clock__days">{days}d</span>}
        <span>{text}</span>
      </p>
      <p className="clock__name narrow">{launch.name}</p>
      <p className="clock__where">
        {launch.pad}
        {launch.location ? `, ${launch.location}` : ''}
      </p>
      <p className="clock__where">
        {utc(launch.net)}, bound for {destinationLabel(launch).toLowerCase()}
      </p>
    </div>
  );
}

export function LaunchList({ launches, now, limit }: { launches: Launch[]; now: number; limit: number }) {
  const upcoming = launches.filter((launch) => new Date(launch.net).getTime() > now - 60 * 60_000).slice(0, limit);
  if (upcoming.length === 0) return <p className="empty">No launches are listed.</p>;
  return (
    <ol className="rows">
      {upcoming.map((launch) => (
        <li key={launch.id}>
          <div className="rows__main">
            <strong>{launch.mission}</strong>
            <span>
              {launch.rocket}, {launch.provider}
            </span>
            <span className="rows__sub">
              {launch.pad}
              {launch.location ? `, ${launch.location}` : ''}
            </span>
          </div>
          <div className="rows__side">
            <span className="rows__when">{until(launch.net, now)}</span>
            <span className="rows__sub">{utc(launch.net)}</span>
            <span className={`tag${launch.status === 'Go' ? ' tag--good' : ''}`}>{launch.status === 'Go' ? 'Confirmed' : launch.statusName}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

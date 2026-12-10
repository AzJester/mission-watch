import { useEffect, useMemo, useState } from 'react';
import type { VideoStream } from '../../../shared/types';
import { youtubeId } from '../format';

export interface Webcast {
  id: string;
  title: string;
  owner: string;
  url: string;
  live: boolean;
}

interface Choice {
  id: string;
  title: string;
  owner: string;
  note: string;
  embedUrl: string;
  watchUrl: string;
}

/**
 * One player and a list of streams to put in it. Nothing loads from the video
 * site until the person presses play, and every stream has a link out, because
 * a channel can refuse to play inside another page.
 */
export function VideoPanel({ streams, webcasts = [] }: { streams: VideoStream[]; webcasts?: Webcast[] }) {
  const choices = useMemo<Choice[]>(() => {
    const fromWebcasts = webcasts.flatMap((webcast): Choice[] => {
      const id = youtubeId(webcast.url);
      if (!id) return [];
      return [
        {
          id: `webcast-${webcast.id}-${id}`,
          title: webcast.title,
          owner: webcast.owner,
          note: webcast.live ? 'Live now' : 'Scheduled webcast',
          embedUrl: `https://www.youtube-nocookie.com/embed/${id}?mute=1`,
          watchUrl: `https://www.youtube.com/watch?v=${id}`,
        },
      ];
    });
    const fromChannels = streams.map(
      (stream): Choice => ({
        id: stream.id,
        title: stream.title,
        owner: stream.owner,
        note: stream.cadence === 'always' ? 'Streams around the clock' : 'Streams during events',
        embedUrl: stream.embedUrl,
        watchUrl: stream.watchUrl,
      }),
    );
    return [...fromWebcasts, ...fromChannels];
  }, [streams, webcasts]);

  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const current = choices.find((choice) => choice.id === selected) ?? choices[0];

  // Changing the mission area changes the list; stop whatever was playing.
  const signature = choices.map((choice) => choice.id).join(',');
  useEffect(() => {
    setPlaying(false);
    setSelected(null);
  }, [signature]);

  if (!current) return <p className="empty">No streams are listed for this area yet.</p>;

  return (
    <div className="video">
      <div className="video__frame">
        {playing ? (
          <iframe
            key={current.id}
            src={`${current.embedUrl}${current.embedUrl.includes('?') ? '&' : '?'}autoplay=1`}
            title={`${current.title}, ${current.owner}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            // The video site refuses embeds that send no referrer at all; this sends the site's origin only.
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button type="button" className="video__poster" onClick={() => setPlaying(true)}>
            <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden="true">
              <circle cx="24" cy="24" r="22" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M19 15v18l15-9z" fill="currentColor" />
            </svg>
            <span className="narrow">Play {current.title}</span>
            <small>{current.owner}. Loads from YouTube when you press play.</small>
          </button>
        )}
      </div>
      <div className="video__meta">
        <span>
          <strong>{current.title}</strong>, {current.owner}
        </span>
        <a href={current.watchUrl} target="_blank" rel="noreferrer">
          Open on YouTube
        </a>
      </div>
      <ul className="video__list">
        {choices.map((choice) => (
          <li key={choice.id}>
            <button
              type="button"
              aria-pressed={choice.id === current.id}
              onClick={() => {
                setSelected(choice.id);
                setPlaying(true);
              }}
            >
              <span>{choice.title}</span>
              <small>{choice.note}</small>
            </button>
          </li>
        ))}
      </ul>
      <p className="small">If a stream says it is unavailable, the channel is not live or does not allow playing here. Use the link to watch it on YouTube.</p>
    </div>
  );
}

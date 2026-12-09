import type { SectionId, VideoStream } from '../shared/types';

type Where = SectionId | 'overview';

/**
 * Live streams by YouTube channel. Channel IDs were checked against each
 * channel's public feed on 2026-12-09. A channel embed plays whatever the
 * channel is streaming now, and shows "unavailable" when it is streaming nothing
 * or the owner has turned embedding off, so every stream also carries a link out.
 */
const CHANNELS: { id: string; channel: string; title: string; owner: string; cadence: VideoStream['cadence']; sections: Where[] }[] = [
  { id: 'nasa', channel: 'UCLA_DiR1FfKNvjuUpBHmylQ', title: 'NASA live', owner: 'NASA', cadence: 'always', sections: ['overview', 'space-warfighting', 'exploration-lunar'] },
  { id: 'nasaspaceflight', channel: 'UCSUu1lih2RifWkKtDOJdsBA', title: 'Launch site cameras', owner: 'NASASpaceflight', cadence: 'always', sections: ['space-warfighting', 'exploration-lunar'] },
  { id: 'spaceflight-now', channel: 'UCoLdERT4-TJ82PJOHSrsZLQ', title: 'Launch coverage', owner: 'Spaceflight Now', cadence: 'events', sections: ['space-warfighting'] },
  { id: 'esa', channel: 'UCIBaDdAbGlFDeS33shmlD0A', title: 'ESA events', owner: 'European Space Agency', cadence: 'events', sections: ['exploration-lunar'] },
  { id: 'dow', channel: 'UCpuofAxlrUAgnu7QEwKQwxw', title: 'Pentagon briefings', owner: 'U.S. Department of War', cadence: 'events', sections: ['layered-defense', 'air-missile-defense'] },
  { id: 'aljazeera', channel: 'UCNye-wNBqNL5ZzHSJj3l8Bg', title: 'Al Jazeera English', owner: 'Al Jazeera', cadence: 'always', sections: ['overview', 'layered-defense', 'air-missile-defense'] },
  { id: 'sky', channel: 'UCoMdktPbSTixAyNGwb-UYkQ', title: 'Sky News', owner: 'Sky News', cadence: 'always', sections: ['overview', 'layered-defense', 'air-missile-defense'] },
  { id: 'dw', channel: 'UCknLrEdhRCp1aegoMqRaCZg', title: 'DW News', owner: 'Deutsche Welle', cadence: 'always', sections: ['layered-defense', 'critical-infrastructure'] },
  { id: 'france24', channel: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', title: 'France 24 English', owner: 'France 24', cadence: 'always', sections: ['air-missile-defense'] },
  { id: 'bloomberg', channel: 'UCIALMKvObZNtJ6AmdCLP7Lg', title: 'Bloomberg Television', owner: 'Bloomberg', cadence: 'always', sections: ['overview', 'lifecycle-cyber', 'critical-infrastructure'] },
  { id: 'ap', channel: 'UC52X5wxOL_s5yw0dQk7NtgA', title: 'AP live events', owner: 'Associated Press', cadence: 'events', sections: ['critical-infrastructure', 'lifecycle-cyber'] },
];

export const VIDEO_STREAMS: VideoStream[] = CHANNELS.map((entry) => ({
  id: entry.id,
  title: entry.title,
  owner: entry.owner,
  cadence: entry.cadence,
  embedUrl: `https://www.youtube-nocookie.com/embed/live_stream?channel=${entry.channel}&mute=1`,
  watchUrl: `https://www.youtube.com/channel/${entry.channel}/live`,
  sections: entry.sections,
}));

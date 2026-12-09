import type {
  CloseApproach,
  Destination,
  Launch,
  LaunchesData,
  OrbitalData,
  OrbitalObject,
  SpaceEvent,
  SpaceEventsData,
  SpaceWeatherData,
} from '../../shared/types';
import { explain, type FeedDefinition, iso, num, str } from './core';

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

// ---- Launches -------------------------------------------------------------

const LUNAR = /\b(lunar|moon|artemis|clps|cislunar|chang'?e|blue moon|blue ghost|griffin|nova-c|hakuto|chandrayaan|gateway)\b/i;
const DEEP = /\b(heliocentric|mars|venus|mercury|jupiter|saturn|asteroid|lagrange|l1|l2|interplanetary|solar orbit|sun-earth)\b/i;

/** Sorts a launch by where it is going, from its orbit, its programs and its name. */
export function classifyDestination(orbit: string, programs: string[], name: string): Destination {
  const text = [orbit, ...programs, name].join(' ');
  if (LUNAR.test(text)) return 'lunar';
  if (DEEP.test(orbit) || DEEP.test(programs.join(' '))) return 'deep-space';
  if (/suborbital/i.test(orbit)) return 'suborbital';
  if (orbit === '' || /^unknown$/i.test(orbit)) return 'unknown';
  return 'earth-orbit';
}

function videoUrls(value: unknown): string[] {
  return list(value)
    .map((entry) => str(obj(entry).url))
    .filter((url) => url.startsWith('https://'));
}

function parseLaunch(raw: unknown): Launch | null {
  const launch = obj(raw);
  const net = iso(launch.net);
  const id = str(launch.id);
  if (!net || !id) return null;
  const mission = obj(launch.mission);
  const pad = obj(launch.pad);
  const status = obj(launch.status);
  const fullName = str(launch.name);
  const [rocketPart, ...missionParts] = fullName.split(' | ');
  const orbit = str(obj(mission.orbit).name);
  const programs = list(launch.program)
    .map((program) => str(obj(program).name))
    .filter(Boolean);
  return {
    id,
    name: fullName,
    rocket: str(obj(obj(launch.rocket).configuration).full_name) || rocketPart || fullName,
    mission: str(mission.name) || missionParts.join(' | ') || fullName,
    net,
    status: str(status.abbrev, 'TBD'),
    statusName: str(status.name, 'To be determined'),
    provider: str(obj(launch.launch_service_provider).name),
    pad: str(pad.name),
    location: str(obj(pad.location).name),
    lat: num(pad.latitude),
    lon: num(pad.longitude),
    orbit: orbit || 'Unknown',
    destination: classifyDestination(orbit, programs, fullName),
    programs,
    webcastLive: launch.webcast_live === true,
    videoUrls: videoUrls(launch.vid_urls),
    description: str(mission.description).slice(0, 600),
  };
}

/**
 * `normal` is the launch list. `detailed` is a shorter list of the soonest launches,
 * the only mode that carries webcast addresses, merged in by launch id.
 */
export function parseLaunches(normal: unknown, detailed?: unknown): LaunchesData {
  const videos = new Map<string, { urls: string[]; live: boolean }>();
  for (const raw of list(obj(detailed).results)) {
    const launch = obj(raw);
    videos.set(str(launch.id), { urls: videoUrls(launch.vid_urls), live: launch.webcast_live === true });
  }
  const launches: Launch[] = [];
  for (const raw of list(obj(normal).results)) {
    const launch = parseLaunch(raw);
    if (!launch) continue;
    const extra = videos.get(launch.id);
    if (extra) {
      if (extra.urls.length > 0) launch.videoUrls = extra.urls;
      launch.webcastLive = launch.webcastLive || extra.live;
    }
    launches.push(launch);
  }
  launches.sort((a, b) => a.net.localeCompare(b.net));
  return { launches };
}

const LAUNCH_LIBRARY = 'https://ll.thespacedevs.com/2.3.0';
const LAUNCH_LIBRARY_SOURCE = {
  name: 'Launch Library 2, The Space Devs',
  url: 'https://thespacedevs.com/llapi',
  terms: 'Free tier, limited to 15 requests an hour. Attribution requested.',
};

export const launchesFeed: FeedDefinition<LaunchesData> = {
  id: 'launches',
  title: 'Launch schedule',
  // Two requests a refresh, and the events feed makes two more an hour: 8 of the 15 allowed.
  refreshSeconds: 20 * 60,
  source: LAUNCH_LIBRARY_SOURCE,
  async load(context) {
    const normal = await context.json(`${LAUNCH_LIBRARY}/launches/upcoming/?limit=40&mode=normal`);
    let detailed: unknown;
    try {
      detailed = await context.json(`${LAUNCH_LIBRARY}/launches/upcoming/?limit=6&mode=detailed`);
    } catch {
      detailed = undefined; // the schedule still stands without webcast links
    }
    return parseLaunches(normal, detailed);
  },
};

// ---- Space events ---------------------------------------------------------

export function parseSpaceEvents(raw: unknown): SpaceEventsData {
  const events: SpaceEvent[] = [];
  for (const entry of list(obj(raw).results)) {
    const event = obj(entry);
    const date = iso(event.date);
    if (!date) continue;
    events.push({
      id: String(event.id ?? ''),
      name: str(event.name),
      type: str(obj(event.type).name, 'Event'),
      date,
      location: str(event.location),
      description: str(event.description).slice(0, 500),
      webcastLive: event.webcast_live === true,
      videoUrls: videoUrls(event.vid_urls),
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  return { events };
}

export const spaceEventsFeed: FeedDefinition<SpaceEventsData> = {
  id: 'space-events',
  title: 'Mission events',
  refreshSeconds: 30 * 60,
  source: LAUNCH_LIBRARY_SOURCE,
  async load(context) {
    return parseSpaceEvents(await context.json(`${LAUNCH_LIBRARY}/events/upcoming/?limit=20`));
  },
};

// ---- Space weather --------------------------------------------------------

function scaleOf(value: unknown): { scale: number; text: string } {
  const entry = obj(value);
  return { scale: num(entry.Scale) ?? 0, text: str(entry.Text, 'none') };
}

/** Pulls the one-line subject out of a NOAA space weather message. */
export function alertHeadline(message: string): string {
  const lines = message.split(/\r?\n/).map((line) => line.trim());
  const subject = lines.find((line) =>
    /^(CONTINUED |EXTENDED |CANCEL |CANCELLATION )?(ALERT|WARNING|WATCH|SUMMARY)\b[^:]*:/.test(line),
  );
  return subject ?? lines.find((line) => line !== '' && !/^(Space Weather Message Code|Serial Number|Issue Time)/.test(line)) ?? '';
}

export function parseSpaceWeather(scales: unknown, kp: unknown, alerts: unknown): SpaceWeatherData {
  const days = obj(scales);
  const today = obj(days['0']);
  const observed = iso(`${str(today.DateStamp)}T${str(today.TimeStamp)}Z`);
  if (!observed) throw new Error('NOAA scales had no timestamp');
  const outlook: SpaceWeatherData['outlook'] = [];
  for (const key of ['1', '2', '3']) {
    const day = obj(days[key]);
    if (!day.DateStamp) continue;
    outlook.push({
      date: str(day.DateStamp),
      radioMinorPct: num(obj(day.R).MinorProb),
      radioMajorPct: num(obj(day.R).MajorProb),
      radiationPct: num(obj(day.S).Prob),
      geomagnetic: num(obj(day.G).Scale),
    });
  }
  const series = list(kp)
    .map((row) => {
      const entry = obj(row);
      // Older files are arrays of arrays with a header row; newer ones are objects.
      const time = Array.isArray(row) ? iso(`${String(row[0]).replace(' ', 'T')}Z`) : iso(`${str(entry.time_tag)}Z`);
      const value = Array.isArray(row) ? num(row[1]) : num(entry.Kp);
      return time && value !== null ? { time, kp: value } : null;
    })
    .filter((row): row is { time: string; kp: number } => row !== null)
    .slice(-56);
  const messages = list(alerts)
    .map((row) => {
      const entry = obj(row);
      const issued = iso(`${str(entry.issue_datetime).replace(' ', 'T')}Z`);
      return issued
        ? { issued, productId: str(entry.product_id), headline: alertHeadline(str(entry.message)).slice(0, 200) }
        : null;
    })
    .filter((row): row is SpaceWeatherData['alerts'][number] => row !== null)
    .sort((a, b) => b.issued.localeCompare(a.issued))
    .slice(0, 12);
  return {
    observedAt: observed,
    now: { r: scaleOf(today.R), s: scaleOf(today.S), g: scaleOf(today.G) },
    outlook,
    kp: series,
    alerts: messages,
  };
}

const SWPC = 'https://services.swpc.noaa.gov/products';

export const spaceWeatherFeed: FeedDefinition<SpaceWeatherData> = {
  id: 'space-weather',
  title: 'Space weather',
  refreshSeconds: 5 * 60,
  source: {
    name: 'NOAA Space Weather Prediction Center',
    url: 'https://www.swpc.noaa.gov/',
    terms: 'US government work, public domain.',
  },
  async load(context) {
    const [scales, kp, alerts] = await Promise.all([
      context.json(`${SWPC}/noaa-scales.json`),
      context.json(`${SWPC}/noaa-planetary-k-index.json`),
      context.json(`${SWPC}/alerts.json`),
    ]);
    return parseSpaceWeather(scales, kp, alerts);
  },
};

// ---- Orbital catalog ------------------------------------------------------

/** Keeps the fields an orbit propagator needs from one CelesTrak record. */
function ommOf(raw: unknown): OrbitalObject | null {
  const record = obj(raw);
  const noradId = num(record.NORAD_CAT_ID);
  const epoch = str(record.EPOCH);
  const meanMotion = num(record.MEAN_MOTION);
  if (noradId === null || !epoch || meanMotion === null) return null;
  return {
    name: str(record.OBJECT_NAME).trim(),
    noradId,
    omm: {
      OBJECT_NAME: str(record.OBJECT_NAME),
      OBJECT_ID: str(record.OBJECT_ID),
      EPOCH: epoch,
      MEAN_MOTION: meanMotion,
      ECCENTRICITY: num(record.ECCENTRICITY) ?? 0,
      INCLINATION: num(record.INCLINATION) ?? 0,
      RA_OF_ASC_NODE: num(record.RA_OF_ASC_NODE) ?? 0,
      ARG_OF_PERICENTER: num(record.ARG_OF_PERICENTER) ?? 0,
      MEAN_ANOMALY: num(record.MEAN_ANOMALY) ?? 0,
      EPHEMERIS_TYPE: 0,
      CLASSIFICATION_TYPE: 'U',
      NORAD_CAT_ID: noradId,
      ELEMENT_SET_NO: num(record.ELEMENT_SET_NO) ?? 999,
      REV_AT_EPOCH: num(record.REV_AT_EPOCH) ?? 0,
      BSTAR: num(record.BSTAR) ?? 0,
      MEAN_MOTION_DOT: num(record.MEAN_MOTION_DOT) ?? 0,
      MEAN_MOTION_DDOT: num(record.MEAN_MOTION_DDOT) ?? 0,
    },
  };
}

/** Crewed stations first, then the rest; visiting vehicles and debris left out. */
export function parseStations(raw: unknown): OrbitalObject[] {
  const stations = list(raw)
    .map(ommOf)
    .filter((station): station is OrbitalObject => station !== null);
  const wanted = stations.filter((station) => /^(ISS \(ZARYA\)|CSS \(TIANHE\)|TIANHE)/i.test(station.name));
  return (wanted.length > 0 ? wanted : stations).slice(0, 4);
}

export function parseNewObjects(raw: unknown): Pick<OrbitalData, 'newObjects' | 'newObjectCount'> {
  const rows = list(raw)
    .map((entry) => {
      const record = obj(entry);
      const noradId = num(record.NORAD_CAT_ID);
      const meanMotion = num(record.MEAN_MOTION);
      const epoch = iso(`${str(record.EPOCH)}Z`);
      if (noradId === null || meanMotion === null || meanMotion <= 0 || !epoch) return null;
      return {
        name: str(record.OBJECT_NAME).trim(),
        noradId,
        epoch,
        inclination: Math.round((num(record.INCLINATION) ?? 0) * 100) / 100,
        periodMin: Math.round((1440 / meanMotion) * 10) / 10,
      };
    })
    .filter((row): row is OrbitalData['newObjects'][number] => row !== null);
  rows.sort((a, b) => b.noradId - a.noradId);
  return { newObjects: rows.slice(0, 40), newObjectCount: rows.length };
}

/** Splits one CSV line, honouring double-quoted fields. */
export function csvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

/** Reads CelesTrak's SOCRATES conjunction list, closest approaches first. */
export function parseCloseApproaches(csv: string): CloseApproach[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = csvLine(lines[0] ?? '').map((name) => name.trim().toUpperCase());
  const column = (name: string) => header.indexOf(name);
  const cols = {
    name1: column('OBJECT_NAME_1'),
    name2: column('OBJECT_NAME_2'),
    tca: column('TCA'),
    range: column('TCA_RANGE'),
    speed: column('TCA_RELATIVE_SPEED'),
    probability: column('MAX_PROB'),
  };
  if (cols.name1 < 0 || cols.name2 < 0 || cols.tca < 0 || cols.range < 0) return [];
  const rows: CloseApproach[] = [];
  for (const line of lines.slice(1)) {
    const cells = csvLine(line);
    const time = iso(`${(cells[cols.tca] ?? '').trim().replace(' ', 'T')}Z`);
    const range = num(cells[cols.range]);
    if (!time || range === null) continue;
    rows.push({
      object1: (cells[cols.name1] ?? '').trim(),
      object2: (cells[cols.name2] ?? '').trim(),
      time,
      minRangeKm: range,
      relativeSpeedKmS: num(cells[cols.speed]) ?? 0,
      maxProbability: cols.probability >= 0 ? num(cells[cols.probability]) : null,
    });
  }
  rows.sort((a, b) => a.minRangeKm - b.minRangeKm);
  return rows.slice(0, 15);
}

const CELESTRAK = 'https://celestrak.org';

/**
 * Joins the three CelesTrak answers. A part that failed keeps its last good value,
 * and is named in `unavailable` when there is none, so a panel never shows a zero
 * that only means "the file did not download".
 */
export function assembleOrbital(
  parts: { stations: OrbitalObject[] | null; recent: Pick<OrbitalData, 'newObjects' | 'newObjectCount'> | null; approaches: CloseApproach[] | null },
  previous: OrbitalData | null,
): OrbitalData {
  const kept = (part: OrbitalData['unavailable'][number]) => previous !== null && !previous.unavailable.includes(part);
  const unavailable: OrbitalData['unavailable'] = [];
  const stations = parts.stations ?? (kept('stations') ? previous!.stations : (unavailable.push('stations'), []));
  const recent =
    parts.recent ??
    (kept('newObjects') ? { newObjects: previous!.newObjects, newObjectCount: previous!.newObjectCount } : (unavailable.push('newObjects'), { newObjects: [], newObjectCount: 0 }));
  const closeApproaches = parts.approaches ?? (kept('closeApproaches') ? previous!.closeApproaches : (unavailable.push('closeApproaches'), []));
  return { stations, ...recent, closeApproaches, unavailable };
}

let lastOrbital: OrbitalData | null = null;

export const orbitalFeed: FeedDefinition<OrbitalData> = {
  id: 'orbital',
  title: 'Orbital catalog',
  // CelesTrak asks that the same data not be fetched more than once every two hours.
  refreshSeconds: 3 * 60 * 60,
  source: {
    name: 'CelesTrak',
    url: 'https://celestrak.org/',
    terms: 'Free to use. Fetch each file at most once every two hours.',
  },
  async load(context) {
    // One request at a time: the source is a small volunteer-run service.
    const attempt = async <T>(part: string, run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (error) {
        // The feed as a whole can still succeed, so say here which file was missing and why.
        console.warn(`[feed orbital] ${part} did not load: ${explain(error)}`);
        return null;
      }
    };
    const stations = await attempt('stations', async () => parseStations(await context.json(`${CELESTRAK}/NORAD/elements/gp.php?GROUP=stations&FORMAT=json`)));
    const recent = await attempt('new objects', async () => parseNewObjects(await context.json(`${CELESTRAK}/NORAD/elements/gp.php?GROUP=last-30-days&FORMAT=json`)));
    // Asking for text/csv by name gets HTTP 406 here, so any type is accepted.
    const approaches = await attempt('close approaches', async () => parseCloseApproaches(await context.text(`${CELESTRAK}/SOCRATES/sort-minRange.csv`, { accept: '*/*' })));
    if (stations === null && recent === null && approaches === null) throw new Error('CelesTrak did not answer');
    lastOrbital = assembleOrbital({ stations, recent, approaches }, lastOrbital);
    return lastOrbital;
  },
};

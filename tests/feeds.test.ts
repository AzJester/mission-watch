import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FeedRunner, type FeedContext, type FeedDefinition } from '../server/feeds/core';
import { parseKev } from '../server/feeds/cyber';
import { parseDsn, parseDsnConfig } from '../server/feeds/exploration';
import {
  parseAdvisory,
  parseAdvisoryIndex,
  parseDeclarations,
  parseDrought,
  parseOutages,
  parseQuakes,
  parseWater,
  parseWeatherAlerts,
} from '../server/feeds/infrastructure';
import { FEEDS } from '../server/feeds/registry';
import {
  alertHeadline,
  classifyDestination,
  csvLine,
  parseCloseApproaches,
  parseLaunches,
  parseNewObjects,
  parseSpaceEvents,
  parseSpaceWeather,
  assembleOrbital,
  parseStations,
} from '../server/feeds/space';
import { SECTIONS } from '../shared/sections';

// Fixtures are trimmed copies of what each source answered on 2026-12-09.
const text = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const json = (name: string) => JSON.parse(text(name)) as unknown;

describe('launches', () => {
  const data = parseLaunches(json('launches.json'), json('launches-detailed.json'));

  it('reads every launch and sorts by liftoff time', () => {
    expect(data.launches).toHaveLength(40);
    const times = data.launches.map((launch) => launch.net);
    expect([...times].sort()).toEqual(times);
  });

  it('keeps pad coordinates, rocket and mission', () => {
    const first = data.launches.find((launch) => launch.name === 'Long March 4B | Unknown Payload');
    expect(first).toMatchObject({ rocket: 'Long March 4B', mission: 'Unknown Payload', status: 'Go', lat: 40.960482, lon: 100.298059 });
  });

  it('sorts launches by destination', () => {
    expect(classifyDestination('Lunar Orbit', [], 'SLS Block 1 | Artemis II')).toBe('lunar');
    expect(classifyDestination('Low Earth Orbit', ['Artemis'], 'Falcon Heavy | Gateway PPE')).toBe('lunar');
    expect(classifyDestination('Heliocentric N/A', [], 'Falcon 9 | IMAP')).toBe('deep-space');
    expect(classifyDestination('Low Earth Orbit', [], 'Falcon 9 | Starlink Group 15-21')).toBe('earth-orbit');
    expect(classifyDestination('Suborbital', [], 'New Shepard | NS-40')).toBe('suborbital');
    expect(classifyDestination('Unknown', [], 'Long March 4B | Unknown Payload')).toBe('unknown');
    expect(classifyDestination('', [], 'Electron | TBD')).toBe('unknown');
  });

  it('still works when the webcast list is missing', () => {
    expect(parseLaunches(json('launches.json')).launches).toHaveLength(40);
  });

  it('skips entries with no usable date', () => {
    expect(parseLaunches({ results: [{ id: 'x', name: 'A | B', net: 'not a date' }, null, 7] }).launches).toEqual([]);
  });
});

describe('space events', () => {
  it('reads events with their webcast links', () => {
    const { events } = parseSpaceEvents(json('events.json'));
    expect(events.length).toBeGreaterThan(5);
    const live = events.find((event) => event.name === 'BepiColombo JAXA MMO separation');
    expect(live).toMatchObject({ type: 'Spacecraft Release', location: 'Mercury', webcastLive: true });
    expect(live?.videoUrls[0]).toBe('https://www.youtube.com/watch?v=TYWBk1vEH_g');
  });
});

describe('space weather', () => {
  const data = parseSpaceWeather(json('swpc-scales.json'), json('swpc-kp.json'), json('swpc-alerts.json'));

  it('reads the current scales and their time', () => {
    expect(data.observedAt).toBe('2026-12-09T22:16:00.000Z');
    expect(data.now).toEqual({ r: { scale: 0, text: 'none' }, s: { scale: 0, text: 'none' }, g: { scale: 0, text: 'none' } });
  });

  it('reads the outlook as chances, not scales', () => {
    expect(data.outlook[0]).toEqual({ date: '2026-12-09', radioMinorPct: 15, radioMajorPct: 1, radiationPct: 1, geomagnetic: 0 });
    expect(data.outlook).toHaveLength(3);
  });

  it('reads the K index series in time order as UTC', () => {
    expect(data.kp.at(-1)).toEqual({ time: '2026-12-09T18:00:00.000Z', kp: 2.67 });
    expect(data.kp.length).toBeLessThanOrEqual(56);
  });

  it('pulls a one-line subject out of each message', () => {
    expect(data.alerts[0]!.issued >= data.alerts[1]!.issued).toBe(true);
    expect(alertHeadline('Space Weather Message Code: ALTEF3\r\nSerial Number: 3787\r\nIssue Time: 2026 Dec 09 0508 UTC\r\n\r\nCONTINUED ALERT: Electron 2MeV Integral Flux exceeded 1,000pfu\nContinuation of Serial Number: 3786')).toBe(
      'CONTINUED ALERT: Electron 2MeV Integral Flux exceeded 1,000pfu',
    );
    for (const alert of data.alerts) expect(alert.headline).not.toBe('');
  });
});

describe('orbital catalog', () => {
  // CelesTrak could not be reached from the build machine, so these rows follow its published layout.
  const omm = {
    OBJECT_NAME: 'ISS (ZARYA)',
    OBJECT_ID: '1998-067A',
    EPOCH: '2026-12-09T12:00:00.000000',
    MEAN_MOTION: 15.5,
    ECCENTRICITY: 0.0004,
    INCLINATION: 51.64,
    RA_OF_ASC_NODE: 120.5,
    ARG_OF_PERICENTER: 80.1,
    MEAN_ANOMALY: 280.2,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: 25544,
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 50000,
    BSTAR: 0.0002,
    MEAN_MOTION_DOT: 0.0001,
    MEAN_MOTION_DDOT: 0,
  };

  it('keeps the crewed stations and their orbital elements', () => {
    const stations = parseStations([omm, { ...omm, OBJECT_NAME: 'PROGRESS-MS 31', NORAD_CAT_ID: 60001 }, { ...omm, OBJECT_NAME: 'CSS (TIANHE)', NORAD_CAT_ID: 48274 }]);
    expect(stations.map((station) => station.name)).toEqual(['ISS (ZARYA)', 'CSS (TIANHE)']);
    expect(stations[0]?.omm).toMatchObject({ MEAN_MOTION: 15.5, NORAD_CAT_ID: 25544 });
  });

  it('names the parts that did not load instead of reporting zero', () => {
    const stations = parseStations([omm]);
    const first = assembleOrbital({ stations, recent: null, approaches: null }, null);
    expect(first.stations).toHaveLength(1);
    expect(first.unavailable).toEqual(['newObjects', 'closeApproaches']);
    expect(first.newObjectCount).toBe(0);
  });

  it('keeps the last good part when a later fetch fails', () => {
    const stations = parseStations([omm]);
    const recent = parseNewObjects([omm]);
    const good = assembleOrbital({ stations, recent, approaches: [] }, null);
    expect(good.unavailable).toEqual([]);
    const later = assembleOrbital({ stations: null, recent: null, approaches: null }, good);
    expect(later.stations).toHaveLength(1);
    expect(later.newObjectCount).toBe(1);
    expect(later.unavailable).toEqual([]);
    // A part that was never loaded stays marked until it loads.
    const partial = assembleOrbital({ stations: null, recent, approaches: null }, null);
    const stillMissing = assembleOrbital({ stations: null, recent: null, approaches: [] }, partial);
    expect(stillMissing.unavailable).toEqual(['stations']);
    expect(stillMissing.newObjectCount).toBe(1);
  });

  it('counts newly catalogued objects and works out the period', () => {
    const data = parseNewObjects([omm, { ...omm, NORAD_CAT_ID: 70000, MEAN_MOTION: 1.0027 }, { OBJECT_NAME: 'bad' }]);
    expect(data.newObjectCount).toBe(2);
    expect(data.newObjects[0]).toMatchObject({ noradId: 70000, periodMin: 1436.1 });
  });

  it('reads close approaches from CSV, nearest first', () => {
    const csv = [
      'NORAD_CAT_ID_1,OBJECT_NAME_1,DSE_1,NORAD_CAT_ID_2,OBJECT_NAME_2,DSE_2,TCA,TCA_RANGE,TCA_RELATIVE_SPEED,MAX_PROB,DILUTION',
      '44713,STARLINK-1007 [+],1.2,12345,"COSMOS 1408 DEB, FRAG",3.4,2026-12-10 03:15:22.123,0.412,14.502,1.2E-03,0.01',
      '25544,ISS (ZARYA) [+],0.5,54321,FENGYUN 1C DEB [-],2.0,2026-12-11 10:00:00.000,0.105,10.1,5.5E-04,0.02',
    ].join('\n');
    const rows = parseCloseApproaches(csv);
    expect(rows.map((row) => row.minRangeKm)).toEqual([0.105, 0.412]);
    expect(rows[1]).toMatchObject({ object2: 'COSMOS 1408 DEB, FRAG', time: '2026-12-10T03:15:22.123Z', relativeSpeedKmS: 14.502, maxProbability: 0.0012 });
    expect(parseCloseApproaches('<html>blocked</html>')).toEqual([]);
  });

  it('splits quoted CSV cells', () => {
    expect(csvLine('a,"b,c","d ""e""",')).toEqual(['a', 'b,c', 'd "e"', '']);
  });
});

describe('deep space network', () => {
  const config = parseDsnConfig(text('dsn-config.xml'));
  const data = parseDsn(text('dsn.xml'), config);

  it('reads the three complexes with coordinates from the config', () => {
    expect(data.stations.map((station) => station.name).sort()).toEqual(['Canberra', 'Goldstone', 'Madrid']);
    expect(data.stations.find((station) => station.id === 'gdscc')).toMatchObject({ lat: 35.2443523, lon: -116.8895382 });
    expect(data.observedAt).toBe(new Date(1796854644000).toISOString());
  });

  it('ties each dish to its complex by order and reads its links', () => {
    const goldstone = data.stations.find((station) => station.id === 'gdscc');
    const dish = goldstone?.dishes.find((candidate) => candidate.name === 'DSS 26');
    expect(dish?.links).toEqual([
      { spacecraft: 'BEPI', spacecraftName: 'BepiColombo', rangeKm: 201000000, lightTimeSec: 1340, region: 'deep', up: false, down: true, downRateBps: 3277, band: 'X' },
    ]);
  });

  it('leaves out maintenance targets and counts spacecraft in contact', () => {
    const goldstone = data.stations.find((station) => station.id === 'gdscc');
    expect(goldstone?.dishes.find((dish) => dish.name === 'DSS 14')?.links).toEqual([]);
    expect(data.spacecraftInContact).toBeGreaterThan(2);
  });

  it('falls back to built-in coordinates without the config', () => {
    const bare = parseDsn(text('dsn.xml'));
    expect(bare.stations.find((station) => station.id === 'mdscc')).toMatchObject({ name: 'Madrid', lat: 40.2413554 });
    expect(bare.stations[0]?.dishes[2]?.links[0]?.spacecraftName).toBe('BEPI');
  });

  it('rejects a file that is not the network status', () => {
    expect(() => parseDsn('<html><body>Access Denied</body></html>')).toThrow();
  });
});

describe('weather alerts', () => {
  const data = parseWeatherAlerts(json('nws-alerts.json'));

  it('counts alerts by severity and lists extreme ones first', () => {
    expect(data.counts.extreme + data.counts.severe).toBe(data.alerts.length);
    expect(data.alerts.length).toBe(49);
    const firstSevere = data.alerts.findIndex((alert) => alert.severity === 'Severe');
    expect(data.alerts.slice(firstSevere).every((alert) => alert.severity === 'Severe')).toBe(true);
  });

  it('turns SAME codes into five-digit county codes', () => {
    const alert = data.alerts.find((candidate) => candidate.area === 'Lower Yukon and Innoko Valleys; Upper Kuskokwim Valley');
    expect(alert).toMatchObject({ event: 'Winter Storm Watch', counties: ['02290'], states: ['AK'], expires: '2026-12-12T18:00:00.000Z' });
  });

  it('tallies alerts by type', () => {
    expect(data.byEvent.reduce((sum, row) => sum + row.count, 0)).toBe(data.alerts.length);
    expect(data.byEvent[0]!.count).toBeGreaterThanOrEqual(data.byEvent.at(-1)!.count);
  });
});

describe('power outages', () => {
  const data = parseOutages(json('odin-by-state.json'), json('odin.json'));

  it('totals customers across the reporting states', () => {
    expect(data.byState[0]).toEqual({ state: 'New York', customers: 9052, incidents: 537 });
    expect(data.customersOut).toBe(data.byState.reduce((sum, row) => sum + row.customers, 0));
  });

  it('reads the largest incidents with a clean utility name', () => {
    expect(data.top[0]).toMatchObject({ utility: 'SOUTHERN CALIFORNIA EDISON CO', county: 'Los Angeles', state: 'California', customers: 1980, cause: 'Equipment Problems' });
    expect(data.top[0]?.lat).toBeCloseTo(34.198, 2);
  });
});

describe('disaster declarations', () => {
  it('folds county rows into one declaration each', () => {
    const data = parseDeclarations(json('fema.json'), 60);
    expect(data.declarations).toHaveLength(7);
    const nj = data.declarations.find((declaration) => declaration.id === 'DR-4967-NJ');
    expect(nj).toMatchObject({ state: 'NJ', type: 'Major disaster', incidentType: 'Coastal Storm', title: 'SEVERE STORMS' });
    expect(data.declarations.reduce((sum, declaration) => sum + declaration.areas, 0)).toBe(60);
  });
});

describe('earthquakes', () => {
  it('reads magnitude, place and position', () => {
    const { quakes } = parseQuakes(json('quakes.json'));
    const quake = quakes.find((candidate) => candidate.id === 'us6000uhct');
    expect(quake).toMatchObject({ mag: 5.1, place: '37 km S of Kimbe, Papua New Guinea', lat: -5.8802, lon: 150.0753, depthKm: 101.723, tsunami: false });
    expect(quakes[0]!.time >= quakes.at(-1)!.time).toBe(true);
  });
});

describe('drought', () => {
  it('keeps one area and orders the weeks oldest first', () => {
    const data = parseDrought(json('drought.json'));
    expect(data.area).toBe('Lower 48 states');
    expect(data.weeks).toHaveLength(6);
    expect(data.weeks.at(-1)).toEqual({ mapDate: '2026-12-01', d0: 58.15, d1: 37.83, d2: 17.76, d3: 8.16, d4: 2.88 });
  });
});

describe('river gauges', () => {
  it('reads gauge counts by flood category', () => {
    expect(parseWater(json('nwps-monitor.json'))).toEqual({
      observed: { major: 8, moderate: 1, minor: 3, action: 34, normal: 7180 },
      forecast: { major: 5, moderate: 1, minor: 14, action: 41 },
    });
  });

  it('rejects an empty answer', () => {
    expect(() => parseWater({})).toThrow();
  });
});

describe('industrial control advisories', () => {
  it('takes the newest advisories from the change list', () => {
    const rows = parseAdvisoryIndex(text('csaf-changes.csv'), 5);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual({ path: '2026/icsa-26-342-09.json', changed: '2026-12-08T07:00:00.000Z' });
  });

  it('refuses paths that are not advisory files', () => {
    expect(parseAdvisoryIndex('"../../etc/passwd","2026-12-08T07:00:00.000000Z"\n"2026/readme.md","2026-12-08T07:00:00.000000Z"', 5)).toEqual([]);
  });

  it('reads vendor, sectors, CVEs and the highest score', () => {
    expect(parseAdvisory(json('csaf-advisory.json'))).toMatchObject({
      id: 'ICSA-26-342-09',
      title: 'Siemens Mendix Runtime',
      vendors: ['Siemens'],
      cves: ['CVE-2026-135278'],
      maxCvss: 5.4,
      sectors: ['Critical Manufacturing', 'Energy'],
      updated: '2026-12-08T07:00:00.000Z',
      url: 'https://www.cisa.gov/news-events/ics-advisories/icsa-26-342-09',
    });
  });
});

describe('known exploited vulnerabilities', () => {
  it('lists the newest entries and counts the last 30 days', () => {
    const data = parseKev(json('kev.json'), new Date('2026-12-09T22:00:00Z'));
    expect(data.catalogVersion).toBe('2026.12.08');
    expect(data.recent[0]).toMatchObject({ cve: 'CVE-2026-145693', vendor: 'Microsoft', product: 'Exchange Server', dateAdded: '2026-12-07' });
    expect(data.addedLast30Days).toBeGreaterThan(0);
    expect(data.addedLast30Days).toBeLessThan(data.total);
  });

  it('rejects an empty catalog', () => {
    expect(() => parseKev({ vulnerabilities: [] }, new Date())).toThrow();
  });
});

describe('feed runner', () => {
  const source = { name: 'Test', url: 'https://example.test', terms: 'none' };
  const context = (env: Record<string, string | undefined> = {}): FeedContext => ({
    text: async () => '',
    json: async <T,>() => ({}) as T,
    now: () => new Date('2026-12-09T00:00:00Z'),
    env,
  });

  it('keeps the last good data when a refresh fails', async () => {
    let fail = false;
    const feed: FeedDefinition<{ n: number }> = {
      id: 'a',
      title: 'A',
      refreshSeconds: 60,
      source,
      async load() {
        if (fail) throw new Error('boom');
        return { n: 1 };
      },
    };
    const runner = new FeedRunner([feed as FeedDefinition], context());
    expect(runner.get('a')?.status).toBe('pending');
    expect(await runner.refresh('a')).toMatchObject({ status: 'ok', data: { n: 1 }, error: null });
    fail = true;
    expect(await runner.refresh('a')).toMatchObject({ status: 'stale', data: { n: 1 }, error: 'boom' });
  });

  it('reports an error when there is no data yet', async () => {
    const feed: FeedDefinition = { id: 'b', title: 'B', refreshSeconds: 60, source, load: async () => Promise.reject(new Error('down')) };
    expect(await new FeedRunner([feed], context()).refresh('b')).toMatchObject({ status: 'error', data: null, error: 'down' });
  });

  it('does not call a feed that lacks its key', async () => {
    let called = 0;
    const feed: FeedDefinition = { id: 'c', title: 'C', refreshSeconds: 60, source, requiresEnv: 'SOME_KEY', load: async () => (called += 1) };
    const runner = new FeedRunner([feed], context());
    expect(await runner.refresh('c')).toMatchObject({ status: 'needs-key' });
    expect(called).toBe(0);
  });
});

describe('sections', () => {
  it('only name feeds that exist', () => {
    const ids = new Set(FEEDS.map((feed) => feed.id));
    for (const section of SECTIONS) for (const feed of section.feeds) expect(ids.has(feed), `${section.id} names ${feed}`).toBe(true);
    expect(new Set(FEEDS.map((feed) => feed.id)).size).toBe(FEEDS.length);
  });
});

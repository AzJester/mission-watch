import type {
  AlertSeverity,
  Declaration,
  DeclarationsData,
  DroughtData,
  DroughtWeek,
  IcsAdvisoriesData,
  IcsAdvisory,
  OutageRow,
  OutagesData,
  Quake,
  QuakesData,
  WaterData,
  WeatherAlert,
  WeatherAlertsData,
} from '../../shared/types';
import { type FeedContext, type FeedDefinition, iso, num, str } from './core';
import { csvLine } from './space';

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

// ---- Weather alerts -------------------------------------------------------

export function parseWeatherAlerts(raw: unknown): WeatherAlertsData {
  const alerts: WeatherAlert[] = [];
  for (const feature of list(obj(raw).features)) {
    const props = obj(obj(feature).properties);
    const severity = str(props.severity);
    const sent = iso(props.sent);
    if ((severity !== 'Extreme' && severity !== 'Severe') || !sent) continue;
    const geocode = obj(props.geocode);
    // SAME codes are a leading digit and then the five-digit county FIPS code.
    const counties = list(geocode.SAME)
      .map((code) => String(code))
      .filter((code) => /^\d{6}$/.test(code))
      .map((code) => code.slice(1));
    const states = [...new Set(list(geocode.UGC).map((code) => String(code).slice(0, 2)))].sort();
    alerts.push({
      id: str(props.id),
      event: str(props.event, 'Alert'),
      severity: severity as AlertSeverity,
      urgency: str(props.urgency),
      headline: str(props.headline),
      area: str(props.areaDesc),
      sent,
      expires: iso(props.ends) ?? iso(props.expires),
      counties: [...new Set(counties)],
      states,
    });
  }
  alerts.sort((a, b) => (a.severity === b.severity ? b.sent.localeCompare(a.sent) : a.severity === 'Extreme' ? -1 : 1));
  const byEvent = new Map<string, number>();
  for (const alert of alerts) byEvent.set(alert.event, (byEvent.get(alert.event) ?? 0) + 1);
  return {
    alerts: alerts.slice(0, 400),
    counts: {
      extreme: alerts.filter((alert) => alert.severity === 'Extreme').length,
      severe: alerts.filter((alert) => alert.severity === 'Severe').length,
    },
    byEvent: [...byEvent.entries()].map(([event, count]) => ({ event, count })).sort((a, b) => b.count - a.count),
  };
}

export const weatherAlertsFeed: FeedDefinition<WeatherAlertsData> = {
  id: 'weather-alerts',
  title: 'Severe weather alerts',
  refreshSeconds: 5 * 60,
  source: {
    name: 'National Weather Service',
    url: 'https://www.weather.gov/alerts',
    terms: 'US government work, public domain. No endorsement by the National Weather Service is implied.',
  },
  async load(context) {
    return parseWeatherAlerts(
      await context.json('https://api.weather.gov/alerts/active?status=actual&message_type=alert&severity=Extreme,Severe', {
        accept: 'application/geo+json',
      }),
    );
  },
};

// ---- Power outages --------------------------------------------------------

export function parseOutages(byState: unknown, top: unknown): OutagesData {
  const states = list(obj(byState).results)
    .map((entry) => {
      const row = obj(entry);
      return { state: str(row.state, 'Unknown'), customers: num(row.customers) ?? 0, incidents: num(row.incidents) ?? 0 };
    })
    .filter((row) => row.incidents > 0)
    .sort((a, b) => b.customers - a.customers);
  const rows: OutageRow[] = list(obj(top).results).map((entry) => {
    const row = obj(entry);
    const centroid = obj(row.centroid);
    return {
      // The source writes the utility as "NAME,ID".
      utility: str(row.name).replace(/,\s*\d+$/, ''),
      county: str(row.county),
      state: str(row.state),
      customers: num(row.metersaffected) ?? 0,
      started: iso(row.reportedstarttime),
      cause: str(row.incident_cause) || str(row.causekind),
      lat: num(centroid.lat),
      lon: num(centroid.lon),
    };
  });
  return {
    customersOut: states.reduce((sum, row) => sum + row.customers, 0),
    incidents: states.reduce((sum, row) => sum + row.incidents, 0),
    byState: states,
    top: rows.filter((row) => row.customers > 0),
  };
}

const ODIN = 'https://ornl.opendatasoft.com/api/explore/v2.1/catalog/datasets/odin-real-time-outages-county/records';

export const outagesFeed: FeedDefinition<OutagesData> = {
  id: 'outages',
  title: 'Power outages',
  refreshSeconds: 10 * 60,
  source: {
    name: 'Oak Ridge National Laboratory, ODIN',
    url: 'https://ornl.opendatasoft.com/explore/dataset/odin-real-time-outages-county/',
    terms: 'No licence is stated. Covers only utilities that report voluntarily, so totals understate the national picture.',
  },
  async load(context) {
    // Every query names its columns: the default answer carries county outlines and is very large.
    const [byState, top] = await Promise.all([
      context.json(`${ODIN}?select=${encodeURIComponent('sum(metersaffected) as customers,count(*) as incidents')}&group_by=state&order_by=${encodeURIComponent('customers desc')}&limit=60`),
      context.json(`${ODIN}?select=name,county,state,metersaffected,reportedstarttime,causekind,incident_cause,centroid&order_by=${encodeURIComponent('metersaffected desc')}&limit=100`),
    ]);
    return parseOutages(byState, top);
  },
};

// ---- Federal disaster declarations ---------------------------------------

const DECLARATION_TYPES: Record<string, string> = { DR: 'Major disaster', EM: 'Emergency', FM: 'Fire management' };

/** The source lists one row for each county in a declaration; this folds them into one. */
export function parseDeclarations(raw: unknown, sinceDays: number): DeclarationsData {
  const byNumber = new Map<string, Declaration>();
  for (const entry of list(obj(raw).DisasterDeclarationsSummaries)) {
    const row = obj(entry);
    const date = iso(row.declarationDate);
    const id = str(row.femaDeclarationString) || String(row.disasterNumber ?? '');
    if (!date || !id) continue;
    const existing = byNumber.get(id);
    if (existing) {
      existing.areas += 1;
      continue;
    }
    const type = str(row.declarationType);
    byNumber.set(id, {
      id,
      state: str(row.state),
      type: DECLARATION_TYPES[type] ?? type,
      date,
      incidentType: str(row.incidentType),
      title: str(row.declarationTitle),
      areas: 1,
    });
  }
  return { sinceDays, declarations: [...byNumber.values()].sort((a, b) => b.date.localeCompare(a.date)) };
}

const DECLARATION_WINDOW_DAYS = 60;

export const declarationsFeed: FeedDefinition<DeclarationsData> = {
  id: 'declarations',
  title: 'Federal disaster declarations',
  refreshSeconds: 60 * 60,
  source: {
    name: 'FEMA, OpenFEMA',
    url: 'https://www.fema.gov/about/openfema/data-sets',
    terms:
      "This product uses the Federal Emergency Management Agency's OpenFEMA API, but is not endorsed by FEMA. The Federal Government or FEMA cannot vouch for the data or analyses derived from these data after the data have been retrieved from the Agency's website(s).",
  },
  async load(context) {
    const since = new Date(context.now().getTime() - DECLARATION_WINDOW_DAYS * 86_400_000).toISOString();
    const query = new URLSearchParams({
      $filter: `declarationDate ge '${since}'`,
      $orderby: 'declarationDate desc',
      $top: '1000',
      $select: 'femaDeclarationString,disasterNumber,state,declarationType,declarationDate,incidentType,declarationTitle',
    });
    return parseDeclarations(
      await context.json(`https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries?${query.toString().replace(/\+/g, '%20')}`),
      DECLARATION_WINDOW_DAYS,
    );
  },
};

// ---- Earthquakes ----------------------------------------------------------

export function parseQuakes(raw: unknown): QuakesData {
  const quakes: Quake[] = [];
  for (const entry of list(obj(raw).features)) {
    const feature = obj(entry);
    const props = obj(feature.properties);
    const coords = list(obj(feature.geometry).coordinates);
    const mag = num(props.mag);
    const time = iso(props.time);
    const lon = num(coords[0]);
    const lat = num(coords[1]);
    if (mag === null || !time || lon === null || lat === null || str(props.type, 'earthquake') !== 'earthquake') continue;
    quakes.push({
      id: str(feature.id),
      mag,
      place: str(props.place, 'Unknown location'),
      time,
      lat,
      lon,
      depthKm: num(coords[2]) ?? 0,
      url: str(props.url),
      tsunami: props.tsunami === 1,
    });
  }
  quakes.sort((a, b) => b.time.localeCompare(a.time));
  return { quakes };
}

export const earthquakesFeed: FeedDefinition<QuakesData> = {
  id: 'earthquakes',
  title: 'Earthquakes, past day',
  refreshSeconds: 5 * 60,
  source: {
    name: 'U.S. Geological Survey',
    url: 'https://earthquake.usgs.gov/earthquakes/map/',
    terms: 'US public domain. Credit: U.S. Geological Survey.',
  },
  async load(context) {
    return parseQuakes(
      await context.json('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson', { accept: 'application/geo+json' }),
    );
  },
};

// ---- Drought --------------------------------------------------------------

export function parseDrought(raw: unknown): DroughtData {
  const rows = list(raw).map(obj);
  // The service answers for the lower 48 and for the whole country; keep one of them.
  const area = rows.some((row) => row.areaOfInterest === 'CONUS') ? 'CONUS' : str(rows[0]?.areaOfInterest);
  const weeks: DroughtWeek[] = [];
  for (const row of rows) {
    const mapDate = iso(`${str(row.mapDate)}Z`);
    if (row.areaOfInterest !== area || !mapDate) continue;
    weeks.push({
      mapDate: mapDate.slice(0, 10),
      d0: num(row.d0) ?? 0,
      d1: num(row.d1) ?? 0,
      d2: num(row.d2) ?? 0,
      d3: num(row.d3) ?? 0,
      d4: num(row.d4) ?? 0,
    });
  }
  weeks.sort((a, b) => a.mapDate.localeCompare(b.mapDate));
  return { area: area === 'CONUS' ? 'Lower 48 states' : 'United States', weeks };
}

function usDate(date: Date): string {
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`;
}

export const droughtFeed: FeedDefinition<DroughtData> = {
  id: 'drought',
  title: 'Drought',
  refreshSeconds: 6 * 60 * 60,
  source: {
    name: 'U.S. Drought Monitor',
    url: 'https://droughtmonitor.unl.edu',
    terms:
      'The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the U.S. Department of Agriculture, the National Oceanic and Atmospheric Administration and NASA. Data courtesy of NDMC, via https://droughtmonitor.unl.edu.',
  },
  async load(context) {
    const end = context.now();
    const start = new Date(end.getTime() - 26 * 7 * 86_400_000);
    return parseDrought(
      await context.json(
        `https://usdmdataservices.unl.edu/api/USStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=us&startdate=${usDate(start)}&enddate=${usDate(end)}&statisticsType=1`,
      ),
    );
  },
};

// ---- River gauges ---------------------------------------------------------

export function parseWater(raw: unknown): WaterData {
  const gauge = obj(obj(raw).gauge);
  const observed = obj(gauge.observed);
  const forecast = obj(gauge.forecast);
  if (num(observed.no_flooding) === null && num(observed.major) === null) throw new Error('The gauge summary was empty');
  const count = (source: Json, key: string) => num(source[key]) ?? 0;
  return {
    observed: {
      major: count(observed, 'major'),
      moderate: count(observed, 'moderate'),
      minor: count(observed, 'minor'),
      action: count(observed, 'action'),
      normal: count(observed, 'no_flooding'),
    },
    forecast: {
      major: count(forecast, 'major'),
      moderate: count(forecast, 'moderate'),
      minor: count(forecast, 'minor'),
      action: count(forecast, 'action'),
    },
  };
}

export const waterFeed: FeedDefinition<WaterData> = {
  id: 'water',
  title: 'River flooding',
  refreshSeconds: 15 * 60,
  source: {
    name: 'NOAA National Water Prediction Service',
    url: 'https://water.noaa.gov/',
    terms: 'US government work. No terms of use are stated for the service.',
  },
  async load(context) {
    return parseWater(await context.json('https://api.water.noaa.gov/nwps/v1/monitor'));
  },
};

// ---- Industrial control system advisories --------------------------------

/** Reads the mirror's change list: one advisory file and its last change time on each line. */
export function parseAdvisoryIndex(csv: string, limit: number): { path: string; changed: string }[] {
  const rows: { path: string; changed: string }[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const [path, changed] = csvLine(line);
    const when = iso(changed);
    // Only this year-and-name shape is accepted, because the path goes into a URL.
    if (path && when && /^\d{4}\/icsm?a-\d{2}-\d{3}-\d{2}\.json$/.test(path)) rows.push({ path, changed: when });
  }
  rows.sort((a, b) => b.changed.localeCompare(a.changed) || b.path.localeCompare(a.path));
  return rows.slice(0, limit);
}

function vendorsOf(tree: unknown): string[] {
  const vendors = new Set<string>();
  const walk = (branches: unknown) => {
    for (const entry of list(branches)) {
      const branch = obj(entry);
      if (branch.category === 'vendor' && typeof branch.name === 'string') vendors.add(branch.name);
      else walk(branch.branches);
    }
  };
  walk(obj(tree).branches);
  return [...vendors];
}

export function parseAdvisory(raw: unknown): IcsAdvisory | null {
  const document = obj(obj(raw).document);
  const tracking = obj(document.tracking);
  const id = str(tracking.id);
  const updated = iso(tracking.current_release_date);
  if (!id || !updated) return null;
  const cves = new Set<string>();
  let maxCvss: number | null = null;
  for (const entry of list(obj(raw).vulnerabilities)) {
    const vulnerability = obj(entry);
    if (typeof vulnerability.cve === 'string') cves.add(vulnerability.cve);
    for (const score of list(vulnerability.scores)) {
      const base = num(obj(obj(score).cvss_v3).baseScore) ?? num(obj(obj(score).cvss_v4).baseScore);
      if (base !== null && (maxCvss === null || base > maxCvss)) maxCvss = base;
    }
  }
  const sectors = list(document.notes)
    .map(obj)
    .filter((note) => str(note.title).toLowerCase() === 'critical infrastructure sectors')
    .flatMap((note) => str(note.text).split(',').map((sector) => sector.trim()))
    .filter(Boolean);
  return {
    id,
    title: str(document.title),
    vendors: vendorsOf(obj(raw).product_tree),
    cves: [...cves],
    maxCvss,
    sectors,
    released: iso(tracking.initial_release_date) ?? updated,
    updated,
    url: `https://www.cisa.gov/news-events/ics-advisories/${id.toLowerCase()}`,
  };
}

const CSAF = 'https://raw.githubusercontent.com/cisagov/CSAF/develop/csaf_files/OT/white';
const ADVISORY_COUNT = 14;
const advisoryCache = new Map<string, IcsAdvisory>();

async function loadAdvisories(context: FeedContext): Promise<IcsAdvisoriesData> {
  const index = parseAdvisoryIndex(await context.text(`${CSAF}/changes.csv`, { accept: 'text/csv' }), ADVISORY_COUNT);
  if (index.length === 0) throw new Error('The advisory list was empty');
  const advisories: IcsAdvisory[] = [];
  for (const entry of index) {
    const key = `${entry.path}@${entry.changed}`;
    let advisory = advisoryCache.get(key);
    if (!advisory) {
      try {
        const parsed = parseAdvisory(await context.json(`${CSAF}/${entry.path}`));
        if (parsed) {
          advisory = parsed;
          advisoryCache.set(key, parsed);
        }
      } catch {
        // One unreadable advisory should not hide the rest.
      }
    }
    if (advisory) advisories.push(advisory);
  }
  if (advisories.length === 0) throw new Error('No advisory could be read');
  if (advisoryCache.size > 200) {
    const keep = new Set(index.map((entry) => `${entry.path}@${entry.changed}`));
    for (const key of advisoryCache.keys()) if (!keep.has(key)) advisoryCache.delete(key);
  }
  return { advisories };
}

export const icsAdvisoriesFeed: FeedDefinition<IcsAdvisoriesData> = {
  id: 'ics-advisories',
  title: 'Industrial control system advisories',
  refreshSeconds: 60 * 60,
  source: {
    name: 'CISA, CSAF advisory repository',
    url: 'https://www.cisa.gov/news-events/cybersecurity-advisories',
    terms: 'No licence is stated for the repository. It republishes vendor advisories; follow each advisory for its own terms.',
  },
  load: loadAdvisories,
};

// ---- Grid (not built) -----------------------------------------------------

export const gridFeed: FeedDefinition<never> = {
  id: 'grid',
  title: 'Grid demand and generation',
  refreshSeconds: 60 * 60,
  requiresEnv: 'EIA_API_KEY',
  source: {
    name: 'U.S. Energy Information Administration',
    url: 'https://www.eia.gov/opendata/',
    terms: 'Public domain. Needs a free key from EIA. Cite as: Source: U.S. Energy Information Administration.',
  },
  async load() {
    throw new Error('A key is set, but this panel has not been built yet');
  },
};

// Types shared by the server and the page.

export type SectionId =
  | 'layered-defense'
  | 'air-missile-defense'
  | 'lifecycle-cyber'
  | 'critical-infrastructure'
  | 'space-warfighting'
  | 'exploration-lunar';

export interface SourceInfo {
  /** Who publishes the data. */
  name: string;
  /** A page a person can open to see the source. */
  url: string;
  /** One line on the terms the data is published under. */
  terms: string;
}

/**
 * ok        fresh data from the last attempt
 * stale     the last attempt failed; `data` is from an earlier one
 * error     no data yet and the last attempt failed
 * needs-key the source wants a key this instance does not have
 * pending   not fetched yet
 */
export type FeedStatus = 'ok' | 'stale' | 'error' | 'needs-key' | 'pending';

export interface FeedEnvelope<T = unknown> {
  id: string;
  title: string;
  status: FeedStatus;
  /** When `data` was fetched. */
  fetchedAt: string | null;
  /** When the source was last tried. */
  checkedAt: string | null;
  refreshSeconds: number;
  error: string | null;
  source: SourceInfo;
  data: T | null;
}

// ---- Space ----------------------------------------------------------------

export type Destination = 'lunar' | 'deep-space' | 'earth-orbit' | 'suborbital' | 'unknown';

export interface Launch {
  id: string;
  name: string;
  rocket: string;
  mission: string;
  /** Planned liftoff, ISO time. */
  net: string;
  status: string;
  statusName: string;
  provider: string;
  pad: string;
  location: string;
  lat: number | null;
  lon: number | null;
  orbit: string;
  destination: Destination;
  programs: string[];
  webcastLive: boolean;
  videoUrls: string[];
  description: string;
}
export interface LaunchesData {
  launches: Launch[];
}

export interface SpaceEvent {
  id: string;
  name: string;
  type: string;
  date: string;
  location: string;
  description: string;
  webcastLive: boolean;
  videoUrls: string[];
}
export interface SpaceEventsData {
  events: SpaceEvent[];
}

export interface NoaaScale {
  scale: number;
  text: string;
}
export interface SpaceWeatherData {
  observedAt: string;
  /** NOAA scales: R radio blackouts, S solar radiation storms, G geomagnetic storms. */
  now: { r: NoaaScale; s: NoaaScale; g: NoaaScale };
  /** NOAA's outlook for the coming days. Percentages are chances of at least that level. */
  outlook: {
    date: string;
    /** Chance of an R1 or R2 radio blackout. */
    radioMinorPct: number | null;
    /** Chance of an R3 or stronger radio blackout. */
    radioMajorPct: number | null;
    /** Chance of an S1 or stronger radiation storm. */
    radiationPct: number | null;
    /** Expected geomagnetic storm scale. */
    geomagnetic: number | null;
  }[];
  /** Planetary K index, three-hourly, oldest first. */
  kp: { time: string; kp: number }[];
  alerts: { issued: string; productId: string; headline: string }[];
}

/** Orbital elements in the layout CelesTrak publishes, enough to propagate an orbit. */
export interface OrbitElements {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  EPOCH: string;
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  EPHEMERIS_TYPE: 0;
  CLASSIFICATION_TYPE: 'U';
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  REV_AT_EPOCH: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
}
export interface OrbitalObject {
  name: string;
  noradId: number;
  omm: OrbitElements;
}
export interface CloseApproach {
  object1: string;
  object2: string;
  /** Time of closest approach, ISO. */
  time: string;
  minRangeKm: number;
  relativeSpeedKmS: number;
  maxProbability: number | null;
}
export interface OrbitalData {
  stations: OrbitalObject[];
  newObjects: { name: string; noradId: number; epoch: string; inclination: number; periodMin: number }[];
  newObjectCount: number;
  closeApproaches: CloseApproach[];
  /** Parts the source did not answer for and that no earlier answer could fill. */
  unavailable: ('stations' | 'newObjects' | 'closeApproaches')[];
}

// ---- Exploration ----------------------------------------------------------

export interface DsnLink {
  spacecraft: string;
  spacecraftName: string;
  /** One-way distance in kilometres, null when the network does not report one. */
  rangeKm: number | null;
  /** Round-trip light time in seconds. */
  lightTimeSec: number | null;
  /** Rough place by distance: near Earth, around the Moon, or beyond. */
  region: 'earth' | 'lunar' | 'deep' | 'unknown';
  up: boolean;
  down: boolean;
  downRateBps: number | null;
  band: string;
}
export interface DsnDish {
  name: string;
  activity: string;
  azimuth: number | null;
  elevation: number | null;
  links: DsnLink[];
}
export interface DsnStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  dishes: DsnDish[];
}
export interface DsnData {
  observedAt: string;
  stations: DsnStation[];
  /** Distinct spacecraft the network is in contact with right now. */
  spacecraftInContact: number;
}

// ---- Critical infrastructure ---------------------------------------------

export type AlertSeverity = 'Extreme' | 'Severe';
export interface WeatherAlert {
  id: string;
  event: string;
  severity: AlertSeverity;
  urgency: string;
  headline: string;
  area: string;
  sent: string;
  expires: string | null;
  /** Five-digit county FIPS codes the alert covers. */
  counties: string[];
  states: string[];
}
export interface WeatherAlertsData {
  alerts: WeatherAlert[];
  counts: { extreme: number; severe: number };
  byEvent: { event: string; count: number }[];
}

export interface OutageRow {
  utility: string;
  county: string;
  state: string;
  customers: number;
  started: string | null;
  cause: string;
  lat: number | null;
  lon: number | null;
}
export interface OutagesData {
  customersOut: number;
  incidents: number;
  byState: { state: string; customers: number; incidents: number }[];
  top: OutageRow[];
}

export interface Declaration {
  id: string;
  state: string;
  type: string;
  date: string;
  incidentType: string;
  title: string;
  areas: number;
}
export interface DeclarationsData {
  sinceDays: number;
  declarations: Declaration[];
}

export interface Quake {
  id: string;
  mag: number;
  place: string;
  time: string;
  lat: number;
  lon: number;
  depthKm: number;
  url: string;
  tsunami: boolean;
}
export interface QuakesData {
  quakes: Quake[];
}

export interface DroughtWeek {
  mapDate: string;
  /** Percent of the area in each drought class or worse. */
  d0: number;
  d1: number;
  d2: number;
  d3: number;
  d4: number;
}
export interface DroughtData {
  /** The area the percentages cover. */
  area: string;
  /** Weekly maps, oldest first. */
  weeks: DroughtWeek[];
}

export interface WaterData {
  /** River gauges by observed flood category, nationwide. */
  observed: { major: number; moderate: number; minor: number; action: number; normal: number };
  /** River gauges by forecast flood category. */
  forecast: { major: number; moderate: number; minor: number; action: number };
}

export interface IcsAdvisory {
  id: string;
  title: string;
  vendors: string[];
  cves: string[];
  maxCvss: number | null;
  sectors: string[];
  released: string;
  updated: string;
  url: string;
}
export interface IcsAdvisoriesData {
  advisories: IcsAdvisory[];
}

// ---- Cyber ----------------------------------------------------------------

export interface KevEntry {
  cve: string;
  vendor: string;
  product: string;
  name: string;
  dateAdded: string;
  dueDate: string;
  ransomware: boolean;
}
export interface KevData {
  catalogVersion: string;
  total: number;
  addedLast30Days: number;
  recent: KevEntry[];
}

// ---- Page bootstrap -------------------------------------------------------

export interface VideoStream {
  id: string;
  title: string;
  /** Who runs the stream. */
  owner: string;
  /** Whether the channel streams around the clock or only during events. */
  cadence: 'always' | 'events';
  /** Address for an iframe. */
  embedUrl: string;
  /** Address to open the stream on its own site. */
  watchUrl: string;
  sections: (SectionId | 'overview')[];
}

export interface SectionInfo {
  id: SectionId;
  name: string;
  short: string;
  /** 1 has live data now. 2 is planned. */
  phase: 1 | 2;
  summary: string;
  feeds: string[];
  planned: string[];
}

export interface UserInfo {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
}

export interface Bootstrap {
  appName: string;
  user: UserInfo;
  sections: SectionInfo[];
  videos: VideoStream[];
  /** False when accounts are kept in memory or on a disk the host wipes. */
  accountsPersist: boolean;
}

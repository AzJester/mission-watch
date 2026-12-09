import { XMLParser } from 'fast-xml-parser';
import type { DsnData, DsnDish, DsnLink, DsnStation } from '../../shared/types';
import { type FeedDefinition, iso, num, str } from './core';

type Attrs = Record<string, string>;
type OrderedNode = Record<string, unknown> & { ':@'?: Attrs };

/** Where each complex sits. NASA's own config file overrides these when it loads. */
const SITES: Record<string, { name: string; lat: number; lon: number }> = {
  gdscc: { name: 'Goldstone', lat: 35.2443523, lon: -116.8895382 },
  mdscc: { name: 'Madrid', lat: 40.2413554, lon: -4.2480085 },
  cdscc: { name: 'Canberra', lat: -35.4014, lon: 148.9817 },
};

/** Target names the network uses for itself rather than for a spacecraft. */
const NOT_SPACECRAFT = new Set(['DSN', 'DSS', 'TEST', 'TESTING', 'GBRA', 'RFC', 'VLBI']);

export interface DsnConfig {
  sites: Record<string, { name: string; lat: number; lon: number }>;
  spacecraft: Record<string, string>;
}

export function parseDsnConfig(xml: string): DsnConfig {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    isArray: (name) => name === 'site' || name === 'spacecraft',
  });
  const config = (parser.parse(xml) as { config?: Record<string, unknown> }).config ?? {};
  const sites: DsnConfig['sites'] = {};
  for (const site of ((config.sites as { site?: Attrs[] } | undefined)?.site ?? []) as Attrs[]) {
    const lat = num(site.latitude);
    const lon = num(site.longitude);
    if (site.name && lat !== null && lon !== null) {
      sites[site.name.toLowerCase()] = { name: site.friendlyName ?? site.name, lat, lon };
    }
  }
  const spacecraft: DsnConfig['spacecraft'] = {};
  for (const craft of ((config.spacecraftMap as { spacecraft?: Attrs[] } | undefined)?.spacecraft ?? []) as Attrs[]) {
    if (craft.name && craft.friendlyName) spacecraft[craft.name.toLowerCase()] = craft.friendlyName;
  }
  return { sites, spacecraft };
}

function regionOf(rangeKm: number | null): DsnLink['region'] {
  if (rangeKm === null) return 'unknown';
  if (rangeKm < 150_000) return 'earth';
  if (rangeKm < 500_000) return 'lunar';
  return 'deep';
}

function positive(value: unknown): number | null {
  const parsed = num(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function parseDish(node: OrderedNode): DsnDish {
  const attrs = node[':@'] ?? {};
  const links = new Map<string, DsnLink>();
  const linkFor = (code: string): DsnLink => {
    const key = code.toUpperCase();
    let link = links.get(key);
    if (!link) {
      link = { spacecraft: key, spacecraftName: key, rangeKm: null, lightTimeSec: null, region: 'unknown', up: false, down: false, downRateBps: null, band: '' };
      links.set(key, link);
    }
    return link;
  };
  for (const child of (node.dish as OrderedNode[]) ?? []) {
    const childAttrs = child[':@'] ?? {};
    if ('target' in child) {
      const name = str(childAttrs.name);
      if (!name || NOT_SPACECRAFT.has(name.toUpperCase())) continue;
      const link = linkFor(name);
      link.rangeKm = positive(childAttrs.downlegRange) ?? positive(childAttrs.uplegRange);
      link.lightTimeSec = positive(childAttrs.rtlt);
      link.region = regionOf(link.rangeKm);
    } else if ('upSignal' in child || 'downSignal' in child) {
      const name = str(childAttrs.spacecraft);
      if (!name || NOT_SPACECRAFT.has(name.toUpperCase()) || childAttrs.active !== 'true') continue;
      const link = linkFor(name);
      if (childAttrs.band && !link.band.includes(childAttrs.band)) link.band = link.band ? `${link.band}/${childAttrs.band}` : childAttrs.band;
      if ('upSignal' in child) link.up = true;
      else {
        link.down = true;
        const rate = positive(childAttrs.dataRate);
        if (rate !== null) link.downRateBps = Math.max(link.downRateBps ?? 0, rate);
      }
    }
  }
  return {
    name: str(attrs.name).replace(/^DSS/, 'DSS '),
    activity: str(attrs.activity),
    azimuth: num(attrs.azimuthAngle),
    elevation: num(attrs.elevationAngle),
    links: [...links.values()],
  };
}

/**
 * The feed lists each complex followed by its dishes, as siblings, so the order
 * of elements is what ties a dish to its complex.
 */
export function parseDsn(xml: string, config?: DsnConfig): DsnData {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true });
  const root = (parser.parse(xml) as OrderedNode[]).find((node) => 'dsn' in node);
  if (!root) throw new Error('The network status file had no content');
  const stations: DsnStation[] = [];
  let observedAt: string | null = null;
  for (const node of root.dsn as OrderedNode[]) {
    const attrs = node[':@'] ?? {};
    if ('station' in node) {
      const id = str(attrs.name).toLowerCase();
      const site = config?.sites[id] ?? SITES[id];
      observedAt ??= iso(Number(attrs.timeUTC));
      stations.push({ id, name: site?.name ?? str(attrs.friendlyName, id), lat: site?.lat ?? 0, lon: site?.lon ?? 0, dishes: [] });
    } else if ('dish' in node && stations.length > 0) {
      const dish = parseDish(node);
      for (const link of dish.links) {
        link.spacecraftName = config?.spacecraft[link.spacecraft.toLowerCase()] ?? link.spacecraft;
      }
      stations[stations.length - 1]!.dishes.push(dish);
    }
  }
  if (stations.length === 0) throw new Error('The network status file listed no complexes');
  const inContact = new Set<string>();
  for (const station of stations) {
    for (const dish of station.dishes) {
      for (const link of dish.links) if (link.up || link.down) inContact.add(link.spacecraft);
    }
  }
  return { observedAt: observedAt ?? new Date(0).toISOString(), stations, spacecraftInContact: inContact.size };
}

const DSN = 'https://eyes.nasa.gov/dsn';
let cachedConfig: { loadedAt: number; config: DsnConfig } | null = null;

export const dsnFeed: FeedDefinition<DsnData> = {
  id: 'dsn',
  title: 'Deep Space Network',
  refreshSeconds: 60,
  source: {
    name: 'NASA Deep Space Network Now',
    url: 'https://eyes.nasa.gov/apps/dsn-now/',
    terms: 'NASA material, generally not subject to copyright. Credit NASA as the source. No NASA endorsement is implied.',
  },
  async load(context) {
    const now = context.now().getTime();
    if (!cachedConfig || now - cachedConfig.loadedAt > 24 * 60 * 60 * 1000) {
      try {
        cachedConfig = { loadedAt: now, config: parseDsnConfig(await context.text(`${DSN}/config.xml`, { accept: 'application/xml' })) };
      } catch {
        // Names fall back to the short codes and built-in coordinates.
      }
    }
    const xml = await context.text(`${DSN}/data/dsn.xml?r=${Math.floor(now / 5000)}`, { accept: 'application/xml' });
    return parseDsn(xml, cachedConfig?.config);
  },
};

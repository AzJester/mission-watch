import type { DsnStation, Launch, OutageRow, Quake, WeatherAlert } from '../../../shared/types';
import { count, until, utc } from '../format';
import type { MapPoint, Overlay } from './MapView';
import type { StationTrack } from './tracks';

function color(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** One mark for each pad, listing the launches due from it. */
export function launchOverlay(launches: Launch[], now: number, label = 'Launch pads with a launch scheduled'): Overlay {
  const pads = new Map<string, MapPoint>();
  for (const launch of launches) {
    if (launch.lat === null || launch.lon === null || new Date(launch.net).getTime() < now - 3600_000) continue;
    const key = `${launch.lat.toFixed(2)},${launch.lon.toFixed(2)}`;
    const line = `${launch.mission}, ${until(launch.net, now)} (${utc(launch.net)})`;
    const pad = pads.get(key);
    if (pad) {
      if (pad.lines.length < 4) pad.lines.push(line);
    } else {
      pads.set(key, { id: key, lon: launch.lon, lat: launch.lat, title: launch.location || launch.pad, lines: [line] });
    }
  }
  return { id: 'launches', kind: 'points', label, color: color('--series-1', '#338ced'), points: [...pads.values()], minRadius: 5, maxRadius: 5 };
}

/** Circles sized by magnitude. */
export function quakeOverlay(quakes: Quake[], minMagnitude: number): Overlay {
  const points = quakes
    .filter((quake) => quake.mag >= minMagnitude)
    .map((quake): MapPoint => ({
      id: quake.id,
      lon: quake.lon,
      lat: quake.lat,
      size: Math.min(1, Math.max(0, (quake.mag - 2.5) / 5)),
      title: `Magnitude ${quake.mag.toFixed(1)}`,
      lines: [quake.place, utc(quake.time), `${Math.round(quake.depthKm)} km deep`],
    }));
  return { id: 'quakes', kind: 'points', label: `Earthquakes, past day, magnitude ${minMagnitude}+`, color: color('--series-3', '#00a888'), points, minRadius: 3, maxRadius: 13 };
}

/** Circles sized by customers affected, at the centre of each county. */
export function outageOverlay(rows: OutageRow[]): Overlay {
  const largest = Math.max(1, ...rows.map((row) => row.customers));
  const points = rows
    .filter((row) => row.lat !== null && row.lon !== null)
    .map((row, index): MapPoint => ({
      id: `${row.utility}-${row.county}-${index}`,
      lon: row.lon as number,
      lat: row.lat as number,
      size: Math.sqrt(row.customers / largest),
      title: `${count(row.customers)} customers without power`,
      lines: [`${row.county}, ${row.state}`, row.utility, row.cause || 'Cause not given', row.started ? `Since ${utc(row.started)}` : ''].filter(Boolean),
    }));
  return { id: 'outages', kind: 'points', label: 'Largest power outages', color: color('--series-2', '#e76624'), points, minRadius: 3, maxRadius: 14 };
}

/** Counties filled by the most severe alert in force. */
export function alertOverlay(alerts: WeatherAlert[]): Overlay {
  const extreme = new Set<string>();
  const severe = new Set<string>();
  const details: Record<string, { title: string; lines: string[] }> = {};
  for (const alert of alerts) {
    for (const fips of alert.counties) {
      if (alert.severity === 'Extreme') extreme.add(fips);
      else severe.add(fips);
      const detail = (details[fips] ??= { title: alert.event, lines: [] });
      if (detail.lines.length < 3) detail.lines.push(`${alert.event}${alert.expires ? `, until ${utc(alert.expires)}` : ''}`);
    }
  }
  for (const fips of extreme) severe.delete(fips);
  return {
    id: 'alerts',
    kind: 'counties',
    label: 'Weather alerts',
    classes: [
      { label: 'Extreme weather alert', color: color('--critical', '#dc3c3d'), fips: [...extreme] },
      { label: 'Severe weather alert', color: color('--warning', '#fbb315'), fips: [...severe] },
    ],
    details,
  };
}

export function dsnOverlay(stations: DsnStation[]): Overlay {
  return {
    id: 'dsn',
    kind: 'markers',
    label: 'Deep Space Network complexes',
    shape: 'diamond',
    points: stations.map((station) => {
      const talking = new Set(station.dishes.flatMap((dish) => dish.links.filter((link) => link.up || link.down).map((link) => link.spacecraftName)));
      return { id: station.id, lon: station.lon, lat: station.lat, title: station.name, lines: talking.size > 0 ? [`In contact with ${[...talking].join(', ')}`] : ['No spacecraft in contact'] };
    }),
  };
}

export function stationOverlays(tracks: StationTrack[]): Overlay[] {
  const withPosition = tracks.filter((track) => track.position !== null);
  if (withPosition.length === 0) return [];
  return [
    { id: 'station-tracks', kind: 'track', label: 'Station ground path, 45 minutes each way', lines: withPosition.flatMap((track) => track.lines) },
    {
      id: 'stations',
      kind: 'markers',
      label: 'Crewed stations, position now',
      shape: 'ring',
      points: withPosition.map((track) => ({
        id: track.name,
        lon: track.position!.lon,
        lat: track.position!.lat,
        title: track.name.replace(/\s*\(.*\)/, ''),
        lines: [`${Math.round(track.position!.altitudeKm)} km up`],
      })),
    },
  ];
}

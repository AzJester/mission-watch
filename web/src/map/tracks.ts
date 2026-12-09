import { degreesLat, degreesLong, eciToGeodetic, gstime, json2satrec, propagate } from 'satellite.js';
import type { OrbitalObject } from '../../../shared/types';

export interface StationTrack {
  name: string;
  /** Where the station is over the ground right now. */
  position: { lon: number; lat: number; altitudeKm: number } | null;
  /** Its ground path from 45 minutes ago to 45 minutes ahead, split where it crosses the date line. */
  lines: [number, number][][];
}

const SPAN_MINUTES = 45;
const STEP_SECONDS = 30;

function groundPoint(satrec: ReturnType<typeof json2satrec>, time: Date): { lon: number; lat: number; altitudeKm: number } | null {
  const state = propagate(satrec, time);
  if (!state || !state.position) return null;
  const geodetic = eciToGeodetic(state.position, gstime(time));
  const lon = degreesLong(geodetic.longitude);
  const lat = degreesLat(geodetic.latitude);
  return Number.isFinite(lon) && Number.isFinite(lat) ? { lon, lat, altitudeKm: geodetic.height } : null;
}

/** Works out a station's ground path from its published orbital elements. */
export function stationTrack(station: OrbitalObject, nowMs: number): StationTrack {
  try {
    const satrec = json2satrec({ ...station.omm });
    const lines: [number, number][][] = [[]];
    for (let offset = -SPAN_MINUTES * 60; offset <= SPAN_MINUTES * 60; offset += STEP_SECONDS) {
      const point = groundPoint(satrec, new Date(nowMs + offset * 1000));
      if (!point) continue;
      const line = lines[lines.length - 1]!;
      const previous = line[line.length - 1];
      // A jump of more than half the globe means the path crossed the date line.
      if (previous && Math.abs(previous[0] - point.lon) > 180) lines.push([[point.lon, point.lat]]);
      else line.push([point.lon, point.lat]);
    }
    return { name: station.name, position: groundPoint(satrec, new Date(nowMs)), lines: lines.filter((line) => line.length > 1) };
  } catch {
    return { name: station.name, position: null, lines: [] };
  }
}

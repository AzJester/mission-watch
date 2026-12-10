import { type ExpressionSpecification, type GeoJSONSource, Map as MapLibreMap, type MapMouseEvent, Marker, NavigationControl, Popup, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import type { Feature, FeatureCollection, Geometry } from 'geojson';

setWorkerUrl(workerUrl);

export interface MapPoint {
  id: string;
  lon: number;
  lat: number;
  /** 0 to 1, scales the circle between its smallest and largest size. */
  size?: number;
  title: string;
  lines: string[];
}

export type Overlay =
  | { id: string; kind: 'points'; label: string; color: string; points: MapPoint[]; minRadius?: number; maxRadius?: number }
  | { id: string; kind: 'markers'; label: string; shape: 'diamond' | 'ring'; points: MapPoint[] }
  | { id: string; kind: 'track'; label: string; lines: [number, number][][] }
  | { id: string; kind: 'counties'; label: string; classes: { label: string; color: string; fips: string[] }[]; details: Record<string, { title: string; lines: string[] }> };

export interface MapViewProps {
  /** `globe` shows the whole Earth. `us` is a flat map of the United States with county outlines. */
  view: 'globe' | 'us';
  overlays: Overlay[];
  /** Where the globe faces when it opens. */
  center?: [number, number];
}

const COLORS = { sea: '#0d1a2b', land: '#1a2a40', coast: '#35507a', state: '#2c4263', county: '#1f3048', ring: '#0d1a2b', track: '#a6b4c6' };

function css(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function collection(features: Feature[]): FeatureCollection {
  return { type: 'FeatureCollection', features };
}

function pointFeatures(points: MapPoint[]): FeatureCollection {
  return collection(
    points.map((point) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
      properties: { id: point.id, size: point.size ?? 0.5, title: point.title, lines: JSON.stringify(point.lines) },
    })),
  );
}

function popupContent(title: string, lines: string[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'map-popup';
  const heading = document.createElement('strong');
  heading.textContent = title;
  box.append(heading);
  for (const line of lines) {
    const row = document.createElement('span');
    row.textContent = line;
    box.append(row);
  }
  return box;
}

async function loadLand(): Promise<FeatureCollection> {
  const [{ feature }, topology] = await Promise.all([import('topojson-client'), import('world-atlas/countries-50m.json')]);
  const world = topology.default as unknown as Parameters<typeof feature>[0];
  return feature(world, world.objects.countries!) as unknown as FeatureCollection;
}

async function loadUnitedStates(): Promise<{ counties: FeatureCollection; states: FeatureCollection }> {
  const [{ feature }, countyTopology, stateTopology] = await Promise.all([
    import('topojson-client'),
    import('us-atlas/counties-10m.json'),
    import('us-atlas/states-10m.json'),
  ]);
  const us = countyTopology.default as unknown as Parameters<typeof feature>[0];
  const counties = feature(us, us.objects.counties!) as unknown as FeatureCollection<Geometry, { name?: string; fips?: string }>;
  for (const county of counties.features) county.properties = { ...county.properties, fips: String(county.id) };
  const stateShapes = stateTopology.default as unknown as Parameters<typeof feature>[0];
  return { counties, states: feature(stateShapes, stateShapes.objects.states!) as unknown as FeatureCollection };
}

/** The zoom at which the whole globe fits the box with a margin, on a phone as on a desk. */
function globeZoom(box: HTMLElement, latitude: number): number {
  const side = Math.min(box.clientWidth, box.clientHeight) || 400;
  const zoom = Math.log2((0.9 * side * Math.PI * Math.cos((latitude * Math.PI) / 180)) / 512);
  return Math.min(2, Math.max(0.2, zoom));
}

export function MapView({ view, overlays, center }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const popup = useRef<Popup | null>(null);
  const current = useRef<Overlay[]>(overlays);
  const added = useRef(new Set<string>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  current.current = overlays;

  // Build the map once for each view.
  useEffect(() => {
    if (!container.current) return;
    let cancelled = false;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: container.current,
        style: {
          version: 8,
          projection: { type: view === 'globe' ? 'globe' : 'mercator' },
          sources: {},
          layers: [{ id: 'sea', type: 'background', paint: { 'background-color': COLORS.sea } }],
        },
        center: view === 'us' ? [-96.5, 38.5] : (center ?? [-60, 22]),
        zoom: view === 'us' ? (container.current.clientWidth < 480 ? 2.3 : 3.1) : globeZoom(container.current, (center ?? [-60, 22])[1]),
        minZoom: view === 'us' ? 1.8 : 0.2,
        maxZoom: 9,
        attributionControl: false,
        maplibreLogo: false,
        dragRotate: false,
        renderWorldCopies: view === 'us',
        cooperativeGestures: window.matchMedia('(pointer: coarse)').matches,
      });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : 'The map could not start');
      return;
    }
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.touchZoomRotate.disableRotation();

    map.on('load', () => {
      void (async () => {
        try {
          const land = await loadLand();
          if (cancelled) return;
          map.addSource('land', { type: 'geojson', data: land });
          map.addLayer({ id: 'land-fill', type: 'fill', source: 'land', paint: { 'fill-color': COLORS.land } });
          map.addLayer({ id: 'land-line', type: 'line', source: 'land', paint: { 'line-color': COLORS.coast, 'line-width': 0.6 } });
          if (view === 'us') {
            const { counties, states } = await loadUnitedStates();
            if (cancelled) return;
            map.addSource('counties', { type: 'geojson', data: counties });
            map.addSource('states', { type: 'geojson', data: states });
            map.addLayer({ id: 'county-fill', type: 'fill', source: 'counties', paint: { 'fill-color': 'rgba(0,0,0,0)', 'fill-opacity': 0.8 } });
            map.addLayer({ id: 'county-line', type: 'line', source: 'counties', minzoom: 4.5, paint: { 'line-color': COLORS.county, 'line-width': 0.4 } });
            map.addLayer({ id: 'state-line', type: 'line', source: 'states', paint: { 'line-color': COLORS.state, 'line-width': 0.8 } });
          }
          setReady(true);
        } catch (error) {
          if (!cancelled) setFailed(error instanceof Error ? error.message : 'The map outlines could not load');
        }
      })();
    });

    // The pointer only has to be near a mark, not dead on it.
    const pick = (event: MapMouseEvent) => {
      const layers = current.current.filter((overlay) => overlay.kind === 'points' && map.getLayer(`ov-${overlay.id}`)).map((overlay) => `ov-${overlay.id}`);
      const { x, y } = event.point;
      const hits = layers.length > 0 ? map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers }) : [];
      if (hits[0]) {
        const props = hits[0].properties as { title: string; lines: string };
        const geometry = hits[0].geometry as unknown as { coordinates: [number, number] };
        return { at: geometry.coordinates, title: props.title, lines: JSON.parse(props.lines) as string[] };
      }
      if (map.getLayer('county-fill')) {
        const county = map.queryRenderedFeatures(event.point, { layers: ['county-fill'] })[0];
        const fips = (county?.properties as { fips?: string } | undefined)?.fips;
        const overlay = current.current.find((entry) => entry.kind === 'counties');
        const detail = fips && overlay?.kind === 'counties' ? overlay.details[fips] : undefined;
        if (detail) return { at: [event.lngLat.lng, event.lngLat.lat] as [number, number], title: detail.title, lines: detail.lines };
      }
      return null;
    };
    const show = (event: MapMouseEvent) => {
      const hit = pick(event);
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
      if (!hit) {
        popup.current?.remove();
        popup.current = null;
        return;
      }
      popup.current ??= new Popup({ closeButton: false, closeOnClick: false, offset: 12, maxWidth: '280px' });
      popup.current.setLngLat(hit.at).setDOMContent(popupContent(hit.title, hit.lines)).addTo(map);
    };
    map.on('mousemove', show);
    map.on('click', show);

    return () => {
      cancelled = true;
      for (const marker of markers.current) marker.remove();
      markers.current = [];
      popup.current?.remove();
      popup.current = null;
      added.current.clear();
      mapRef.current = null;
      setReady(false);
      map.remove();
    };
    // The centre is only an opening position, so a change to it does not rebuild the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // Bring the drawn layers in line with the overlays asked for.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const wanted = new Set<string>();

    for (const overlay of overlays) {
      const id = `ov-${overlay.id}`;
      if (overlay.kind === 'points') {
        wanted.add(id);
        const data = pointFeatures(overlay.points);
        const source = map.getSource<GeoJSONSource>(id);
        if (source) source.setData(data);
        else {
          map.addSource(id, { type: 'geojson', data });
          map.addLayer({
            id,
            type: 'circle',
            source: id,
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['get', 'size'], 0, overlay.minRadius ?? 4, 1, overlay.maxRadius ?? 4],
              'circle-color': overlay.color,
              'circle-opacity': 0.9,
              // A ring in the map's own colour keeps overlapping marks apart.
              'circle-stroke-color': COLORS.ring,
              'circle-stroke-width': 2,
            },
          });
          added.current.add(id);
        }
      } else if (overlay.kind === 'track') {
        wanted.add(id);
        const data = collection(overlay.lines.map((line) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: {} })));
        const source = map.getSource<GeoJSONSource>(id);
        if (source) source.setData(data);
        else {
          map.addSource(id, { type: 'geojson', data });
          map.addLayer({ id, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLORS.track, 'line-width': 1.5, 'line-opacity': 0.8 } });
          added.current.add(id);
        }
      } else if (overlay.kind === 'counties' && map.getLayer('county-fill')) {
        const branches = overlay.classes.filter((entry) => entry.fips.length > 0);
        const match = ['match', ['get', 'fips'], ...branches.flatMap((entry) => [entry.fips, entry.color]), 'rgba(0,0,0,0)'] as unknown as ExpressionSpecification;
        map.setPaintProperty('county-fill', 'fill-color', branches.length > 0 ? match : 'rgba(0,0,0,0)');
      }
    }

    for (const id of [...added.current]) {
      if (wanted.has(id)) continue;
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      added.current.delete(id);
    }
    if (map.getLayer('county-fill') && !overlays.some((overlay) => overlay.kind === 'counties')) {
      map.setPaintProperty('county-fill', 'fill-color', 'rgba(0,0,0,0)');
    }

    // Labelled markers are plain page elements, so they can carry text without a font server.
    for (const marker of markers.current) marker.remove();
    markers.current = [];
    for (const overlay of overlays) {
      if (overlay.kind !== 'markers') continue;
      for (const point of overlay.points) {
        const element = document.createElement('div');
        element.className = `map-marker map-marker--${overlay.shape}`;
        const shape = document.createElement('i');
        const label = document.createElement('span');
        label.textContent = point.title;
        element.append(shape, label);
        element.title = [point.title, ...point.lines].join('\n');
        markers.current.push(new Marker({ element, anchor: 'left', offset: [-6, 0] }).setLngLat([point.lon, point.lat]).addTo(map));
      }
    }
  }, [overlays, ready]);

  const legend = overlays.filter((overlay) =>
    overlay.kind === 'counties' ? overlay.classes.some((entry) => entry.fips.length > 0) : overlay.kind === 'track' ? overlay.lines.length > 0 : overlay.points.length > 0,
  );

  return (
    <div className="map">
      <div ref={container} className="map__canvas" role="application" aria-label={view === 'us' ? 'Map of the United States' : 'Globe'} />
      {failed && (
        <p className="map__message">The map could not be drawn on this device ({failed}). The panels beside it carry the same information.</p>
      )}
      {!failed && !ready && <p className="map__message">Drawing the map.</p>}
      {legend.length > 0 && (
        <ul className="map__legend" aria-label="Map key">
          {legend.flatMap((overlay) =>
            overlay.kind === 'counties'
              ? overlay.classes
                  .filter((entry) => entry.fips.length > 0)
                  .map((entry) => (
                    <li key={`${overlay.id}-${entry.label}`}>
                      <i className="key key--fill" style={{ background: entry.color }} />
                      {entry.label}
                    </li>
                  ))
              : [
                  <li key={overlay.id}>
                    {overlay.kind === 'points' && <i className="key key--dot" style={{ background: overlay.color }} />}
                    {overlay.kind === 'track' && <i className="key key--line" style={{ background: css('--ink-2') || COLORS.track }} />}
                    {overlay.kind === 'markers' && <i className={`key key--${overlay.shape}`} />}
                    {overlay.label}
                  </li>,
                ],
          )}
        </ul>
      )}
    </div>
  );
}

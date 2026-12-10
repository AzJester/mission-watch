import { useMemo } from 'react';
import type {
  Bootstrap,
  DeclarationsData,
  DroughtData,
  DsnData,
  IcsAdvisoriesData,
  KevData,
  LaunchesData,
  OrbitalData,
  OutagesData,
  QuakesData,
  SectionInfo,
  SpaceEventsData,
  SpaceWeatherData,
  WaterData,
  WeatherAlertsData,
} from '../../../shared/types';
import { dataOf, type Feeds, useFeeds, useNow } from '../api';
import { BarList, DroughtChart, KpChart } from '../components/charts';
import { LaunchList, nextLaunch, RangeClock } from '../components/Launch';
import { Figure, Panel, PlainPanel } from '../components/Panel';
import { VideoPanel, type Webcast } from '../components/Video';
import { count, dataRate, distance, full, lightTime, until, utc, utcDay } from '../format';
import { MapView, type Overlay } from '../map/MapView';
import { alertOverlay, dsnOverlay, launchOverlay, outageOverlay, quakeOverlay, stationOverlays } from '../map/overlays';
import { stationTrack } from '../map/tracks';

interface ViewProps {
  boot: Bootstrap;
  section?: SectionInfo;
}

function streamsFor(boot: Bootstrap, where: string) {
  return boot.videos.filter((video) => video.sections.includes(where as never));
}

function Heading({ title, summary, phase }: { title: string; summary: string; phase?: 1 | 2 }) {
  return (
    <header className="view__head">
      <h1 className="narrow">{title}</h1>
      <p>
        {summary}
        {phase === 2 && <span className="tag tag--plain">Phase 2</span>}
      </p>
    </header>
  );
}

function Planned({ section }: { section: SectionInfo }) {
  if (section.planned.length === 0) return null;
  return (
    <PlainPanel title={section.phase === 2 ? 'Planned for this area' : 'Still to come'}>
      <ul className="bullets">
        {section.planned.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </PlainPanel>
  );
}

/** Webcasts the launch schedule and event list carry, soonest first. */
function webcastsFrom(feeds: Feeds, now: number): Webcast[] {
  const launches = dataOf<LaunchesData>(feeds.launches)?.launches ?? [];
  const events = dataOf<SpaceEventsData>(feeds['space-events'])?.events ?? [];
  const soon = now + 3 * 86_400_000;
  const fromLaunches = launches
    .filter((launch) => launch.videoUrls.length > 0 && new Date(launch.net).getTime() < soon)
    .map((launch): Webcast => ({ id: launch.id, title: launch.mission, owner: launch.provider, url: launch.videoUrls[0]!, live: launch.webcastLive }));
  const fromEvents = events
    .filter((event) => event.videoUrls.length > 0 && new Date(event.date).getTime() < soon)
    .map((event): Webcast => ({ id: `event-${event.id}`, title: event.name, owner: event.type, url: event.videoUrls[0]!, live: event.webcastLive }));
  return [...fromLaunches, ...fromEvents].sort((a, b) => Number(b.live) - Number(a.live)).slice(0, 4);
}

function useStationOverlays(feeds: Feeds): Overlay[] {
  const tick = useNow(15_000);
  const stations = dataOf<OrbitalData>(feeds.orbital)?.stations;
  return useMemo(() => (stations ? stationOverlays(stations.map((station) => stationTrack(station, tick))) : []), [stations, tick]);
}

// ---- Panels shared between views --------------------------------------------

function SpaceWeatherPanel({ feeds, now, compact }: { feeds: Feeds; now: number; compact?: boolean }) {
  const scaleTone = (scale: number) => (scale >= 4 ? 'critical' : scale >= 3 ? 'serious' : scale >= 1 ? 'warning' : 'good');
  return (
    <Panel<SpaceWeatherData> title="Space weather" feed={feeds['space-weather']} now={now}>
      {(data) => (
        <>
          <dl className="figures">
            <Figure label="Radio blackouts" value={`R${data.now.r.scale}`} tone={scaleTone(data.now.r.scale)} note={data.now.r.text} />
            <Figure label="Radiation storms" value={`S${data.now.s.scale}`} tone={scaleTone(data.now.s.scale)} note={data.now.s.text} />
            <Figure label="Geomagnetic storms" value={`G${data.now.g.scale}`} tone={scaleTone(data.now.g.scale)} note={data.now.g.text} />
          </dl>
          {data.outlook[0] && (
            <p className="small">
              NOAA's outlook for {utcDay(data.outlook[0].date)}: {data.outlook[0].radioMinorPct ?? 0}% chance of a minor radio blackout, {data.outlook[0].radioMajorPct ?? 0}% of a
              strong one, {data.outlook[0].radiationPct ?? 0}% of a radiation storm.
            </p>
          )}
          {!compact && data.kp.length > 0 && <KpChart series={data.kp} />}
          {!compact && data.alerts.length > 0 && (
            <ul className="rows rows--tight">
              {data.alerts.slice(0, 5).map((alert) => (
                <li key={`${alert.productId}-${alert.issued}`}>
                  <div className="rows__main">
                    <span>{alert.headline}</span>
                  </div>
                  <div className="rows__side">
                    <span className="rows__sub">{utc(alert.issued)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}

function AdvisoriesPanel({ feeds, now, limit }: { feeds: Feeds; now: number; limit: number }) {
  return (
    <Panel<IcsAdvisoriesData> title="Industrial control system advisories" feed={feeds['ics-advisories']} now={now}>
      {(data) => (
        <ul className="rows">
          {data.advisories.slice(0, limit).map((advisory) => (
            <li key={advisory.id}>
              <div className="rows__main">
                <strong>
                  <a href={advisory.url} target="_blank" rel="noreferrer">
                    {advisory.title}
                  </a>
                </strong>
                <span className="rows__sub">
                  {advisory.id}
                  {advisory.sectors.length > 0 ? `, ${advisory.sectors.join(', ')}` : ''}
                </span>
              </div>
              <div className="rows__side">
                {advisory.maxCvss !== null && (
                  <span className={`tag${advisory.maxCvss >= 9 ? ' tag--critical' : advisory.maxCvss >= 7 ? ' tag--serious' : ''}`}>Severity {advisory.maxCvss.toFixed(1)} of 10</span>
                )}
                <span className="rows__sub">{utcDay(advisory.updated)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function KevPanel({ feeds, now, limit }: { feeds: Feeds; now: number; limit: number }) {
  return (
    <Panel<KevData> title="Vulnerabilities being exploited" feed={feeds.kev} now={now}>
      {(data) => (
        <>
          <dl className="figures">
            <Figure label="Added in the past 30 days" value={full(data.addedLast30Days)} />
            <Figure label="In the catalog" value={full(data.total)} />
          </dl>
          <ul className="rows">
            {data.recent.slice(0, limit).map((entry) => (
              <li key={entry.cve}>
                <div className="rows__main">
                  <strong>
                    {entry.vendor} {entry.product}
                  </strong>
                  <span>{entry.name}</span>
                  <span className="rows__sub">{entry.cve}</span>
                </div>
                <div className="rows__side">
                  {entry.ransomware && <span className="tag tag--critical">Used in ransomware</span>}
                  <span className="rows__sub">Added {utcDay(entry.dateAdded)}</span>
                  <span className="rows__sub">Federal fix due {utcDay(entry.dueDate)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

// ---- Overview ---------------------------------------------------------------

const OVERVIEW_FEEDS = ['launches', 'space-events', 'space-weather', 'dsn', 'weather-alerts', 'outages', 'water', 'earthquakes', 'kev', 'ics-advisories', 'orbital'];

function WatchRow({ href, area, lines, planned }: { href: string; area: string; lines: string[]; planned?: boolean }) {
  return (
    <li>
      <a href={href} className="watch">
        <strong className="narrow">{area}</strong>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
        {planned && <span className="rows__sub">Nothing is collected for this area yet.</span>}
      </a>
    </li>
  );
}

export function Overview({ boot }: ViewProps) {
  const { feeds } = useFeeds(OVERVIEW_FEEDS);
  const now = useNow(30_000);
  const launches = dataOf<LaunchesData>(feeds.launches)?.launches;
  const weather = dataOf<SpaceWeatherData>(feeds['space-weather']);
  const dsn = dataOf<DsnData>(feeds.dsn);
  const alerts = dataOf<WeatherAlertsData>(feeds['weather-alerts']);
  const outages = dataOf<OutagesData>(feeds.outages);
  const water = dataOf<WaterData>(feeds.water);
  const quakes = dataOf<QuakesData>(feeds.earthquakes)?.quakes;
  const kev = dataOf<KevData>(feeds.kev);
  const advisories = dataOf<IcsAdvisoriesData>(feeds['ics-advisories']);
  const stations = useStationOverlays(feeds);
  const next = launches ? nextLaunch(launches, now) : null;
  const week = launches?.filter((launch) => new Date(launch.net).getTime() < now + 7 * 86_400_000 && new Date(launch.net).getTime() > now).length;

  const overlays = useMemo<Overlay[]>(() => {
    const list: Overlay[] = [...stations];
    if (quakes) list.push(quakeOverlay(quakes, 4.5));
    if (launches) list.push(launchOverlay(launches, now));
    if (dsn) list.push(dsnOverlay(dsn.stations));
    return list;
  }, [launches, quakes, dsn, stations, now]);

  const recentAdvisories = advisories?.advisories.filter((advisory) => new Date(advisory.updated).getTime() > now - 7 * 86_400_000).length;
  const flooding = water ? water.observed.major + water.observed.moderate + water.observed.minor : null;
  const byId = (id: string) => boot.sections.find((section) => section.id === id);

  return (
    <div className="view">
      <Heading title="Overview" summary="What is happening now across the six mission areas, from public sources." />
      <div className="view__grid">
        <div className="view__stage">
          <MapView view="globe" overlays={overlays} center={[-95, 28]} />
          <PlainPanel title="Live video">
            <VideoPanel streams={streamsFor(boot, 'overview')} webcasts={webcastsFrom(feeds, now)} />
          </PlainPanel>
        </div>
        <div className="view__panels">
          {next && (
            <section className="panel panel--clock">
              <RangeClock launch={next} />
            </section>
          )}
          <PlainPanel title="Watch list">
            <ul className="watchlist">
              <WatchRow
                href="#/space-warfighting"
                area={byId('space-warfighting')?.short ?? 'Space'}
                lines={[
                  weather ? `Space weather at R${weather.now.r.scale}, S${weather.now.s.scale}, G${weather.now.g.scale}. Latest K index ${weather.kp.at(-1)?.kp.toFixed(1) ?? 'unknown'}.` : 'Space weather is loading.',
                  week !== undefined ? `${week} ${week === 1 ? 'launch' : 'launches'} scheduled in the next seven days.` : 'The launch schedule is loading.',
                ]}
              />
              <WatchRow
                href="#/exploration-lunar"
                area={byId('exploration-lunar')?.short ?? 'Exploration'}
                lines={[dsn ? `The Deep Space Network is in contact with ${dsn.spacecraftInContact} spacecraft.` : 'Deep Space Network status is loading.']}
              />
              <WatchRow
                href="#/critical-infrastructure"
                area={byId('critical-infrastructure')?.short ?? 'Critical Infrastructure'}
                lines={[
                  alerts ? `${alerts.counts.extreme} extreme and ${alerts.counts.severe} severe weather alerts in force.` : 'Weather alerts are loading.',
                  outages ? `${count(outages.customersOut)} customers without power at utilities that report.` : 'Power outages are loading.',
                  flooding !== null ? `${flooding} river ${flooding === 1 ? 'gauge' : 'gauges'} in flood.` : 'River gauges are loading.',
                ]}
              />
              <WatchRow
                href="#/lifecycle-cyber"
                area={byId('lifecycle-cyber')?.short ?? 'Cyber'}
                lines={[
                  kev ? `${kev.addedLast30Days} exploited vulnerabilities added to the federal catalog in 30 days.` : 'The vulnerability catalog is loading.',
                  recentAdvisories !== undefined ? `${recentAdvisories} control system advisories changed this week.` : 'Advisories are loading.',
                ]}
              />
              <WatchRow href="#/layered-defense" area={byId('layered-defense')?.short ?? 'Layered Defense'} lines={[]} planned />
              <WatchRow href="#/air-missile-defense" area={byId('air-missile-defense')?.short ?? 'Air + Missile Defense'} lines={[]} planned />
            </ul>
          </PlainPanel>
          <SpaceWeatherPanel feeds={feeds} now={now} compact />
        </div>
      </div>
    </div>
  );
}

// ---- Space ------------------------------------------------------------------

export function SpaceView({ boot, section }: ViewProps) {
  const { feeds } = useFeeds(['launches', 'space-events', 'space-weather', 'orbital']);
  const now = useNow(30_000);
  const launches = dataOf<LaunchesData>(feeds.launches)?.launches;
  const stations = useStationOverlays(feeds);
  const next = launches ? nextLaunch(launches, now) : null;
  const overlays = useMemo<Overlay[]>(() => [...stations, ...(launches ? [launchOverlay(launches, now)] : [])], [launches, stations, now]);

  return (
    <div className="view">
      <Heading title={section!.name} summary={section!.summary} />
      <div className="view__grid">
        <div className="view__stage">
          <MapView view="globe" overlays={overlays} center={[-80, 28]} />
          <div className="view__panels">
            <PlainPanel title="Live video">
              <VideoPanel streams={streamsFor(boot, section!.id)} webcasts={webcastsFrom(feeds, now)} />
            </PlainPanel>
            <SpaceWeatherPanel feeds={feeds} now={now} />
          </div>
        </div>
        <div className="view__panels">
          {next && (
            <section className="panel panel--clock">
              <RangeClock launch={next} />
            </section>
          )}
          <Panel<LaunchesData> title="Launch schedule" feed={feeds.launches} now={now}>
            {(data) => <LaunchList launches={data.launches} now={now} limit={12} />}
          </Panel>
          <Panel<OrbitalData> title="Orbital catalog" feed={feeds.orbital} now={now}>
            {(data) => (
              <>
                <dl className="figures">
                  <Figure label="Objects catalogued in the past 30 days" value={data.unavailable.includes('newObjects') ? 'Not loaded' : full(data.newObjectCount)} />
                  <Figure label="Stations tracked on the map" value={data.unavailable.includes('stations') ? 'Not loaded' : String(data.stations.length)} />
                </dl>
                {data.unavailable.length > 0 && <p className="small">CelesTrak did not answer for every file this time. The missing parts fill in at the next check.</p>}
                {data.unavailable.includes('closeApproaches') ? null : data.closeApproaches.length > 0 ? (
                  <div className="table-scroll">
                    <table>
                      <caption>Closest predicted approaches between catalogued objects in the next week</caption>
                      <thead>
                        <tr>
                          <th scope="col">Objects</th>
                          <th scope="col">Closest</th>
                          <th scope="col">When</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.closeApproaches.slice(0, 8).map((row) => (
                          <tr key={`${row.object1}-${row.object2}-${row.time}`}>
                            <th scope="row">
                              {row.object1}
                              <br />
                              {row.object2}
                            </th>
                            <td>{row.minRangeKm < 1 ? `${Math.round(row.minRangeKm * 1000)} m` : `${row.minRangeKm.toFixed(2)} km`}</td>
                            <td>{utc(row.time)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="empty">No close approach is listed for the coming week.</p>
                )}
              </>
            )}
          </Panel>
          <Planned section={section!} />
        </div>
      </div>
    </div>
  );
}

// ---- Exploration and the Moon -----------------------------------------------

export function ExplorationView({ boot, section }: ViewProps) {
  const { feeds } = useFeeds(['dsn', 'space-events', 'launches']);
  const now = useNow(30_000);
  const dsn = dataOf<DsnData>(feeds.dsn);
  const launches = dataOf<LaunchesData>(feeds.launches)?.launches;
  const beyond = useMemo(() => launches?.filter((launch) => launch.destination === 'lunar' || launch.destination === 'deep-space') ?? [], [launches]);
  const overlays = useMemo<Overlay[]>(
    () => [...(beyond.length > 0 ? [launchOverlay(beyond, now, 'Pads with a Moon or deep space launch')] : []), ...(dsn ? [dsnOverlay(dsn.stations)] : [])],
    [beyond, dsn, now],
  );
  const lunar = dsn ? [...new Set(dsn.stations.flatMap((station) => station.dishes.flatMap((dish) => dish.links.filter((link) => link.region === 'lunar' && (link.up || link.down)).map((link) => link.spacecraftName))))] : [];

  return (
    <div className="view">
      <Heading title={section!.name} summary={section!.summary} />
      <div className="view__grid">
        <div className="view__stage">
          <MapView view="globe" overlays={overlays} center={[-40, 20]} />
          <div className="view__panels">
            <PlainPanel title="Live video">
              <VideoPanel streams={streamsFor(boot, section!.id)} webcasts={webcastsFrom(feeds, now)} />
            </PlainPanel>
            <Panel<LaunchesData> title="Moon and deep space launches" feed={feeds.launches} now={now}>
              {() => (beyond.length > 0 ? <LaunchList launches={beyond} now={now} limit={8} /> : <p className="empty">None of the next 40 scheduled launches is bound for the Moon or beyond.</p>)}
            </Panel>
            <Planned section={section!} />
          </div>
        </div>
        <div className="view__panels">
          <Panel<DsnData> title="Deep Space Network" feed={feeds.dsn} now={now}>
            {(data) => (
              <>
                <dl className="figures">
                  <Figure label="Spacecraft in contact now" value={String(data.spacecraftInContact)} />
                  <Figure label="At lunar distance" value={String(lunar.length)} note={lunar.length > 0 ? lunar.join(', ') : 'None in contact right now'} />
                </dl>
                {data.stations.map((station) => {
                  const busy = station.dishes.filter((dish) => dish.links.length > 0);
                  return (
                    <div key={station.id} className="group">
                      <h3 className="narrow">{station.name}</h3>
                      {busy.length === 0 ? (
                        <p className="empty">No dish is tracking a spacecraft.</p>
                      ) : (
                        <ul className="rows rows--tight">
                          {busy.flatMap((dish) =>
                            dish.links.map((link) => (
                              <li key={`${dish.name}-${link.spacecraft}`}>
                                <div className="rows__main">
                                  <strong>{link.spacecraftName}</strong>
                                  <span className="rows__sub">
                                    {dish.name}
                                    {link.up && link.down ? ', sending and receiving' : link.down ? ', receiving' : link.up ? ', sending' : ', pointed, no signal'}
                                    {link.downRateBps ? ` at ${dataRate(link.downRateBps)}` : ''}
                                  </span>
                                </div>
                                <div className="rows__side">
                                  <span>{distance(link.rangeKm)}</span>
                                  {link.lightTimeSec !== null && <span className="rows__sub">{lightTime(link.lightTimeSec)} there and back at light speed</span>}
                                </div>
                              </li>
                            )),
                          )}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </Panel>
          <Panel<SpaceEventsData> title="Mission events" feed={feeds['space-events']} now={now}>
            {(data) => (
              <ol className="rows">
                {data.events.slice(0, 10).map((event) => (
                  <li key={event.id}>
                    <div className="rows__main">
                      <strong>{event.name}</strong>
                      <span className="rows__sub">
                        {event.type}
                        {event.location ? `, ${event.location}` : ''}
                      </span>
                    </div>
                    <div className="rows__side">
                      <span className="rows__when">{until(event.date, now)}</span>
                      <span className="rows__sub">{utc(event.date)}</span>
                      {event.webcastLive && <span className="tag tag--good">Webcast live</span>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

// ---- Critical infrastructure ------------------------------------------------

export function InfrastructureView({ boot, section }: ViewProps) {
  const { feeds } = useFeeds(section!.feeds);
  const now = useNow(30_000);
  const alerts = dataOf<WeatherAlertsData>(feeds['weather-alerts']);
  const outages = dataOf<OutagesData>(feeds.outages);
  const quakes = dataOf<QuakesData>(feeds.earthquakes)?.quakes;
  const overlays = useMemo<Overlay[]>(() => {
    const list: Overlay[] = [];
    if (alerts) list.push(alertOverlay(alerts.alerts));
    if (quakes) list.push(quakeOverlay(quakes, 2.5));
    if (outages) list.push(outageOverlay(outages.top));
    return list;
  }, [alerts, outages, quakes]);

  return (
    <div className="view">
      <Heading title={section!.name} summary={section!.summary} />
      <div className="view__grid">
        <div className="view__stage">
          <MapView view="us" overlays={overlays} />
          <div className="view__panels">
            <Panel<OutagesData>
              title="Power outages"
              feed={feeds.outages}
              now={now}
              caveat="Only utilities that report to the national laboratory voluntarily are counted, so these totals are lower than the true national figure."
            >
              {(data) => (
                <>
                  <dl className="figures">
                    <Figure label="Customers without power" value={count(data.customersOut)} />
                    <Figure label="Outages" value={full(data.incidents)} />
                    <Figure label="States with reports" value={String(data.byState.length)} />
                  </dl>
                  <BarList
                    caption="Customers without power, by state"
                    unit="customers"
                    rows={data.byState.slice(0, 8).map((row) => ({ label: row.state, value: row.customers, detail: `${full(row.incidents)} outages` }))}
                  />
                </>
              )}
            </Panel>
            <Panel<WaterData> title="River flooding" feed={feeds.water} now={now}>
              {(data) => (
                <>
                  <dl className="figures">
                    <Figure label="Major flooding" value={String(data.observed.major)} tone="critical" />
                    <Figure label="Moderate" value={String(data.observed.moderate)} tone="serious" />
                    <Figure label="Minor" value={String(data.observed.minor)} tone="warning" />
                    <Figure label="Near flood stage" value={String(data.observed.action)} />
                  </dl>
                  <p className="small">
                    River gauges nationwide, by what they read now. {full(data.observed.normal)} read normal. Forecasts put {data.forecast.major} at major, {data.forecast.moderate} at
                    moderate and {data.forecast.minor} at minor flooding.
                  </p>
                </>
              )}
            </Panel>
            <Panel<DroughtData> title="Drought" feed={feeds.drought} now={now}>
              {(data) => <DroughtChart weeks={data.weeks} area={data.area} />}
            </Panel>
            <PlainPanel title="Live video">
              <VideoPanel streams={streamsFor(boot, section!.id)} />
            </PlainPanel>
          </div>
        </div>
        <div className="view__panels">
          <Panel<WeatherAlertsData> title="Severe weather alerts" feed={feeds['weather-alerts']} now={now}>
            {(data) => (
              <>
                <dl className="figures">
                  <Figure label="Extreme" value={String(data.counts.extreme)} tone="critical" />
                  <Figure label="Severe" value={String(data.counts.severe)} tone="warning" />
                </dl>
                {data.byEvent.length > 0 ? (
                  <BarList caption="Alerts in force, by type" unit="alerts" rows={data.byEvent.slice(0, 7).map((row) => ({ label: row.event, value: row.count }))} />
                ) : (
                  <p className="empty">No extreme or severe alert is in force.</p>
                )}
                <ul className="rows rows--tight">
                  {data.alerts.slice(0, 6).map((alert) => (
                    <li key={alert.id}>
                      <div className="rows__main">
                        <strong>{alert.event}</strong>
                        <span className="rows__sub">{alert.area.length > 110 ? `${alert.area.slice(0, 107)}...` : alert.area}</span>
                      </div>
                      <div className="rows__side">
                        <span className={`tag ${alert.severity === 'Extreme' ? 'tag--critical' : 'tag--warning'}`}>{alert.severity}</span>
                        {alert.expires && <span className="rows__sub">Until {utc(alert.expires)}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>
          <Panel<QuakesData> title="Earthquakes, past day" feed={feeds.earthquakes} now={now}>
            {(data) => (
              <ul className="rows rows--tight">
                {[...data.quakes]
                  .sort((a, b) => b.mag - a.mag)
                  .slice(0, 6)
                  .map((quake) => (
                    <li key={quake.id}>
                      <div className="rows__main">
                        <strong>
                          <a href={quake.url} target="_blank" rel="noreferrer">
                            Magnitude {quake.mag.toFixed(1)}
                          </a>
                        </strong>
                        <span className="rows__sub">{quake.place}</span>
                      </div>
                      <div className="rows__side">
                        {quake.tsunami && <span className="tag tag--serious">Tsunami message issued</span>}
                        <span className="rows__sub">{utc(quake.time)}</span>
                      </div>
                    </li>
                  ))}
              </ul>
            )}
          </Panel>
          <Panel<DeclarationsData> title="Federal disaster declarations" feed={feeds.declarations} now={now}>
            {(data) =>
              data.declarations.length === 0 ? (
                <p className="empty">No declaration in the past {data.sinceDays} days.</p>
              ) : (
                <ul className="rows rows--tight">
                  {data.declarations.slice(0, 8).map((declaration) => (
                    <li key={declaration.id}>
                      <div className="rows__main">
                        <strong>
                          {declaration.state}: {declaration.title.charAt(0) + declaration.title.slice(1).toLowerCase()}
                        </strong>
                        <span className="rows__sub">
                          {declaration.type}, {declaration.incidentType.toLowerCase()}, {declaration.areas} {declaration.areas === 1 ? 'area' : 'areas'}
                        </span>
                      </div>
                      <div className="rows__side">
                        <span className="rows__sub">{utcDay(declaration.date)}</span>
                        <span className="rows__sub">{declaration.id}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </Panel>
          <AdvisoriesPanel feeds={feeds} now={now} limit={8} />
          <Panel<never> title="Grid demand and generation" feed={feeds.grid} now={now}>
            {() => null}
          </Panel>
          <Planned section={section!} />
        </div>
      </div>
    </div>
  );
}

// ---- Views without a map ----------------------------------------------------

export function CyberView({ boot, section }: ViewProps) {
  const { feeds } = useFeeds(['kev', 'ics-advisories']);
  const now = useNow(30_000);
  return (
    <div className="view">
      <Heading title={section!.name} summary={section!.summary} phase={section!.phase} />
      <div className="view__grid view__grid--even">
        <div className="view__panels">
          <KevPanel feeds={feeds} now={now} limit={12} />
        </div>
        <div className="view__panels">
          <AdvisoriesPanel feeds={feeds} now={now} limit={10} />
          <Planned section={section!} />
          <PlainPanel title="Live video">
            <VideoPanel streams={streamsFor(boot, section!.id)} />
          </PlainPanel>
        </div>
      </div>
    </div>
  );
}

export function PlannedView({ boot, section }: ViewProps) {
  return (
    <div className="view">
      <Heading title={section!.name} summary={section!.summary} phase={section!.phase} />
      <div className="view__grid view__grid--even">
        <div className="view__panels">
          <PlainPanel title="Nothing is collected for this area yet">
            <p className="prose">
              This area opens in phase 2. Its sources are open reporting and public datasets, which need more care than the government feeds behind the other areas: each one has to be
              checked for what it really records before it goes on screen.
            </p>
          </PlainPanel>
          <Planned section={section!} />
        </div>
        <div className="view__panels">
          <PlainPanel title="Live video">
            <VideoPanel streams={streamsFor(boot, section!.id)} />
          </PlainPanel>
        </div>
      </div>
    </div>
  );
}

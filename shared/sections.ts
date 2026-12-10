import type { SectionInfo } from './types';

/** The six mission areas, in display order. */
export const SECTIONS: SectionInfo[] = [
  {
    id: 'layered-defense',
    name: 'Layered Defense, Autonomous Warfare + Integrated Fires',
    short: 'Layered Defense',
    phase: 2,
    summary: 'Conflict activity, force posture and uncrewed-system incidents drawn from open reporting.',
    feeds: [],
    planned: [
      'Conflict events from open datasets',
      'Theater posture and escalation scoring',
      'Military air activity from public aircraft tracking',
      'Drone and counter-drone incidents, classified from news',
    ],
  },
  {
    id: 'air-missile-defense',
    name: 'Integrated Air + Missile Defense',
    short: 'Air + Missile Defense',
    phase: 2,
    summary: 'Launch and test indicators, airspace closures and theater posture from public sources.',
    feeds: [],
    planned: [
      'Navigation warnings that announce hazard areas before tests',
      'Airspace closures and restrictions',
      'Missile launch and test reporting, classified from news',
      'Seismic monitoring near known test sites',
    ],
  },
  {
    id: 'lifecycle-cyber',
    name: 'Lifecycle Management + Cyber Warfare',
    short: 'Lifecycle + Cyber',
    phase: 2,
    summary: 'Exploited vulnerabilities now. Supplier screening and vendor risk come next.',
    feeds: ['kev'],
    planned: [
      'Supplier screening against federal export-control and restricted-entity lists',
      'Vendor risk from federal awards, exclusions and filings',
      'Threat-group and vulnerability spikes in open reporting',
      'Parts obsolescence (needs a paid data source or your own parts lists)',
    ],
  },
  {
    id: 'critical-infrastructure',
    name: 'Critical Infrastructure Resilience',
    short: 'Critical Infrastructure',
    phase: 1,
    summary: 'US power, water, weather, hazards and industrial control advisories.',
    feeds: ['weather-alerts', 'outages', 'declarations', 'earthquakes', 'water', 'drought', 'ics-advisories', 'grid'],
    planned: ['Pipeline and port disruption', 'Communications and internet outages'],
  },
  {
    id: 'space-warfighting',
    name: 'Space Warfighting',
    short: 'Space',
    phase: 1,
    summary: 'Launch activity, the orbital catalog and space weather.',
    feeds: ['launches', 'space-weather', 'orbital'],
    planned: ['Counterspace reporting, classified from news and annual public assessments'],
  },
  {
    id: 'exploration-lunar',
    name: 'Exploration + Lunar Presence',
    short: 'Exploration + Lunar',
    phase: 1,
    summary: 'Deep space communications, crewed and lunar missions, and the exploration manifest.',
    feeds: ['dsn', 'space-events', 'launches'],
    planned: ['Positions of spacecraft in lunar orbit', 'Lunar surface mission status'],
  },
];

export const SECTION_IDS = SECTIONS.map((section) => section.id);

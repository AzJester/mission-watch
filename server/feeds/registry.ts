import type { FeedDefinition } from './core';
import { kevFeed } from './cyber';
import { dsnFeed } from './exploration';
import {
  declarationsFeed,
  droughtFeed,
  earthquakesFeed,
  gridFeed,
  icsAdvisoriesFeed,
  outagesFeed,
  waterFeed,
  weatherAlertsFeed,
} from './infrastructure';
import { launchesFeed, orbitalFeed, spaceEventsFeed, spaceWeatherFeed } from './space';

/** Every feed this instance collects. Sections name them by id. */
export const FEEDS: FeedDefinition[] = [
  spaceWeatherFeed,
  dsnFeed,
  weatherAlertsFeed,
  earthquakesFeed,
  outagesFeed,
  launchesFeed,
  spaceEventsFeed,
  waterFeed,
  declarationsFeed,
  kevFeed,
  icsAdvisoriesFeed,
  droughtFeed,
  orbitalFeed,
  gridFeed,
] as FeedDefinition[];

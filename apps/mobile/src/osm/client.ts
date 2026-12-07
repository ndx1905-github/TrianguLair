/**
 * The app's single OSM client (shared HTTP layer: rate limits, coalescing,
 * cache). In fixture mode its fetch serves the osm package's fixtures.
 */
import { Platform } from 'react-native';
import { buildUserAgent, createOsmClient, type OsmClient } from '@triangulair/osm';

import { APP_CONTACT_URL, APP_VERSION, OSM_FIXTURES } from '../config';
import { setNetworkSigns } from './errors';
import { recordingFetch } from './netLog';
import { createFixtureFetch } from './fixtureFetch';
import { withZoneFixtures } from './zoneFixtureFetch';

let client: OsmClient | null = null;

/**
 * Fixture mode on the web, for the end-to-end tests of slow or failing services: with
 * `triangulair:e2e.osmLive` = 1 in localStorage the OSM requests go to the network (where the
 * tests answer them), not to the fixtures.
 */
function liveInFixtureMode(): boolean {
  try {
    return Platform.OS === 'web' && globalThis.localStorage?.getItem('triangulair:e2e.osmLive') === '1';
  } catch {
    return false;
  }
}

export function osmClient(): OsmClient {
  if (client) return client;
  // Outside fixture mode Metro replaces ./fixtures by an empty module (metro.config.js).
  const fixtures = OSM_FIXTURES && !liveInFixtureMode() ? (require('./fixtures') as typeof import('./fixtures')) : null;
  const fetchImpl = fixtures
    ? withZoneFixtures(fixtures.loadZoneFixtures(), createFixtureFetch(fixtures.loadFixtures()))
    : undefined;
  // Counted per server during a bulk search, for the technical log (netLog.ts).
  const inner = fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  client = createOsmClient({
    userAgent: buildUserAgent({ name: 'TrianguLair', version: APP_VERSION, contact: APP_CONTACT_URL }),
    platform: Platform.OS === 'web' ? 'web' : 'native',
    timeoutMs: 12_000,
    fetch: recordingFetch(inner),
  });
  const http = client.http;
  setNetworkSigns({ lastAnswerAt: () => http.lastAnswerAt });
  return client;
}

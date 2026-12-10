import type { KevData, KevEntry } from '../../shared/types';
import { type FeedDefinition, str } from './core';

type Json = Record<string, unknown>;

export function parseKev(raw: unknown, now: Date): KevData {
  const catalog = (raw ?? {}) as Json;
  const rows = Array.isArray(catalog.vulnerabilities) ? (catalog.vulnerabilities as Json[]) : [];
  if (rows.length === 0) throw new Error('The catalog was empty');
  const entries: KevEntry[] = rows
    .filter((row) => typeof row.cveID === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str(row.dateAdded)))
    .map((row) => ({
      cve: str(row.cveID),
      vendor: str(row.vendorProject),
      product: str(row.product),
      name: str(row.vulnerabilityName),
      dateAdded: str(row.dateAdded),
      dueDate: str(row.dueDate),
      ransomware: str(row.knownRansomwareCampaignUse).toLowerCase() === 'known',
    }));
  entries.sort((a, b) => b.dateAdded.localeCompare(a.dateAdded) || b.cve.localeCompare(a.cve));
  const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  return {
    catalogVersion: str(catalog.catalogVersion),
    total: entries.length,
    addedLast30Days: entries.filter((entry) => entry.dateAdded >= cutoff).length,
    recent: entries.slice(0, 25),
  };
}

export const kevFeed: FeedDefinition<KevData> = {
  id: 'kev',
  title: 'Known exploited vulnerabilities',
  refreshSeconds: 60 * 60,
  source: {
    name: 'CISA Known Exploited Vulnerabilities catalog',
    url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
    terms: 'Creative Commons CC0 1.0, free to use in any legal manner. No CISA endorsement is implied.',
  },
  async load(context) {
    return parseKev(
      await context.json('https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json', { timeoutMs: 45_000 }),
      context.now(),
    );
  },
};

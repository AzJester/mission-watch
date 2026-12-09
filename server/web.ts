import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

interface ManifestEntry {
  file: string;
  css?: string[];
  assets?: string[];
  imports?: string[];
}

export interface WebFiles {
  /** A built page by name, or null when the page has not been built. */
  page(name: 'index.html' | 'signin.html'): string | null;
  /** A built file by URL path, or null. */
  read(urlPath: string): { body: Buffer; type: string; immutable: boolean } | null;
  /** True for files the sign-in page needs, which anyone may fetch. */
  isPublic(urlPath: string): boolean;
}

/**
 * Serves the built page from disk. The build manifest says which files the
 * sign-in page loads; only those are public. Everything else needs a session.
 */
export function loadWebFiles(webDir: string): WebFiles {
  const root = resolve(webDir);
  const publicPaths = new Set<string>(['/favicon.svg']);
  const manifestPath = join(root, '.vite', 'manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, ManifestEntry>;
    const seen = new Set<string>();
    const visit = (key: string) => {
      const entry = manifest[key];
      if (!entry || seen.has(key)) return;
      seen.add(key);
      for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) publicPaths.add(`/${file}`);
      for (const next of entry.imports ?? []) visit(next);
    };
    visit('signin.html');
  }

  const cache = new Map<string, { body: Buffer; type: string; immutable: boolean } | null>();

  function read(urlPath: string) {
    const cached = cache.get(urlPath);
    if (cached !== undefined) return cached;
    // The path is decoded and normalised, then checked to still sit inside the build folder.
    let decoded: string;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return null;
    }
    const full = resolve(join(root, normalize(decoded)));
    let found: { body: Buffer; type: string; immutable: boolean } | null = null;
    if ((full === root || full.startsWith(root + sep)) && !decoded.includes('\0') && !decoded.startsWith('/.vite')) {
      try {
        if (statSync(full).isFile()) {
          found = {
            body: readFileSync(full),
            type: TYPES[extname(full).toLowerCase()] ?? 'application/octet-stream',
            immutable: decoded.startsWith('/assets/'),
          };
        }
      } catch {
        found = null;
      }
    }
    if (cache.size < 500) cache.set(urlPath, found);
    return found;
  }

  return {
    page(name) {
      const file = read(`/${name}`);
      return file ? file.body.toString('utf8') : null;
    },
    read,
    // The typeface is open-licensed and the sign-in page uses it, so its files are public too.
    isPublic: (urlPath) => publicPaths.has(urlPath) || /^\/assets\/[\w.-]+\.woff2$/.test(urlPath),
  };
}

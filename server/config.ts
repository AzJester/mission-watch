import { randomBytes } from 'node:crypto';

export interface Config {
  appName: string;
  port: number;
  host: string;
  production: boolean;
  /** Root secret. Sessions, setup links and stored authenticator secrets all derive from it. */
  sessionKey: string;
  /** True when no key was supplied and one was made up for this run only. */
  sessionKeyIsTemporary: boolean;
  adminUsername: string;
  /** Empty means the built-in administrator is switched off. */
  adminPassword: string;
  /** Folder for the accounts file. */
  dataDir: string;
  /** Folder holding the built page. */
  webDir: string;
  /** Says whether `dataDir` survives a restart, when the host tells us. */
  dataPersists: boolean;
}

const MIN_KEY_LENGTH = 32;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const production = env.NODE_ENV === 'production';
  let sessionKey = (env.SESSION_KEY ?? '').trim();
  let sessionKeyIsTemporary = false;
  if (sessionKey.length < MIN_KEY_LENGTH) {
    if (production) {
      throw new Error(`SESSION_KEY must be set to at least ${MIN_KEY_LENGTH} random characters`);
    }
    sessionKey = randomBytes(32).toString('base64url');
    sessionKeyIsTemporary = true;
  }
  const adminPassword = env.ADMIN_PASSWORD ?? '';
  if (production && adminPassword !== '' && adminPassword.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  }
  const dataDir = env.DATA_DIR ?? './data';
  return {
    appName: env.APP_NAME ?? 'Mission Watch',
    port: Number(env.PORT ?? 7860),
    host: env.HOST ?? '0.0.0.0',
    production,
    sessionKey,
    sessionKeyIsTemporary,
    adminUsername: (env.ADMIN_USERNAME ?? 'admin').trim().toLowerCase(),
    adminPassword,
    dataDir,
    webDir: env.WEB_DIR ?? './dist/web',
    // Hosts that wipe the disk on restart should set DATA_PERSISTS=false so the page can say so.
    dataPersists: (env.DATA_PERSISTS ?? 'true').toLowerCase() !== 'false',
  };
}

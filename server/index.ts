import { serve } from '@hono/node-server';
import { createApp } from './app';
import { AuthService } from './auth/service';
import { AccountStore } from './auth/store';
import { loadConfig } from './config';
import { createContext, FeedRunner } from './feeds/core';
import { FEEDS } from './feeds/registry';
import { loadWebFiles } from './web';

const config = loadConfig();
const store = new AccountStore(config.dataDir);
const auth = new AuthService(config, store);
const runner = new FeedRunner(FEEDS, createContext(), (line) => console.warn(line));
const secureCookies = (process.env.COOKIE_SECURE ?? String(config.production)).toLowerCase() !== 'false';

const app = createApp({
  config,
  auth,
  runner,
  web: loadWebFiles(config.webDir),
  accountsOnDisk: store.savesToDisk,
  secureCookies,
});

runner.start();

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`${config.appName} is listening on port ${info.port}`);
  if (config.sessionKeyIsTemporary) console.warn('SESSION_KEY is not set: sessions and setup links will stop working when this process restarts.');
  if (!auth.builtInEnabled) console.warn('ADMIN_PASSWORD is not set: the built-in administrator is switched off.');
  if (!store.savesToDisk) console.warn(`Accounts cannot be written to ${config.dataDir}: they are kept in memory only.`);
  if (!secureCookies) console.warn('Cookies are being sent without the Secure flag. Use this for local work only.');

  // Whoever can read this host's log can set up the administrator's authenticator.
  // The link still asks for the administrator password, so on its own it lets nobody in.
  const setup = auth.adminSetupToken();
  if (setup) {
    const site = (process.env.SITE_URL ?? (process.env.SPACE_HOST ? `https://${process.env.SPACE_HOST}` : `http://localhost:${info.port}`)).replace(/\/+$/, '');
    console.log(`Administrator setup link, good for 72 hours: ${site}/setup#t=${setup}`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    runner.stop();
    process.exit(0);
  });
}

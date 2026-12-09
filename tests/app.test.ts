import { describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { deriveKey, totpCode, totpStep } from '../server/auth/crypto';
import { AuthService } from '../server/auth/service';
import { AccountStore } from '../server/auth/store';
import { FeedRunner, type FeedDefinition } from '../server/feeds/core';
import type { WebFiles } from '../server/web';

const ROOT = 'test-root-key-that-is-long-enough-0123456789';
const ADMIN_PASS = 'correct horse battery staple';
const ORIGIN = 'https://watch.test';

const feed: FeedDefinition = {
  id: 'demo',
  title: 'Demo',
  refreshSeconds: 60,
  source: { name: 'Test', url: 'https://example.test', terms: 'none' },
  load: async () => ({ value: 42 }),
};

const web: WebFiles = {
  page: (name) => `<!doctype html><title>${name}</title>`,
  read: (path) =>
    path === '/assets/app.js' || path === '/assets/signin.js' || path === '/geo/world.json'
      ? { body: Buffer.from(`// ${path}`), type: 'text/javascript; charset=utf-8', immutable: path.startsWith('/assets/') }
      : null,
  isPublic: (path) => path === '/assets/signin.js',
};

async function harness() {
  const store = new AccountStore(null);
  const auth = new AuthService({ sessionKey: ROOT, adminUsername: 'admin', adminPassword: ADMIN_PASS, appName: 'Mission Watch' }, store);
  const runner = new FeedRunner([feed], { text: async () => '', json: async <T,>() => ({}) as T, now: () => new Date(), env: {} });
  await runner.refresh('demo');
  const app = createApp({ config: { appName: 'Mission Watch', production: true, dataPersists: false }, auth, runner, web, accountsOnDisk: false, secureCookies: true });
  const cookies = new Map<string, string>();

  async function call(method: string, path: string, json?: unknown, headers: Record<string, string> = {}) {
    const init: RequestInit = {
      method,
      redirect: 'manual',
      headers: {
        host: 'watch.test',
        ...(method === 'GET' ? {} : { origin: ORIGIN }),
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookies.size > 0 ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
        ...headers,
      },
    };
    if (json !== undefined) init.body = JSON.stringify(json);
    const response = await app.request(`${ORIGIN}${path}`, init);
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const [name = '', value = ''] = pair.split('=');
      if (value === '' || /max-age=0/i.test(line)) cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  }

  async function signIn() {
    await call('POST', '/auth/password', { username: 'admin', password: ADMIN_PASS });
    return call('POST', '/auth/code', { code: totpCode(deriveKey(ROOT, 'admin-totp', 20), totpStep(Date.now())) });
  }

  return { call, signIn, cookies, auth };
}

describe('before sign-in', () => {
  it('sends the home page to sign-in and serves only the sign-in files', async () => {
    const { call } = await harness();
    const home = await call('GET', '/');
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe('/signin');
    expect((await call('GET', '/signin')).status).toBe(200);
    expect((await call('GET', '/setup')).status).toBe(200);
    expect((await call('GET', '/assets/signin.js')).status).toBe(200);
    expect((await call('GET', '/assets/app.js')).status).toBe(404);
    expect((await call('GET', '/geo/world.json')).status).toBe(404);
    expect((await call('GET', '/index.html')).status).toBe(404);
  });

  it('keeps every data and admin endpoint closed', async () => {
    const { call } = await harness();
    for (const path of ['/api/bootstrap', '/api/feeds', '/api/feeds?ids=demo', '/api/status', '/api/admin/accounts', '/api/anything']) {
      expect((await call('GET', path)).status, path).toBe(401);
    }
    expect((await call('POST', '/api/admin/accounts', { username: 'eve', displayName: 'Eve', role: 'admin' })).status).toBe(401);
  });

  it('answers the health check without giving anything away', async () => {
    const { call } = await harness();
    const response = await call('GET', '/healthz');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('sets protective headers on every answer', async () => {
    const { call } = await harness();
    const response = await call('GET', '/signin');
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('strict-transport-security')).toContain('max-age=');
  });
});

describe('sign-in over HTTP', () => {
  it('opens the site only after both steps', async () => {
    const { call, cookies } = await harness();
    const first = await call('POST', '/auth/password', { username: 'admin', password: ADMIN_PASS });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ next: 'code' });
    expect(cookies.has('__Host-mw_pending')).toBe(true);
    expect(cookies.has('__Host-mw_session')).toBe(false);
    // Half way through is still signed out.
    expect((await call('GET', '/api/bootstrap')).status).toBe(401);
    expect((await call('GET', '/')).status).toBe(302);

    const wrong = await call('POST', '/auth/code', { code: '000000' });
    expect(wrong.status).toBe(401);

    const second = await call('POST', '/auth/code', { code: totpCode(deriveKey(ROOT, 'admin-totp', 20), totpStep(Date.now())) });
    expect(second.status).toBe(200);
    expect(cookies.has('__Host-mw_session')).toBe(true);
    expect(cookies.has('__Host-mw_pending')).toBe(false);

    expect((await call('GET', '/')).status).toBe(200);
    expect((await call('GET', '/assets/app.js')).status).toBe(200);
    const bootstrap = (await (await call('GET', '/api/bootstrap')).json()) as { user: { username: string }; sections: unknown[]; accountsPersist: boolean };
    expect(bootstrap.user.username).toBe('admin');
    expect(bootstrap.sections).toHaveLength(6);
    expect(bootstrap.accountsPersist).toBe(false);
    const feeds = (await (await call('GET', '/api/feeds?ids=demo,missing')).json()) as { feeds: { id: string; status: string; data: unknown }[] };
    expect(feeds.feeds).toEqual([expect.objectContaining({ id: 'demo', status: 'ok', data: { value: 42 } })]);
  });

  it('marks its cookies HttpOnly, Secure and SameSite', async () => {
    const { call } = await harness();
    const response = await call('POST', '/auth/password', { username: 'admin', password: ADMIN_PASS });
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('__Host-mw_pending=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//i);
  });

  it('answers a wrong password with 401 and no cookie', async () => {
    const { call, cookies } = await harness();
    const response = await call('POST', '/auth/password', { username: 'admin', password: 'nope' });
    expect(response.status).toBe(401);
    expect(cookies.size).toBe(0);
  });

  it('signs out', async () => {
    const { call, signIn } = await harness();
    await signIn();
    expect((await call('GET', '/api/bootstrap')).status).toBe(200);
    await call('POST', '/auth/signout', {});
    expect((await call('GET', '/api/bootstrap')).status).toBe(401);
  });

  it('refuses a forged session cookie', async () => {
    const { call, cookies } = await harness();
    const forged = Buffer.from(JSON.stringify({ uid: 'built-in-admin', ep: 1, iat: 0, exp: 9999999999 })).toString('base64url');
    cookies.set('__Host-mw_session', `${forged}.AAAA`);
    expect((await call('GET', '/api/bootstrap')).status).toBe(401);
  });
});

describe('requests from elsewhere', () => {
  it('refuses a change that comes from another site', async () => {
    const { call, signIn } = await harness();
    await signIn();
    const other = await call('POST', '/api/admin/accounts', { username: 'eve', displayName: 'Eve', role: 'admin' }, { origin: 'https://evil.test' });
    expect(other.status).toBe(403);
    const none = await call('POST', '/auth/signout', {}, { origin: '' });
    expect(none.status).toBe(403);
    expect((await call('GET', '/api/bootstrap')).status).toBe(200);
  });

  it('refuses a body that is not JSON', async () => {
    const { call } = await harness();
    const response = await call('POST', '/auth/password', undefined, { 'content-type': 'application/x-www-form-urlencoded' });
    expect(response.status).toBe(400);
  });
});

describe('administration over HTTP', () => {
  it('lets an administrator invite, reset, disable and delete', async () => {
    const { call, signIn } = await harness();
    await signIn();
    const created = await call('POST', '/api/admin/accounts', { username: 'dana', displayName: 'Dana R', role: 'member' });
    expect(created.status).toBe(201);
    const { account, setupUrl } = (await created.json()) as { account: { id: string; status: string }; setupUrl: string };
    expect(account.status).toBe('invited');
    // The token rides after the #, which browsers never send to a server.
    expect(setupUrl).toMatch(/^https:\/\/watch\.test\/setup#t=[\w-]+\.[\w-]+$/);

    const list = (await (await call('GET', '/api/admin/accounts')).json()) as { accounts: { username: string }[] };
    expect(list.accounts.map((entry) => entry.username)).toEqual(['admin', 'dana']);
    expect(JSON.stringify(list)).not.toMatch(/hash|sealed|secret/i);

    expect((await call('POST', '/api/admin/accounts', { username: 'dana', displayName: 'Again', role: 'member' })).status).toBe(409);
    expect((await call('POST', `/api/admin/accounts/${account.id}/reset`, {})).status).toBe(200);
    expect((await call('POST', `/api/admin/accounts/${account.id}/disabled`, { disabled: true })).status).toBe(200);
    expect((await call('DELETE', `/api/admin/accounts/${account.id}`)).status).toBe(200);
  });

  it('opens a setup link over HTTP and signs the new person in', async () => {
    const admin = await harness();
    await admin.signIn();
    const created = await admin.call('POST', '/api/admin/accounts', { username: 'robin', displayName: 'Robin', role: 'member' });
    const { setupUrl } = (await created.json()) as { setupUrl: string };
    const token = setupUrl.split('#t=')[1] ?? '';

    admin.cookies.clear();
    const start = await admin.call('POST', '/auth/setup/start', { token });
    const opened = (await start.json()) as { username: string; secret: string; qr: string; choosesPassword: boolean };
    expect(opened).toMatchObject({ username: 'robin', choosesPassword: true });
    expect(opened.qr.startsWith('data:image/svg+xml;base64,')).toBe(true);

    const { base32Decode } = await import('../server/auth/crypto');
    const finish = await admin.call('POST', '/auth/setup/finish', { token, password: 'a much longer passphrase 42', code: totpCode(base32Decode(opened.secret), totpStep(Date.now())) });
    expect(finish.status).toBe(200);
    const bootstrap = (await (await admin.call('GET', '/api/bootstrap')).json()) as { user: { username: string; role: string } };
    expect(bootstrap.user).toMatchObject({ username: 'robin', role: 'member' });
    // A member is not an administrator.
    expect((await admin.call('GET', '/api/admin/accounts')).status).toBe(403);
    expect((await admin.call('POST', '/api/admin/accounts', { username: 'eve', displayName: 'Eve', role: 'admin' })).status).toBe(403);
  });

  it('asks the administrator link for a password before anything else', async () => {
    const { call, auth } = await harness();
    const token = auth.adminSetupToken() ?? '';
    expect(await (await call('POST', '/auth/setup/start', { token })).json()).toEqual({ needsPassword: true });
    expect((await call('POST', '/auth/setup/start', { token, password: 'wrong' })).status).toBe(401);
    const opened = (await (await call('POST', '/auth/setup/start', { token, password: ADMIN_PASS })).json()) as { secret: string };
    expect(opened.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect((await call('POST', '/auth/setup/start', { token: 'garbage' })).status).toBe(401);
  });
});

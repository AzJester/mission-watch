import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import QRCode from 'qrcode';
import { SECTIONS } from '../shared/sections';
import type { Bootstrap, UserInfo } from '../shared/types';
import { SESSION_HOURS, type AuthService, type Failure } from './auth/service';
import type { Config } from './config';
import type { FeedRunner } from './feeds/core';
import { VIDEO_STREAMS } from './video';
import type { WebFiles } from './web';

export interface AppParts {
  config: Pick<Config, 'appName' | 'production' | 'dataPersists'>;
  auth: AuthService;
  runner: FeedRunner;
  web: WebFiles;
  /** True when accounts are written to disk. */
  accountsOnDisk: boolean;
  /** Whether cookies carry the Secure flag. Off only for local work over plain HTTP. */
  secureCookies: boolean;
}

type Env = { Variables: { user: UserInfo } };

const STATUS: Record<Failure['reason'], 400 | 401 | 403 | 409 | 429> = {
  invalid: 401,
  expired: 401,
  locked: 429,
  forbidden: 403,
  conflict: 409,
  'bad-request': 400,
};

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://i.ytimg.com",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "child-src 'self' blob: https://www.youtube-nocookie.com",
    'frame-src https://www.youtube-nocookie.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // Setup links carry their token after the #, and this keeps even the path out of other sites' logs.
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export function createApp(parts: AppParts): Hono<Env> {
  const { auth, runner, web, config } = parts;
  const app = new Hono<Env>();
  const sessionCookie = parts.secureCookies ? '__Host-mw_session' : 'mw_session';
  const pendingCookie = parts.secureCookies ? '__Host-mw_pending' : 'mw_pending';
  const cookieOptions = { httpOnly: true, secure: parts.secureCookies, sameSite: 'Lax' as const, path: '/' };

  const currentUser = (c: Context) => auth.readSession(getCookie(c, sessionCookie));
  const addressOf = (c: Context) =>
    (c.req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() ||
    ((c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown');

  const refuse = (c: Context, failure: Failure) => {
    if (failure.retryAfterSec) c.header('Retry-After', String(failure.retryAfterSec));
    return c.json({ error: failure.message }, STATUS[failure.reason]);
  };

  const startSession = (c: Context, sessionToken: string) => {
    setCookie(c, sessionCookie, sessionToken, { ...cookieOptions, maxAge: SESSION_HOURS * 3600 });
    deleteCookie(c, pendingCookie, cookieOptions);
  };

  /** Reads a small JSON object from the request, or null when it is anything else. */
  async function body(c: Context): Promise<Record<string, unknown> | null> {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) return null;
    const text = await c.req.text();
    if (text.length > 8192) return null;
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  const text = (value: unknown, max = 256): string => (typeof value === 'string' ? value.slice(0, max) : '');

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
    if (parts.secureCookies) c.header('Strict-Transport-Security', 'max-age=31536000');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  // A request that changes something must come from this site's own pages.
  app.use('*', async (c, next) => {
    const method = c.req.method;
    if (method === 'GET' || method === 'HEAD') return next();
    const origin = c.req.header('origin');
    const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? new URL(c.req.url).host;
    let sameSite = false;
    if (origin) {
      try {
        sameSite = new URL(origin).host === host;
      } catch {
        sameSite = false;
      }
    } else {
      sameSite = c.req.header('sec-fetch-site') === 'same-origin';
    }
    if (!sameSite) return c.json({ error: 'This request did not come from the site itself.' }, 403);
    return next();
  });

  app.get('/healthz', (c) => c.json({ ok: true }));

  // ---- Signing in -----------------------------------------------------------

  app.post('/auth/password', async (c) => {
    const input = await body(c);
    if (!input) return c.json({ error: 'Send a sign-in name and password.' }, 400);
    const result = await auth.checkPassword(text(input.username, 64), text(input.password, 256), addressOf(c));
    if (!result.ok) return refuse(c, result);
    setCookie(c, pendingCookie, result.pendingToken, { ...cookieOptions, maxAge: 5 * 60 });
    return c.json({ next: 'code' });
  });

  app.post('/auth/code', async (c) => {
    const input = await body(c);
    if (!input) return c.json({ error: 'Send the six-digit code.' }, 400);
    const result = auth.checkCode(getCookie(c, pendingCookie), text(input.code, 16), addressOf(c));
    if (!result.ok) {
      if (result.reason !== 'invalid') deleteCookie(c, pendingCookie, cookieOptions);
      return refuse(c, result);
    }
    startSession(c, result.sessionToken);
    return c.json({ user: result.user });
  });

  app.post('/auth/signout', (c) => {
    deleteCookie(c, sessionCookie, cookieOptions);
    deleteCookie(c, pendingCookie, cookieOptions);
    return c.json({ ok: true });
  });

  app.post('/auth/setup/start', async (c) => {
    const input = await body(c);
    if (!input) return c.json({ error: 'Send the setup token.' }, 400);
    const result = await auth.setupStart(text(input.token, 2048), typeof input.password === 'string' ? text(input.password) : undefined);
    if (!result.ok) {
      // The administrator's link asks for a password first; that is a prompt, not a failure.
      if (result.reason === 'bad-request') return c.json({ needsPassword: true });
      return refuse(c, result);
    }
    const qr = await QRCode.toString(result.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return c.json({
      username: result.username,
      displayName: result.displayName,
      choosesPassword: result.choosesPassword,
      secret: result.secret,
      qr: `data:image/svg+xml;base64,${Buffer.from(qr).toString('base64')}`,
    });
  });

  app.post('/auth/setup/finish', async (c) => {
    const input = await body(c);
    if (!input) return c.json({ error: 'Send the setup token, password and code.' }, 400);
    const result = await auth.setupFinish(text(input.token, 2048), text(input.password), text(input.code, 16));
    if (!result.ok) return refuse(c, result);
    startSession(c, result.sessionToken);
    return c.json({ user: result.user });
  });

  // ---- Data, for signed-in people -------------------------------------------

  app.use('/api/*', async (c, next) => {
    const user = currentUser(c);
    if (!user) return c.json({ error: 'Sign in to continue.' }, 401);
    c.set('user', user);
    return next();
  });

  app.get('/api/bootstrap', (c) => {
    const payload: Bootstrap = {
      appName: config.appName,
      user: c.get('user'),
      sections: SECTIONS,
      videos: VIDEO_STREAMS,
      accountsPersist: parts.accountsOnDisk && config.dataPersists,
    };
    return c.json(payload);
  });

  app.get('/api/feeds', (c) => {
    const wanted = (c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 40);
    const feeds = wanted.length > 0 ? wanted.map((id) => runner.get(id)).filter((feed) => feed !== undefined) : runner.all();
    return c.json({ feeds });
  });

  app.get('/api/status', (c) =>
    c.json({ feeds: runner.all().map(({ data: _data, ...rest }) => rest) }),
  );

  // ---- Administration -------------------------------------------------------

  app.use('/api/admin/*', async (c, next) => {
    if (c.get('user').role !== 'admin') return c.json({ error: 'Administrators only.' }, 403);
    return next();
  });

  const setupUrl = (c: Context, token: string) => {
    const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? new URL(c.req.url).host;
    const proto = c.req.header('x-forwarded-proto') ?? (parts.secureCookies ? 'https' : 'http');
    return `${proto}://${host}/setup#t=${token}`;
  };

  app.get('/api/admin/accounts', (c) =>
    c.json({ accounts: auth.listAccounts(), accountsPersist: parts.accountsOnDisk && config.dataPersists }),
  );

  app.post('/api/admin/accounts', async (c) => {
    const input = await body(c);
    if (!input) return c.json({ error: 'Send a sign-in name, display name and role.' }, 400);
    const result = auth.createAccount({ username: text(input.username, 64), displayName: text(input.displayName, 120), role: text(input.role, 16) });
    if (!result.ok) return refuse(c, result);
    return c.json({ account: result.account, setupUrl: setupUrl(c, result.setupToken) }, 201);
  });

  app.post('/api/admin/accounts/:id/reset', (c) => {
    const result = auth.resetAccount(c.req.param('id'));
    if (!result.ok) return refuse(c, result);
    return c.json({ account: result.account, setupUrl: setupUrl(c, result.setupToken) });
  });

  app.post('/api/admin/accounts/:id/disabled', async (c) => {
    const input = await body(c);
    if (!input || typeof input.disabled !== 'boolean') return c.json({ error: 'Send disabled as true or false.' }, 400);
    const result = auth.setDisabled(c.get('user').id, c.req.param('id'), input.disabled);
    if (!result.ok) return refuse(c, result);
    return c.json({ account: result.account });
  });

  app.delete('/api/admin/accounts/:id', (c) => {
    const result = auth.deleteAccount(c.get('user').id, c.req.param('id'));
    if (!result.ok) return refuse(c, result);
    return c.json({ ok: true });
  });

  app.all('/api/*', (c) => c.json({ error: 'No such endpoint.' }, 404));
  app.all('/auth/*', (c) => c.json({ error: 'No such endpoint.' }, 404));

  // ---- Pages ----------------------------------------------------------------

  const html = (c: Context, name: 'index.html' | 'signin.html') => {
    const page = web.page(name);
    if (page === null) return c.text('The page has not been built. Run "npm run build".', 503);
    return c.html(page);
  };

  app.get('/', (c) => (currentUser(c) ? html(c, 'index.html') : c.redirect('/signin', 302)));
  app.get('/signin', (c) => (currentUser(c) ? c.redirect('/', 302) : html(c, 'signin.html')));
  app.get('/setup', (c) => html(c, 'signin.html'));

  app.get('*', (c) => {
    const path = new URL(c.req.url).pathname;
    if (path.endsWith('.html')) return c.notFound();
    // Files outside the sign-in page's own are for signed-in people only.
    if (!web.isPublic(path) && !currentUser(c)) return c.notFound();
    const file = web.read(path);
    if (!file) return c.notFound();
    c.header('Content-Type', file.type);
    c.header('Cache-Control', file.immutable ? 'private, max-age=31536000, immutable' : 'no-cache');
    return c.body(new Uint8Array(file.body));
  });

  return app;
}

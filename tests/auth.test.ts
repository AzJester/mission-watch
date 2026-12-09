import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  deriveKey,
  hashPassword,
  otpauthUri,
  passwordProblem,
  readToken,
  seal,
  signToken,
  totpCode,
  totpStep,
  unseal,
  verifyPassword,
  verifyTotp,
} from '../server/auth/crypto';
import { AuthService, Limiter } from '../server/auth/service';
import { AccountStore } from '../server/auth/store';
import { loadConfig } from '../server/config';

const ROOT = 'test-root-key-that-is-long-enough-0123456789';
const ADMIN_PASS = 'correct horse battery staple';
const MEMBER_PASS = 'a much longer passphrase 42';

function setup(startMs = Date.parse('2026-12-09T12:00:00Z'), dataDir: string | null = null) {
  const clock = { ms: startMs };
  const store = new AccountStore(dataDir);
  const auth = new AuthService({ sessionKey: ROOT, adminUsername: 'admin', adminPassword: ADMIN_PASS, appName: 'Mission Watch' }, store, () => clock.ms);
  const adminSecret = deriveKey(ROOT, 'admin-totp', 20);
  const codeFor = (secret: Uint8Array) => totpCode(secret, totpStep(clock.ms));
  return { clock, store, auth, adminSecret, codeFor };
}

describe('authenticator codes', () => {
  // Test vectors from RFC 6238, appendix B, cut to six digits.
  const sha1 = Buffer.from('12345678901234567890');
  const vectors: [number, string][] = [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ];

  it.each(vectors)('matches the published code at %i seconds', (seconds, code) => {
    expect(totpCode(sha1, totpStep(seconds * 1000))).toBe(code);
  });

  it('matches the published eight-digit SHA-256 code', () => {
    expect(totpCode(Buffer.from('12345678901234567890123456789012'), totpStep(59_000), 8, 'sha256')).toBe('46119246');
  });

  it('accepts the step before and after, and nothing further', () => {
    const now = 1111111111_000;
    const step = totpStep(now);
    expect(verifyTotp(sha1, totpCode(sha1, step), now)).toBe(step);
    expect(verifyTotp(sha1, totpCode(sha1, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(sha1, totpCode(sha1, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(sha1, totpCode(sha1, step - 2), now)).toBeNull();
    expect(verifyTotp(sha1, totpCode(sha1, step + 2), now)).toBeNull();
  });

  it('refuses a code that was already used, and malformed codes', () => {
    const now = 1111111111_000;
    const step = totpStep(now);
    expect(verifyTotp(sha1, totpCode(sha1, step), now, step)).toBeNull();
    expect(verifyTotp(sha1, totpCode(sha1, step), now, step - 1)).toBe(step);
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 5']) expect(verifyTotp(sha1, bad, now)).toBeNull();
    expect(verifyTotp(sha1, '050 471', now)).toBe(step);
  });

  it('encodes secrets in base32 as RFC 4648 gives them', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Encode(sha1)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('mzxw 6ytb oi==').toString()).toBe('foobar');
    expect(() => base32Decode('not!base32')).toThrow();
  });

  it('builds the address authenticator apps scan', () => {
    expect(otpauthUri('Mission Watch', 'dana', sha1)).toBe(
      'otpauth://totp/Mission%20Watch:dana?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Mission+Watch&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('passwords', () => {
  it('verifies the right password and no other', async () => {
    const hash = await hashPassword(MEMBER_PASS);
    expect(hash.startsWith('scrypt$32768$8$1$')).toBe(true);
    expect(await verifyPassword(MEMBER_PASS, hash)).toBe(true);
    expect(await verifyPassword(`${MEMBER_PASS} `, hash)).toBe(false);
    expect(await verifyPassword(MEMBER_PASS, 'scrypt$garbage')).toBe(false);
    expect(await verifyPassword(MEMBER_PASS, hash.replace('$32768$', '$99999999$'))).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword(MEMBER_PASS)).not.toBe(await hashPassword(MEMBER_PASS));
  });

  it('turns away weak choices', () => {
    expect(passwordProblem('short', 'dana')).toMatch(/12 characters/);
    expect(passwordProblem('Password1!', 'dana')).toMatch(/12 characters/);
    expect(passwordProblem('aaaaaaaaaaaaaaaa', 'dana')).toMatch(/easy to guess/);
    expect(passwordProblem('dana-loves-rockets', 'dana')).toMatch(/sign-in name/);
    expect(passwordProblem(MEMBER_PASS, 'dana')).toBeNull();
  });
});

describe('signed tokens and sealed secrets', () => {
  const key = deriveKey(ROOT, 'session');

  it('round-trips a payload and rejects tampering, other keys and expiry', () => {
    const token = signToken({ uid: 'u1', exp: 2000 }, key);
    expect(readToken(token, key, 1_000_000)).toEqual({ uid: 'u1', exp: 2000 });
    expect(readToken(token, key, 2_000_000)).toBeNull();
    expect(readToken(token, deriveKey(ROOT, 'pending'), 1_000_000)).toBeNull();
    const [bodyPart, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ uid: 'admin', exp: 9999999999 })).toString('base64url');
    expect(readToken(`${forged}.${signature}`, key, 1_000_000)).toBeNull();
    expect(readToken(`${bodyPart}.${signature}x`, key, 1_000_000)).toBeNull();
    expect(readToken(undefined, key, 0)).toBeNull();
    expect(readToken('a.b.c', key, 0)).toBeNull();
  });

  it('derives a different key for each purpose', () => {
    expect(deriveKey(ROOT, 'session').equals(deriveKey(ROOT, 'setup'))).toBe(false);
    expect(deriveKey(ROOT, 'session').equals(deriveKey(`${ROOT}x`, 'session'))).toBe(false);
  });

  it('seals and unseals, and fails closed on damage', () => {
    const sealed = seal(Buffer.from('secret-bytes'), key);
    expect(sealed).not.toContain('secret');
    expect(unseal(sealed, key)?.toString()).toBe('secret-bytes');
    expect(unseal(sealed, deriveKey(ROOT, 'setup'))).toBeNull();
    expect(unseal(`${sealed.slice(0, -2)}AA`, key)).toBeNull();
    expect(unseal('nonsense', key)).toBeNull();
  });
});

describe('limiter', () => {
  it('locks after too many failures and frees after the lock time', () => {
    let now = 0;
    const limiter = new Limiter(3, 60_000, 120_000, () => now);
    limiter.failure('k');
    limiter.failure('k');
    expect(limiter.lockedFor('k')).toBe(0);
    limiter.failure('k');
    expect(limiter.lockedFor('k')).toBe(120);
    expect(limiter.lockedFor('other')).toBe(0);
    now = 120_001;
    expect(limiter.lockedFor('k')).toBe(0);
  });
});

describe('signing in', () => {
  it('needs both the password and a current code', async () => {
    const { auth, adminSecret, codeFor } = setup();
    const first = await auth.checkPassword('Admin', ADMIN_PASS, '10.0.0.1');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // The ticket from step one is not a session.
    expect(auth.readSession(first.pendingToken)).toBeNull();
    expect(auth.checkCode(first.pendingToken, '000000', '10.0.0.1')).toMatchObject({ ok: false, reason: 'invalid' });
    const second = auth.checkCode(first.pendingToken, codeFor(adminSecret), '10.0.0.1');
    expect(second).toMatchObject({ ok: true, user: { username: 'admin', role: 'admin' } });
    if (!second.ok) return;
    expect(auth.readSession(second.sessionToken)).toMatchObject({ username: 'admin' });
    // The same ticket and the same code cannot be used again.
    expect(auth.checkCode(first.pendingToken, codeFor(adminSecret), '10.0.0.1').ok).toBe(false);
  });

  it('gives the same answer for a wrong password and an unknown name', async () => {
    const { auth } = setup();
    const wrong = await auth.checkPassword('admin', 'not the password', '10.0.0.2');
    const unknown = await auth.checkPassword('nobody', 'not the password', '10.0.0.3');
    expect(wrong).toEqual(unknown);
    expect(wrong).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('refuses a code without a ticket, and a ticket that has run out', async () => {
    const { auth, clock, adminSecret, codeFor } = setup();
    expect(auth.checkCode(undefined, codeFor(adminSecret), 'a')).toMatchObject({ ok: false, reason: 'expired' });
    const first = await auth.checkPassword('admin', ADMIN_PASS, 'a');
    if (!first.ok) throw new Error('expected a ticket');
    clock.ms += 5 * 60_000 + 1000;
    expect(auth.checkCode(first.pendingToken, codeFor(adminSecret), 'a')).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('locks a name after five wrong passwords, even for the right one', async () => {
    const { auth, clock } = setup();
    for (let i = 0; i < 5; i += 1) expect((await auth.checkPassword('admin', 'wrong', `10.1.0.${i}`)).ok).toBe(false);
    expect(await auth.checkPassword('admin', ADMIN_PASS, '10.1.0.9')).toMatchObject({ ok: false, reason: 'locked' });
    clock.ms += 15 * 60_000 + 1000;
    expect((await auth.checkPassword('admin', ADMIN_PASS, '10.1.0.9')).ok).toBe(true);
  });

  it('stops code guessing after five wrong codes', async () => {
    const { auth, adminSecret, codeFor } = setup();
    const first = await auth.checkPassword('admin', ADMIN_PASS, 'b');
    if (!first.ok) throw new Error('expected a ticket');
    for (let i = 0; i < 5; i += 1) expect(auth.checkCode(first.pendingToken, '111111', 'b')).toMatchObject({ reason: 'invalid' });
    expect(auth.checkCode(first.pendingToken, codeFor(adminSecret), 'b')).toMatchObject({ ok: false, reason: 'locked' });
  });

  it('ends sessions after twelve hours', async () => {
    const { auth, clock, adminSecret, codeFor } = setup();
    const first = await auth.checkPassword('admin', ADMIN_PASS, 'c');
    if (!first.ok) throw new Error('expected a ticket');
    const second = auth.checkCode(first.pendingToken, codeFor(adminSecret), 'c');
    if (!second.ok) throw new Error('expected a session');
    clock.ms += 12 * 3600_000 - 1000;
    expect(auth.readSession(second.sessionToken)).not.toBeNull();
    clock.ms += 2000;
    expect(auth.readSession(second.sessionToken)).toBeNull();
  });

  it('ends the administrator sessions when their password changes', async () => {
    const { auth, store, adminSecret, codeFor } = setup();
    const first = await auth.checkPassword('admin', ADMIN_PASS, 'd');
    if (!first.ok) throw new Error('expected a ticket');
    const second = auth.checkCode(first.pendingToken, codeFor(adminSecret), 'd');
    if (!second.ok) throw new Error('expected a session');
    const changed = new AuthService({ sessionKey: ROOT, adminUsername: 'admin', adminPassword: 'a different admin password', appName: 'x' }, store);
    expect(changed.readSession(second.sessionToken)).toBeNull();
  });

  it('switches the built-in administrator off when no password is set', async () => {
    const auth = new AuthService({ sessionKey: ROOT, adminUsername: 'admin', adminPassword: '', appName: 'x' }, new AccountStore(null));
    expect(auth.builtInEnabled).toBe(false);
    expect(await auth.checkPassword('admin', '', 'e')).toMatchObject({ ok: false, reason: 'invalid' });
    expect(auth.adminSetupToken()).toBeNull();
    expect(auth.listAccounts()).toEqual([]);
  });
});

describe('invitations', () => {
  async function invite() {
    const env = setup();
    const created = env.auth.createAccount({ username: 'Dana', displayName: 'Dana R', role: 'member' });
    if (!created.ok) throw new Error('expected an account');
    return { ...env, created };
  }

  it('walks a new person from setup link to a session', async () => {
    const { auth, created, clock } = await invite();
    expect(created.account).toMatchObject({ username: 'dana', status: 'invited', role: 'member' });
    // No password yet, so there is nothing to sign in with.
    expect((await auth.checkPassword('dana', '', 'f')).ok).toBe(false);
    const start = await auth.setupStart(created.setupToken);
    if (!start.ok) throw new Error('expected setup to open');
    expect(start).toMatchObject({ username: 'dana', choosesPassword: true });
    const secret = base32Decode(start.secret);
    expect(secret).toHaveLength(20);
    expect((await auth.setupFinish(created.setupToken, 'short', totpCode(secret, totpStep(clock.ms)))).ok).toBe(false);
    expect(await auth.setupFinish(created.setupToken, MEMBER_PASS, '000000')).toMatchObject({ ok: false, reason: 'invalid' });
    const finish = await auth.setupFinish(created.setupToken, MEMBER_PASS, totpCode(secret, totpStep(clock.ms)));
    expect(finish).toMatchObject({ ok: true, user: { username: 'dana', role: 'member' } });
    if (!finish.ok) return;
    expect(auth.readSession(finish.sessionToken)).toMatchObject({ username: 'dana' });
    // The link is spent.
    expect((await auth.setupStart(created.setupToken)).ok).toBe(false);
    // Later sign-in works with the chosen password and the next code.
    clock.ms += 60_000;
    const first = await auth.checkPassword('dana', MEMBER_PASS, 'f');
    if (!first.ok) throw new Error('expected a ticket');
    expect(auth.checkCode(first.pendingToken, totpCode(secret, totpStep(clock.ms)), 'f').ok).toBe(true);
    expect(auth.listAccounts().find((account) => account.username === 'dana')?.status).toBe('active');
  });

  it('rejects bad names, bad roles and duplicates', async () => {
    const { auth } = await invite();
    expect(auth.createAccount({ username: 'dana', displayName: '', role: 'member' })).toMatchObject({ ok: false, reason: 'conflict' });
    expect(auth.createAccount({ username: 'admin', displayName: '', role: 'member' })).toMatchObject({ ok: false, reason: 'conflict' });
    expect(auth.createAccount({ username: 'x', displayName: '', role: 'member' })).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(auth.createAccount({ username: 'has space', displayName: '', role: 'member' })).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(auth.createAccount({ username: 'robin', displayName: '', role: 'owner' })).toMatchObject({ ok: false, reason: 'bad-request' });
  });

  it('expires setup links after 72 hours', async () => {
    const { auth, created, clock } = await invite();
    clock.ms += 72 * 3600_000 + 1000;
    expect(await auth.setupStart(created.setupToken)).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('makes a reset end sessions and cancel the old link', async () => {
    const { auth, created, clock } = await invite();
    const start = await auth.setupStart(created.setupToken);
    if (!start.ok) throw new Error('expected setup to open');
    const finish = await auth.setupFinish(created.setupToken, MEMBER_PASS, totpCode(base32Decode(start.secret), totpStep(clock.ms)));
    if (!finish.ok) throw new Error('expected a session');
    const reset = auth.resetAccount(created.account.id);
    if (!reset.ok) throw new Error('expected a reset');
    expect(auth.readSession(finish.sessionToken)).toBeNull();
    expect((await auth.checkPassword('dana', MEMBER_PASS, 'g')).ok).toBe(false);
    const again = await auth.setupStart(reset.setupToken);
    expect(again.ok && again.secret !== start.secret).toBe(true);
  });

  it('makes disabling take effect at once and blocks self-removal', async () => {
    const { auth, created, clock } = await invite();
    const start = await auth.setupStart(created.setupToken);
    if (!start.ok) throw new Error('expected setup to open');
    const finish = await auth.setupFinish(created.setupToken, MEMBER_PASS, totpCode(base32Decode(start.secret), totpStep(clock.ms)));
    if (!finish.ok) throw new Error('expected a session');
    expect(auth.setDisabled(created.account.id, created.account.id, true)).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(auth.deleteAccount(created.account.id, created.account.id)).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(auth.setDisabled('built-in-admin', created.account.id, true)).toMatchObject({ ok: true, account: { status: 'disabled' } });
    expect(auth.readSession(finish.sessionToken)).toBeNull();
    expect((await auth.checkPassword('dana', MEMBER_PASS, 'h')).ok).toBe(false);
    expect(auth.deleteAccount('built-in-admin', created.account.id).ok).toBe(true);
    expect(auth.listAccounts().map((account) => account.username)).toEqual(['admin']);
  });

  it('asks the built-in administrator for their password before showing the authenticator secret', async () => {
    const { auth, adminSecret, clock } = setup();
    const token = auth.adminSetupToken();
    if (!token) throw new Error('expected a link');
    expect(await auth.setupStart(token)).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(await auth.setupStart(token, 'wrong')).toMatchObject({ ok: false, reason: 'invalid' });
    const start = await auth.setupStart(token, ADMIN_PASS);
    expect(start).toMatchObject({ ok: true, choosesPassword: false, secret: base32Encode(adminSecret) });
    expect(await auth.setupFinish(token, 'wrong', totpCode(adminSecret, totpStep(clock.ms)))).toMatchObject({ ok: false, reason: 'invalid' });
    expect((await auth.setupFinish(token, ADMIN_PASS, totpCode(adminSecret, totpStep(clock.ms)))).ok).toBe(true);
  });

  it('refuses a setup link signed for another purpose', async () => {
    const { auth } = setup();
    const first = await auth.checkPassword('admin', ADMIN_PASS, 'i');
    if (!first.ok) throw new Error('expected a ticket');
    expect((await auth.setupStart(first.pendingToken, ADMIN_PASS)).ok).toBe(false);
  });
});

describe('account file', () => {
  it('keeps accounts across restarts, with nothing readable inside', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-accounts-'));
    const first = setup(Date.parse('2026-12-09T12:00:00Z'), dir);
    expect(first.store.savesToDisk).toBe(true);
    const created = first.auth.createAccount({ username: 'dana', displayName: 'Dana', role: 'member' });
    if (!created.ok) throw new Error('expected an account');
    const start = await first.auth.setupStart(created.setupToken);
    if (!start.ok) throw new Error('expected setup to open');
    await first.auth.setupFinish(created.setupToken, MEMBER_PASS, totpCode(base32Decode(start.secret), totpStep(first.clock.ms)));

    const file = join(dir, 'accounts.json');
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain(MEMBER_PASS);
    expect(raw).not.toContain(start.secret);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const second = setup(Date.parse('2026-12-09T12:05:00Z'), dir);
    const ticket = await second.auth.checkPassword('dana', MEMBER_PASS, 'j');
    if (!ticket.ok) throw new Error('expected a ticket');
    expect(second.auth.checkCode(ticket.pendingToken, totpCode(base32Decode(start.secret), totpStep(second.clock.ms)), 'j').ok).toBe(true);
  });

  it('falls back to memory when there is nowhere to write', () => {
    expect(new AccountStore(null).savesToDisk).toBe(false);
    expect(new AccountStore('/proc/definitely/not/writable').savesToDisk).toBe(false);
  });
});

describe('configuration', () => {
  it('refuses to start in production without a long root secret', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SESSION_KEY/);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_KEY: 'too-short' })).toThrow(/SESSION_KEY/);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_KEY: ROOT, ADMIN_PASSWORD: 'short' })).toThrow(/ADMIN_PASSWORD/);
    expect(loadConfig({ NODE_ENV: 'production', SESSION_KEY: ROOT, ADMIN_PASSWORD: ADMIN_PASS })).toMatchObject({ production: true, sessionKeyIsTemporary: false, adminUsername: 'admin' });
  });

  it('makes up a temporary secret for local work', () => {
    const config = loadConfig({});
    expect(config.sessionKeyIsTemporary).toBe(true);
    expect(config.sessionKey.length).toBeGreaterThanOrEqual(32);
  });
});

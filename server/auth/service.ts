import { createHmac } from 'node:crypto';
import type { UserInfo } from '../../shared/types';
import type { Config } from '../config';
import {
  base32Encode,
  decoyHash,
  deriveKey,
  hashPassword,
  newTotpSecret,
  otpauthUri,
  passwordProblem,
  randomId,
  readToken,
  seal,
  sha256,
  signToken,
  unseal,
  verifyPassword,
  verifyTotp,
} from './crypto';
import type { AccountStore, StoredUser } from './store';

export const SESSION_HOURS = 12;
const PENDING_MINUTES = 5;
const SETUP_HOURS = 72;
const BUILT_IN_ID = 'built-in-admin';

interface SessionToken {
  uid: string;
  ep: number;
  iat: number;
  exp: number;
}
interface PendingToken extends SessionToken {
  jti: string;
}
interface SetupToken {
  uid: string;
  ep: number;
  n: string;
  exp: number;
}

export interface AccountView {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  status: 'active' | 'invited' | 'disabled';
  builtIn: boolean;
  createdAt: string | null;
  lastSignInAt: string | null;
}

export type Failure = { ok: false; reason: 'invalid' | 'locked' | 'expired' | 'forbidden' | 'conflict' | 'bad-request'; message: string; retryAfterSec?: number };
type Result<T> = ({ ok: true } & T) | Failure;

function fail(reason: Failure['reason'], message: string, retryAfterSec?: number): Failure {
  return retryAfterSec === undefined ? { ok: false, reason, message } : { ok: false, reason, message, retryAfterSec };
}

const INVALID = fail('invalid', 'That sign-in name or password is not right.');
const BAD_CODE = fail('invalid', 'That code is not right. Check the time on your phone and try the next code.');

/** Counts failures by key and locks the key for a while once there are too many. */
export class Limiter {
  private readonly entries = new Map<string, { count: number; windowEnds: number; lockedUntil: number }>();

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly lockMs: number,
    private readonly now: () => number,
  ) {}

  /** Seconds left on a lock, or 0 when the key is free to try. */
  lockedFor(key: string): number {
    const entry = this.entries.get(key);
    return entry && entry.lockedUntil > this.now() ? Math.ceil((entry.lockedUntil - this.now()) / 1000) : 0;
  }

  failure(key: string): void {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry || entry.windowEnds <= now) entry = { count: 0, windowEnds: now + this.windowMs, lockedUntil: 0 };
    entry.count += 1;
    if (entry.count >= this.maxFailures) {
      entry.lockedUntil = now + this.lockMs;
      entry.count = 0;
      entry.windowEnds = now + this.windowMs;
    }
    this.entries.set(key, entry);
    if (this.entries.size > 5000) {
      for (const [name, value] of this.entries) if (value.windowEnds <= now && value.lockedUntil <= now) this.entries.delete(name);
    }
  }

  success(key: string): void {
    this.entries.delete(key);
  }

  /** Locks a key outright, for something that may be used only once. */
  lock(key: string): void {
    const now = this.now();
    this.entries.set(key, { count: 0, windowEnds: now + this.windowMs, lockedUntil: now + this.lockMs });
  }
}

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export class AuthService {
  private readonly keys: Record<'session' | 'pending' | 'setup' | 'storage', Buffer>;
  private readonly byName: Limiter;
  private readonly byAddress: Limiter;
  private readonly byPending: Limiter;
  private readonly bySetup: Limiter;
  private adminHash: Promise<string> | null = null;
  private readonly adminSecret: Buffer;
  private readonly adminEpoch: number;
  private adminLastStep = -1;
  private adminLastSignIn: string | null = null;

  constructor(
    private readonly config: Pick<Config, 'sessionKey' | 'adminUsername' | 'adminPassword' | 'appName'>,
    private readonly store: AccountStore,
    private readonly now: () => number = Date.now,
  ) {
    const root = config.sessionKey;
    this.keys = {
      session: deriveKey(root, 'session'),
      pending: deriveKey(root, 'pending'),
      setup: deriveKey(root, 'setup'),
      storage: deriveKey(root, 'totp-storage'),
    };
    this.adminSecret = deriveKey(root, 'admin-totp', 20);
    // Changing the administrator's password changes this number, which ends their old sessions.
    this.adminEpoch = createHmac('sha256', deriveKey(root, 'admin-epoch')).update(config.adminPassword).digest().readUInt32BE(0);
    const minutes = (count: number) => count * 60_000;
    this.byName = new Limiter(5, minutes(15), minutes(15), now);
    this.byAddress = new Limiter(30, minutes(15), minutes(15), now);
    this.byPending = new Limiter(5, minutes(PENDING_MINUTES), minutes(PENDING_MINUTES), now);
    this.bySetup = new Limiter(10, minutes(15), minutes(15), now);
    if (this.builtInEnabled) this.adminHash = hashPassword(config.adminPassword);
  }

  get builtInEnabled(): boolean {
    return this.config.adminPassword !== '';
  }

  // ---- Reading accounts ---------------------------------------------------

  private builtIn(): StoredUser | null {
    if (!this.builtInEnabled) return null;
    return {
      id: BUILT_IN_ID,
      username: this.config.adminUsername,
      displayName: 'Administrator',
      role: 'admin',
      passwordHash: null,
      totpSealed: null,
      totpConfirmed: true,
      lastTotpStep: this.adminLastStep,
      disabled: false,
      epoch: this.adminEpoch,
      setupNonceHash: null,
      createdAt: '',
      lastSignInAt: this.adminLastSignIn,
    };
  }

  private find(id: string): StoredUser | null {
    return id === BUILT_IN_ID ? this.builtIn() : (this.store.byId(id) ?? null);
  }

  private findByName(username: string): StoredUser | null {
    const name = username.trim().toLowerCase();
    if (this.builtInEnabled && name === this.config.adminUsername) return this.builtIn();
    return this.store.byUsername(name) ?? null;
  }

  private secretOf(user: StoredUser): Buffer | null {
    if (user.id === BUILT_IN_ID) return this.adminSecret;
    return user.totpSealed ? unseal(user.totpSealed, this.keys.storage) : null;
  }

  private recordStep(user: StoredUser, step: number): void {
    const at = new Date(this.now()).toISOString();
    if (user.id === BUILT_IN_ID) {
      this.adminLastStep = step;
      this.adminLastSignIn = at;
    } else {
      this.store.save({ ...user, lastTotpStep: step, lastSignInAt: at });
    }
  }

  private info(user: StoredUser): UserInfo {
    return { id: user.id, username: user.username, displayName: user.displayName, role: user.role };
  }

  private view(user: StoredUser): AccountView {
    return {
      ...this.info(user),
      status: user.disabled ? 'disabled' : user.passwordHash || user.id === BUILT_IN_ID ? 'active' : 'invited',
      builtIn: user.id === BUILT_IN_ID,
      createdAt: user.createdAt || null,
      lastSignInAt: user.lastSignInAt,
    };
  }

  // ---- Signing in ---------------------------------------------------------

  /** Step one. A right password earns a short-lived ticket for step two, nothing more. */
  async checkPassword(username: string, password: string, address: string): Promise<Result<{ pendingToken: string }>> {
    const name = username.trim().toLowerCase();
    const locked = Math.max(this.byName.lockedFor(name), this.byAddress.lockedFor(address));
    if (locked > 0) return fail('locked', 'Too many attempts. Wait a few minutes and try again.', locked);
    const user = this.findByName(name);
    const hash = user?.id === BUILT_IN_ID ? await this.adminHash : user?.passwordHash;
    // A missing account is checked against a decoy so it takes as long as a real one.
    const matches = await verifyPassword(password, hash ?? (await decoyHash()));
    if (!user || !hash || !matches || user.disabled || !user.totpConfirmed) {
      this.byName.failure(name);
      this.byAddress.failure(address);
      return INVALID;
    }
    this.byName.success(name);
    const iat = Math.floor(this.now() / 1000);
    const token: PendingToken = { uid: user.id, ep: user.epoch, iat, exp: iat + PENDING_MINUTES * 60, jti: randomId() };
    return { ok: true, pendingToken: signToken(token, this.keys.pending) };
  }

  /** Step two. A right authenticator code turns the ticket into a session. */
  checkCode(pendingToken: string | undefined, code: string, address: string): Result<{ sessionToken: string; user: UserInfo }> {
    const pending = readToken<PendingToken>(pendingToken, this.keys.pending, this.now());
    if (!pending) return fail('expired', 'That took too long. Enter your password again.');
    if (this.byPending.lockedFor(pending.jti) > 0 || this.byAddress.lockedFor(address) > 0) {
      return fail('locked', 'Too many wrong codes. Start again from your password.');
    }
    const user = this.find(pending.uid);
    const secret = user ? this.secretOf(user) : null;
    if (!user || !secret || user.disabled || user.epoch !== pending.ep) return fail('expired', 'Enter your password again.');
    const step = verifyTotp(secret, code, this.now(), user.lastTotpStep);
    if (step === null) {
      this.byPending.failure(pending.jti);
      this.byAddress.failure(address);
      return BAD_CODE;
    }
    // The ticket is spent: a second use fails the same way as too many wrong codes.
    this.byPending.lock(pending.jti);
    this.recordStep(user, step);
    return { ok: true, sessionToken: this.issueSession(user), user: this.info(user) };
  }

  private issueSession(user: StoredUser): string {
    const iat = Math.floor(this.now() / 1000);
    const token: SessionToken = { uid: user.id, ep: user.epoch, iat, exp: iat + SESSION_HOURS * 3600 };
    return signToken(token, this.keys.session);
  }

  /** The signed-in person, or null. Checked on every request, so disabling an account takes effect at once. */
  readSession(sessionToken: string | undefined): UserInfo | null {
    const session = readToken<SessionToken>(sessionToken, this.keys.session, this.now());
    if (!session) return null;
    const user = this.find(session.uid);
    if (!user || user.disabled || user.epoch !== session.ep) return null;
    return this.info(user);
  }

  // ---- Setup links --------------------------------------------------------

  private issueSetup(user: StoredUser, nonce: string): string {
    const token: SetupToken = { uid: user.id, ep: user.epoch, n: nonce, exp: Math.floor(this.now() / 1000) + SETUP_HOURS * 3600 };
    return signToken(token, this.keys.setup);
  }

  /** A setup link for the built-in administrator. Made on the command line, by someone who holds the root secret. */
  adminSetupToken(): string | null {
    const admin = this.builtIn();
    return admin ? this.issueSetup(admin, randomId()) : null;
  }

  private readSetup(setupToken: string): { user: StoredUser; secret: Buffer } | null {
    const token = readToken<SetupToken>(setupToken, this.keys.setup, this.now());
    const user = token ? this.find(token.uid) : null;
    if (!token || !user || user.disabled || user.epoch !== token.ep) return null;
    if (user.id !== BUILT_IN_ID && user.setupNonceHash !== sha256(token.n)) return null;
    const secret = this.secretOf(user);
    return secret ? { user, secret } : null;
  }

  /**
   * Opens a setup link: says who it is for and hands over the authenticator secret.
   * The built-in administrator must also give their password, because their link cannot be made single-use.
   */
  async setupStart(setupToken: string, password?: string): Promise<Result<{ username: string; displayName: string; choosesPassword: boolean; secret: string; uri: string }>> {
    const found = this.readSetup(setupToken);
    if (!found) return fail('expired', 'This setup link is no longer valid. Ask for a new one.');
    const { user, secret } = found;
    const builtIn = user.id === BUILT_IN_ID;
    if (builtIn) {
      if (this.bySetup.lockedFor(user.id) > 0) return fail('locked', 'Too many attempts. Wait a few minutes and try again.');
      if (password === undefined) return fail('bad-request', 'Enter the administrator password to continue.');
      if (!(await verifyPassword(password, (await this.adminHash) ?? (await decoyHash())))) {
        this.bySetup.failure(user.id);
        return fail('invalid', 'That password is not right.');
      }
    }
    return {
      ok: true,
      username: user.username,
      displayName: user.displayName,
      choosesPassword: !builtIn,
      secret: base32Encode(secret),
      uri: otpauthUri(this.config.appName, user.username, secret),
    };
  }

  /** Finishes setup: stores the chosen password once a code proves the authenticator works. */
  async setupFinish(setupToken: string, password: string, code: string): Promise<Result<{ sessionToken: string; user: UserInfo }>> {
    const found = this.readSetup(setupToken);
    if (!found) return fail('expired', 'This setup link is no longer valid. Ask for a new one.');
    const { user, secret } = found;
    if (this.bySetup.lockedFor(user.id) > 0) return fail('locked', 'Too many attempts. Wait a few minutes and try again.');
    if (user.id === BUILT_IN_ID) {
      if (!(await verifyPassword(password, (await this.adminHash) ?? (await decoyHash())))) {
        this.bySetup.failure(user.id);
        return fail('invalid', 'That password is not right.');
      }
    } else {
      const problem = passwordProblem(password, user.username);
      if (problem) return fail('bad-request', problem);
    }
    const step = verifyTotp(secret, code, this.now(), user.lastTotpStep);
    if (step === null) {
      this.bySetup.failure(user.id);
      return BAD_CODE;
    }
    if (user.id === BUILT_IN_ID) {
      this.recordStep(user, step);
      return { ok: true, sessionToken: this.issueSession(user), user: this.info(user) };
    }
    const updated: StoredUser = {
      ...user,
      passwordHash: await hashPassword(password),
      totpConfirmed: true,
      lastTotpStep: step,
      setupNonceHash: null,
      epoch: user.epoch + 1,
      lastSignInAt: new Date(this.now()).toISOString(),
    };
    this.store.save(updated);
    return { ok: true, sessionToken: this.issueSession(updated), user: this.info(updated) };
  }

  // ---- Administration -----------------------------------------------------

  listAccounts(): AccountView[] {
    const admin = this.builtIn();
    return [...(admin ? [this.view(admin)] : []), ...this.store.list().map((user) => this.view(user))];
  }

  createAccount(input: { username: string; displayName: string; role: string }): Result<{ account: AccountView; setupToken: string }> {
    const username = input.username.trim().toLowerCase();
    const displayName = input.displayName.trim().slice(0, 80) || username;
    if (!USERNAME.test(username)) return fail('bad-request', 'Sign-in names are 3 to 32 characters: letters, digits, dot, dash or underscore.');
    if (input.role !== 'admin' && input.role !== 'member') return fail('bad-request', 'Role must be admin or member.');
    if (this.findByName(username) || username === this.config.adminUsername) return fail('conflict', 'That sign-in name is taken.');
    const nonce = randomId();
    const user: StoredUser = {
      id: randomId(),
      username,
      displayName,
      role: input.role,
      passwordHash: null,
      totpSealed: seal(newTotpSecret(), this.keys.storage),
      totpConfirmed: false,
      lastTotpStep: -1,
      disabled: false,
      epoch: 1,
      setupNonceHash: sha256(nonce),
      createdAt: new Date(this.now()).toISOString(),
      lastSignInAt: null,
    };
    this.store.save(user);
    return { ok: true, account: this.view(user), setupToken: this.issueSetup(user, nonce) };
  }

  /** Wipes the password and authenticator and issues a fresh setup link. Ends the account's sessions. */
  resetAccount(id: string): Result<{ account: AccountView; setupToken: string }> {
    const user = this.store.byId(id);
    if (!user) return fail('bad-request', id === BUILT_IN_ID ? 'The built-in administrator is reset from the host settings.' : 'No such account.');
    const nonce = randomId();
    const updated: StoredUser = {
      ...user,
      passwordHash: null,
      totpSealed: seal(newTotpSecret(), this.keys.storage),
      totpConfirmed: false,
      lastTotpStep: -1,
      epoch: user.epoch + 1,
      setupNonceHash: sha256(nonce),
    };
    this.store.save(updated);
    return { ok: true, account: this.view(updated), setupToken: this.issueSetup(updated, nonce) };
  }

  setDisabled(actorId: string, id: string, disabled: boolean): Result<{ account: AccountView }> {
    const user = this.store.byId(id);
    if (!user) return fail('bad-request', 'No such account.');
    if (id === actorId) return fail('forbidden', 'You cannot disable your own account.');
    const updated: StoredUser = { ...user, disabled, epoch: user.epoch + 1, setupNonceHash: disabled ? null : user.setupNonceHash };
    this.store.save(updated);
    return { ok: true, account: this.view(updated) };
  }

  deleteAccount(actorId: string, id: string): Result<object> {
    if (!this.store.byId(id)) return fail('bad-request', 'No such account.');
    if (id === actorId) return fail('forbidden', 'You cannot delete your own account.');
    this.store.remove(id);
    return { ok: true };
  }
}

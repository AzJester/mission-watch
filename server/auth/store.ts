import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface StoredUser {
  id: string;
  /** Lower case, unique. */
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  /** Null until the person has chosen a password through their setup link. */
  passwordHash: string | null;
  /** The authenticator secret, encrypted. */
  totpSealed: string | null;
  totpConfirmed: boolean;
  /** The last authenticator time step accepted, so a code cannot be used twice. */
  lastTotpStep: number;
  disabled: boolean;
  /** Raised to end every session and setup link issued before. */
  epoch: number;
  /** Fingerprint of the one setup link that is valid now. */
  setupNonceHash: string | null;
  createdAt: string;
  lastSignInAt: string | null;
}

interface AccountsFile {
  version: 1;
  users: StoredUser[];
}

/**
 * Accounts kept in one JSON file. With no folder, or a folder that cannot be
 * written, accounts live in memory and are gone on restart.
 */
export class AccountStore {
  private users = new Map<string, StoredUser>();
  private readonly file: string | null;
  private writable = false;

  constructor(dataDir: string | null) {
    this.file = dataDir ? join(dataDir, 'accounts.json') : null;
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      try {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as AccountsFile;
        if (parsed.version === 1 && Array.isArray(parsed.users)) {
          for (const user of parsed.users) this.users.set(user.id, user);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      this.flush();
      this.writable = true;
    } catch {
      this.writable = false;
    }
  }

  /** True when changes are being written to disk. */
  get savesToDisk(): boolean {
    return this.writable;
  }

  list(): StoredUser[] {
    return [...this.users.values()].sort((a, b) => a.username.localeCompare(b.username));
  }

  byId(id: string): StoredUser | undefined {
    return this.users.get(id);
  }

  byUsername(username: string): StoredUser | undefined {
    const wanted = username.toLowerCase();
    for (const user of this.users.values()) if (user.username === wanted) return user;
    return undefined;
  }

  save(user: StoredUser): void {
    this.users.set(user.id, user);
    this.persist();
  }

  remove(id: string): void {
    this.users.delete(id);
    this.persist();
  }

  private persist(): void {
    if (!this.writable) return;
    try {
      this.flush();
    } catch {
      this.writable = false;
    }
  }

  /** Writes a new file beside the old one and swaps it in, so a crash cannot leave half a file. */
  private flush(): void {
    if (!this.file) return;
    const body: AccountsFile = { version: 1, users: [...this.users.values()] };
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(body, null, 2), { mode: 0o600 });
    renameSync(temp, this.file);
  }
}

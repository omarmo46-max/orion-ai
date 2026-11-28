export interface User {
  id: string;
  email: string;
  name: string;
  passHash: string;
  verified: boolean;
  createdAt: string;
  /** The person's agent: its base URL, the owner token (sealed), and the hash of the secret the agent uses to call back. */
  agentUrl?: string;
  agentTokenSealed?: string;
  agentSecretHash?: string;
  /** Every assistant this person has. The active one is mirrored into agentUrl and the fields above. */
  agents?: AgentRef[];
  activeAgentId?: string;
}

export interface AgentRef {
  id: string;
  name: string;
  url: string;
  tokenSealed: string;
  secretHash?: string;
  /** local: started by this website on this machine; remote: the person typed its address. */
  kind: "local" | "remote";
  createdAt: string;
}

export interface Session {
  /** sha256 of the cookie value. */
  id: string;
  userId: string;
  csrf: string;
  createdAt: string;
  expiresAt: string;
}

export type CodePurpose = "verify" | "reset";
export interface CodeRecord {
  userId: string;
  purpose: CodePurpose;
  hash: string;
  expiresAt: string;
  attempts: number;
}

export type ModelStatus = "untested" | "active" | "failed" | "off";
export interface ModelConfig {
  userId: string;
  provider: string;
  model: string;
  baseUrl?: string;
  keySealed: string;
  keyLast4: string;
  enabled: boolean;
  status: ModelStatus;
  lastError?: string;
  updatedAt: string;
}

export interface Store {
  createUser(u: User): Promise<void>;
  userByEmail(email: string): Promise<User | undefined>;
  userById(id: string): Promise<User | undefined>;
  userBySecretHash(hash: string): Promise<User | undefined>;
  updateUser(id: string, patch: Partial<Omit<User, "id">>): Promise<void>;
  /** Removes the user and everything that belongs to them. */
  deleteUser(id: string): Promise<void>;
  putSession(s: Session): Promise<void>;
  getSession(id: string): Promise<Session | undefined>;
  deleteSession(id: string): Promise<void>;
  deleteUserSessions(userId: string, exceptId?: string): Promise<void>;
  putCode(c: CodeRecord): Promise<void>;
  getCode(userId: string, purpose: CodePurpose): Promise<CodeRecord | undefined>;
  deleteCode(userId: string, purpose: CodePurpose): Promise<void>;
  getModel(userId: string): Promise<ModelConfig | undefined>;
  putModel(m: ModelConfig): Promise<void>;
  deleteModel(userId: string): Promise<void>;
  close(): Promise<void>;
}

/** What `FileStore` keeps on disk. */
interface Snapshot {
  users: User[];
  sessions: Session[];
  codes: CodeRecord[];
  models: ModelConfig[];
}

export class MemoryStore implements Store {
  users = new Map<string, User>();
  sessions = new Map<string, Session>();
  codes = new Map<string, CodeRecord>();
  models = new Map<string, ModelConfig>();
  async createUser(u: User) {
    if ([...this.users.values()].some((x) => x.email === u.email)) throw new Error("duplicate email");
    this.users.set(u.id, { ...u });
  }
  async userByEmail(email: string) {
    return [...this.users.values()].find((u) => u.email === email);
  }
  async userById(id: string) {
    return this.users.get(id);
  }
  async userBySecretHash(hash: string) {
    return [...this.users.values()].find((u) => u.agentSecretHash === hash || u.agents?.some((a) => a.secretHash === hash));
  }
  async updateUser(id: string, patch: Partial<Omit<User, "id">>) {
    const u = this.users.get(id);
    if (u) this.users.set(id, { ...u, ...patch });
  }
  async deleteUser(id: string) {
    this.users.delete(id);
    this.models.delete(id);
    for (const [k, s] of this.sessions) if (s.userId === id) this.sessions.delete(k);
    for (const k of [...this.codes.keys()]) if (k.startsWith(`${id}:`)) this.codes.delete(k);
  }
  async putSession(s: Session) {
    this.sessions.set(s.id, s);
  }
  async getSession(id: string) {
    return this.sessions.get(id);
  }
  async deleteSession(id: string) {
    this.sessions.delete(id);
  }
  async deleteUserSessions(userId: string, exceptId?: string) {
    for (const [k, s] of this.sessions) if (s.userId === userId && k !== exceptId) this.sessions.delete(k);
  }
  async putCode(c: CodeRecord) {
    this.codes.set(`${c.userId}:${c.purpose}`, c);
  }
  async getCode(userId: string, purpose: CodePurpose) {
    return this.codes.get(`${userId}:${purpose}`);
  }
  async deleteCode(userId: string, purpose: CodePurpose) {
    this.codes.delete(`${userId}:${purpose}`);
  }
  async getModel(userId: string) {
    return this.models.get(userId);
  }
  async putModel(m: ModelConfig) {
    this.models.set(m.userId, m);
  }
  async deleteModel(userId: string) {
    this.models.delete(userId);
  }
  async close() {}
}

/**
 * Accounts that survive a restart with no database: one JSON file, written atomically (temp file then
 * rename, mode 0600) after every change. Right for one server and up to a few thousand accounts; use
 * MongoDB when you need more than one server or heavy traffic. Expired sessions and codes are dropped on load.
 */
export class FileStore extends MemoryStore {
  private writing: Promise<void> = Promise.resolve();
  private dirty = false;
  private timer: NodeJS.Timeout | undefined;

  private constructor(private readonly file: string) {
    super();
  }

  static async open(dir: string, now: () => Date = () => new Date()): Promise<FileStore> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const s = new FileStore(path.join(dir, "web-store.json"));
    let snap: Partial<Snapshot> = {};
    try {
      snap = JSON.parse(await fs.readFile(s.file, "utf8")) as Partial<Snapshot>;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`The account file ${s.file} could not be read (${(err as Error).message}). It was left untouched; fix or move it and start again.`);
    }
    const t = now().getTime();
    for (const u of snap.users ?? []) s.users.set(u.id, u);
    for (const x of snap.sessions ?? []) if (Date.parse(x.expiresAt) > t) s.sessions.set(x.id, x);
    for (const c of snap.codes ?? []) if (Date.parse(c.expiresAt) > t) s.codes.set(`${c.userId}:${c.purpose}`, c);
    for (const m of snap.models ?? []) s.models.set(m.userId, m);
    return s;
  }

  private schedule(): void {
    this.dirty = true;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, 50);
  }

  /** Write now. Resolves when the file on disk matches memory. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.writing = this.writing.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      const fs = await import("node:fs/promises");
      const snap: Snapshot = { users: [...this.users.values()], sessions: [...this.sessions.values()], codes: [...this.codes.values()], models: [...this.models.values()] };
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(snap), { mode: 0o600 });
      await fs.rename(tmp, this.file);
    });
    return this.writing;
  }

  override async createUser(u: User) {
    await super.createUser(u);
    this.schedule();
  }
  override async updateUser(id: string, patch: Partial<Omit<User, "id">>) {
    await super.updateUser(id, patch);
    // Memory merges `undefined` as a value; drop those keys so a cleared field is really gone on disk too.
    const u = this.users.get(id);
    if (u) for (const [k, v] of Object.entries(patch)) if (v === undefined) delete (u as unknown as Record<string, unknown>)[k];
    this.schedule();
  }
  override async deleteUser(id: string) {
    await super.deleteUser(id);
    this.schedule();
  }
  override async putSession(s: Session) {
    await super.putSession(s);
    this.schedule();
  }
  override async deleteSession(id: string) {
    await super.deleteSession(id);
    this.schedule();
  }
  override async deleteUserSessions(userId: string, exceptId?: string) {
    await super.deleteUserSessions(userId, exceptId);
    this.schedule();
  }
  override async putCode(c: CodeRecord) {
    await super.putCode(c);
    this.schedule();
  }
  override async deleteCode(userId: string, purpose: CodePurpose) {
    await super.deleteCode(userId, purpose);
    this.schedule();
  }
  override async putModel(m: ModelConfig) {
    await super.putModel(m);
    this.schedule();
  }
  override async deleteModel(userId: string) {
    await super.deleteModel(userId);
    this.schedule();
  }
  override async close() {
    await this.flush();
  }
}

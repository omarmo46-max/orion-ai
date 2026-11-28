/**
 * Creates assistants for people from the website, with no outside hosting account.
 *
 * LocalProcessProvisioner starts one agent server process per assistant on the machine that runs the
 * website. Each one gets its own data folder, its own loopback port and its own access token, and the
 * website keeps them running (restarts after a crash, starts them again when the website starts).
 *
 * What this is and is not: it is the free path. It shares one machine and one operating-system user
 * between assistants, so it is for a small group you trust, not for strangers on the internet (a
 * microVM per person, as Maritime gives, isolates far better). Each process receives only the settings
 * listed below, never the website's own secrets (database, SMTP, encryption key).
 */
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { open, seal } from "./crypto.js";

export interface CreateAgentInput {
  userId: string;
  agentId: string;
  /** What the assistant calls itself. */
  name: string;
  ownerName: string;
  /** From @BotFather. Optional: without it the assistant has no chat channel yet. */
  telegramBotToken?: string;
  /** Where the assistant reports model problems. */
  webCallback?: { url: string; secret: string };
  /** The person's own model, when they have one saved. Otherwise the operator's defaults apply. */
  model?: string;
}

export interface CreatedAgent {
  url: string;
  token: string;
  /** One-time code for `/start <code>` in the Telegram bot; only when a bot token was given. */
  claimCode?: string;
}

export interface AgentProvisioner {
  create(input: CreateAgentInput): Promise<CreatedAgent>;
  /** Stop the assistant and delete its data folder. */
  remove(userId: string, agentId: string): Promise<void>;
  /** Start every assistant this website created before (called once at start). */
  restoreAll(): Promise<void>;
  stopAll(): Promise<void>;
  /** True for a URL this provisioner created, so the website may call it although it is on loopback. */
  owns(url: string): boolean;
}

export interface LocalProvisionerOptions {
  baseDir: string;
  secretKey: Buffer;
  /** Path of the agent server's main.js. */
  entry?: string;
  model?: string;
  anthropicApiKey?: string;
  /** Lets each assistant connect GitHub, Gmail, Notion, Slack and hundreds more from the dashboard (Composio). */
  composioApiKey?: string;
  composioToolkits?: string;
  /** Extra settings copied into every assistant (for example ORION_BROWSER_PATH). Only keys starting with ORION_ or WEB_AGENT_PASS_. */
  passEnv?: NodeJS.ProcessEnv;
  spawn?: (cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; stdio: "ignore" | "pipe" | Array<"ignore" | "pipe" | "inherit"> }) => ChildProcess;
  freePort?: () => Promise<number>;
  fetchImpl?: typeof fetch;
  /** How long to wait for a new assistant to answer. Default 45 s. */
  readyMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
  now?: () => Date;
}

interface RegistryEntry {
  userId: string;
  agentId: string;
  port: number;
  /** The settings the process starts with, sealed with the website key (they hold tokens). */
  envSealed: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function defaultAgentEntry(): string {
  // packages/web/dist/provisioner.js -> packages/server/dist/main.js
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../server/dist/main.js");
}

export function newClaimCode(): string {
  const bytes = crypto.randomBytes(16);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

export class LocalProcessProvisioner implements AgentProvisioner {
  private readonly children = new Map<string, { child: ChildProcess; stopping: boolean; restarts: number[] }>();
  private readonly urls = new Set<string>();
  private readonly entry: string;
  private readonly log: (m: string) => void;
  private readonly spawnFn: NonNullable<LocalProvisionerOptions["spawn"]>;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly o: LocalProvisionerOptions) {
    this.entry = o.entry ?? defaultAgentEntry();
    this.log = o.log ?? (() => {});
    this.spawnFn = o.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, opts));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  owns(url: string): boolean {
    return this.urls.has(url.replace(/\/+$/, ""));
  }

  private registryFile(): string {
    return path.join(this.o.baseDir, "registry.json");
  }
  private readRegistry(): RegistryEntry[] {
    try {
      const v = JSON.parse(fs.readFileSync(this.registryFile(), "utf8")) as RegistryEntry[];
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  private writeRegistry(list: RegistryEntry[]): void {
    fs.mkdirSync(this.o.baseDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.registryFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
    fs.renameSync(tmp, this.registryFile());
  }

  private dirFor(userId: string, agentId: string): string {
    if (!SAFE_ID.test(userId) || !SAFE_ID.test(agentId)) throw new Error("bad id");
    return path.join(this.o.baseDir, "agents", userId, agentId);
  }

  /** Only these settings reach the process. The website's own secrets are never among them. */
  private envFor(i: CreateAgentInput, port: number, token: string, claimCode: string | undefined): Record<string, string> {
    const dir = this.dirFor(i.userId, i.agentId);
    const env: Record<string, string> = {
      PORT: String(port),
      ORION_BIND: "127.0.0.1",
      ORION_CHAT_TOKEN: token,
      ORION_DATA_DIR: path.join(dir, "data"),
      ORION_OWNER_NAME: i.ownerName,
      ORION_AGENT_NAME: i.name,
      ORION_COMPUTER: "auto",
    };
    const model = i.model ?? this.o.model;
    if (model) env.ORION_MODEL = model;
    if (this.o.anthropicApiKey) env.ANTHROPIC_API_KEY = this.o.anthropicApiKey;
    if (this.o.composioApiKey) {
      env.COMPOSIO_API_KEY = this.o.composioApiKey;
      const tk = this.o.composioToolkits?.trim() || "all";
      env.COMPOSIO_TOOLKITS = tk;
      // With every app allowed the tool list is too long to hand to the model at once; router mode keeps it short.
      if (/^(all|\*)$/i.test(tk)) env.COMPOSIO_MODE = "router";
    }
    if (i.webCallback) {
      env.ORION_WEB_URL = i.webCallback.url;
      env.ORION_WEB_SECRET = i.webCallback.secret;
    }
    if (i.telegramBotToken) {
      env.TELEGRAM_BOT_TOKEN = i.telegramBotToken;
      env.TELEGRAM_ENABLED = "1";
    }
    if (claimCode) {
      env.ORION_CLAIM_OWNER_ON_FIRST_CONTACT = "1";
      env.ORION_OWNER_CLAIM_CODE = claimCode;
      env.ORION_OWNER_CLAIM_EXPIRES_AT = new Date((this.o.now?.() ?? new Date()).getTime() + 48 * 3600_000).toISOString();
    }
    for (const [k, v] of Object.entries(this.o.passEnv ?? {})) if (v && /^(ORION_|WEB_AGENT_PASS_)/.test(k) && !(k in env) && !/^ORION_WEB_/.test(k)) env[k.replace(/^WEB_AGENT_PASS_/, "")] = v;
    return env;
  }

  private baseProcessEnv(dir: string): NodeJS.ProcessEnv {
    const keep = ["PATH", "LANG", "LC_ALL", "TZ", "TMPDIR", "NODE_OPTIONS"];
    const out: NodeJS.ProcessEnv = { HOME: dir, NODE_ENV: "production" };
    for (const k of keep) if (process.env[k]) out[k] = process.env[k];
    return out;
  }

  private key(userId: string, agentId: string): string {
    return `${userId}/${agentId}`;
  }

  private start(userId: string, agentId: string, port: number, env: Record<string, string>): void {
    const dir = this.dirFor(userId, agentId);
    fs.mkdirSync(path.join(dir, "data"), { recursive: true, mode: 0o700 });
    const child = this.spawnFn(process.execPath, [this.entry], { env: { ...this.baseProcessEnv(dir), ...env }, cwd: dir, stdio: "ignore" });
    const k = this.key(userId, agentId);
    const slot = { child, stopping: false, restarts: this.children.get(k)?.restarts ?? [] };
    this.children.set(k, slot);
    this.urls.add(`http://127.0.0.1:${port}`);
    child.once("exit", (code, signal) => {
      if (slot.stopping || this.children.get(k) !== slot) return;
      const t = Date.now();
      slot.restarts = slot.restarts.filter((x) => t - x < 600_000);
      this.log(`assistant ${k} exited (${code ?? signal}); ${slot.restarts.length >= 5 ? "giving up after 5 restarts in 10 minutes" : "restarting"}`);
      if (slot.restarts.length >= 5) return;
      slot.restarts.push(t);
      void this.sleep(2000 * slot.restarts.length).then(() => {
        if (this.children.get(k) === slot && !slot.stopping) this.start(userId, agentId, port, env);
      });
    });
  }

  private async waitReady(url: string, token: string): Promise<boolean> {
    const f = this.o.fetchImpl ?? fetch;
    const deadline = Date.now() + (this.o.readyMs ?? 45_000);
    for (;;) {
      try {
        const r = await f(`${url}/status`, { headers: { "x-orion-token": token }, signal: AbortSignal.timeout(2000) });
        if (r.status < 500) return r.status < 400;
      } catch {
        // not listening yet
      }
      if (Date.now() >= deadline) return false;
      await this.sleep(500);
    }
  }

  private async waitReadyQuick(url: string, token: string): Promise<boolean> {
    const f = this.o.fetchImpl ?? fetch;
    try {
      const r = await f(`${url}/status`, { headers: { "x-orion-token": token }, signal: AbortSignal.timeout(1500) });
      return r.status < 400;
    } catch {
      return false;
    }
  }

  async create(i: CreateAgentInput): Promise<CreatedAgent> {
    if (!fs.existsSync(this.entry)) throw new Error(`The assistant program was not found at ${this.entry}. Build the project (pnpm build) or set WEB_AGENT_ENTRY.`);
    const port = await (this.o.freePort ?? findFreePort)();
    const token = crypto.randomBytes(32).toString("base64url");
    const claimCode = i.telegramBotToken ? newClaimCode() : undefined;
    const env = this.envFor(i, port, token, claimCode);
    const url = `http://127.0.0.1:${port}`;
    this.start(i.userId, i.agentId, port, env);
    // Written before the check so a crash right after still restarts it; removed again if it never comes up.
    const list = this.readRegistry().filter((e) => !(e.userId === i.userId && e.agentId === i.agentId));
    list.push({ userId: i.userId, agentId: i.agentId, port, envSealed: seal(this.o.secretKey, JSON.stringify(env)) });
    this.writeRegistry(list);
    if (!(await this.waitReady(url, token))) {
      await this.remove(i.userId, i.agentId);
      throw new Error("The assistant did not start in time. Check that the project is built and that the model key is valid, then try again.");
    }
    this.log(`assistant ${this.key(i.userId, i.agentId)} started on ${url}`);
    return { url, token, ...(claimCode ? { claimCode } : {}) };
  }

  async remove(userId: string, agentId: string): Promise<void> {
    const dir = this.dirFor(userId, agentId);
    const k = this.key(userId, agentId);
    const slot = this.children.get(k);
    if (slot) {
      slot.stopping = true;
      this.children.delete(k);
      slot.child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          slot.child.kill("SIGKILL");
          resolve();
        }, 5000);
        t.unref();
        slot.child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
        if (slot.child.exitCode !== null) {
          clearTimeout(t);
          resolve();
        }
      });
    }
    const list = this.readRegistry();
    const gone = list.find((e) => e.userId === userId && e.agentId === agentId);
    if (gone) this.urls.delete(`http://127.0.0.1:${gone.port}`);
    this.writeRegistry(list.filter((e) => e !== gone));
    // Everything the assistant stored: memory, conversations, keys, files.
    fs.rmSync(dir, { recursive: true, force: true });
  }

  async restoreAll(): Promise<void> {
    for (const e of this.readRegistry()) {
      try {
        const env = JSON.parse(open(this.o.secretKey, e.envSealed)) as Record<string, string>;
        // Keep the data and the token; if the port is taken by something else, move to a free one.
        let port = e.port;
        if (await portBusy(port)) {
          // Left running by a website that was killed instead of stopped: take it back rather than start a twin
          // (two copies of one assistant would fight over its Telegram bot and its files).
          if (await this.waitReadyQuick(`http://127.0.0.1:${port}`, env.ORION_CHAT_TOKEN ?? "")) {
            this.urls.add(`http://127.0.0.1:${port}`);
            this.log(`assistant ${this.key(e.userId, e.agentId)} was still running; adopted it on port ${port}`);
            continue;
          }
          port = await (this.o.freePort ?? findFreePort)();
          env.PORT = String(port);
          this.log(`assistant ${this.key(e.userId, e.agentId)}: port ${e.port} is busy, now on ${port}`);
          const list = this.readRegistry().map((x) => (x === e || (x.userId === e.userId && x.agentId === e.agentId) ? { ...x, port, envSealed: seal(this.o.secretKey, JSON.stringify(env)) } : x));
          this.writeRegistry(list);
        }
        this.start(e.userId, e.agentId, port, env);
      } catch (err) {
        this.log(`assistant ${this.key(e.userId, e.agentId)} could not be restored: ${(err as Error).message}`);
      }
    }
  }

  /** The address an assistant is on now (it can change after a restart if its port was taken). */
  currentUrl(userId: string, agentId: string): string | undefined {
    const e = this.readRegistry().find((x) => x.userId === userId && x.agentId === agentId);
    return e ? `http://127.0.0.1:${e.port}` : undefined;
  }

  async stopAll(): Promise<void> {
    const slots = [...this.children.values()];
    this.children.clear();
    for (const s of slots) {
      s.stopping = true;
      s.child.kill("SIGTERM");
    }
  }
}

async function portBusy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(true));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(false)));
  });
}

/**
 * Encrypted backup and restore for the website and the assistants it started.
 *
 * What is saved: the account file (WEB_DATA_DIR), and for assistants started here (WEB_AGENTS_DIR) the registry and each
 * assistant's data folder: memory, journal, contacts, schedules, keys. The browser profile is left out (large, rebuilt).
 * MongoDB is not included: use mongodump for it. Assistants you run yourself keep their own data and are not included.
 *
 * Each backup is one file: tar.gz encrypted with AES-256-GCM. Keep the key (WEB_BACKUP_KEY, or WEB_SECRET_KEY when that is
 * unset) somewhere other than this server, and point WEB_BACKUP_DIR at a disk or mount that is not this server's own disk,
 * otherwise losing the server loses the backups with it. Files are copied while assistants run, so a backup is
 * consistent to the second but not a database snapshot.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAGIC = Buffer.from("ORBK1\n");
const PREFIX = "orion-web-backup-";
const SUFFIX = ".tar.gz.enc";

export interface BackupSources {
  dataDir?: string;
  agentsDir?: string;
}

function run(cmd: string, args: string[], opts: { stdout?: NodeJS.WritableStream } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { stdio: ["ignore", opts.stdout ? "pipe" : "ignore", "pipe"] });
    let err = "";
    c.stderr!.on("data", (d) => (err += String(d)));
    if (opts.stdout) c.stdout!.pipe(opts.stdout, { end: false });
    c.on("error", reject);
    c.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} failed (${code}): ${err.trim().slice(0, 300)}`))));
  });
}

export function backupName(now: Date): string {
  return `${PREFIX}${now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-")}${SUFFIX}`;
}

export async function createBackup(o: BackupSources & { outDir: string; key: Buffer; now?: () => Date }): Promise<string> {
  if (!o.dataDir && !o.agentsDir) throw new Error("nothing to back up: set WEB_DATA_DIR or WEB_AGENTS_DIR");
  fs.mkdirSync(o.outDir, { recursive: true, mode: 0o700 });
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "orion-bk-"));
  const file = path.join(o.outDir, backupName((o.now ?? (() => new Date()))()));
  const tmp = `${file}.part`;
  try {
    const names: string[] = [];
    if (o.dataDir && fs.existsSync(o.dataDir)) (fs.symlinkSync(path.resolve(o.dataDir), path.join(stage, "web")), names.push("web"));
    if (o.agentsDir && fs.existsSync(o.agentsDir)) (fs.symlinkSync(path.resolve(o.agentsDir), path.join(stage, "agents")), names.push("agents"));
    if (names.length === 0) throw new Error("the folders to back up do not exist yet");
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", o.key, iv);
    const out = fs.createWriteStream(tmp, { mode: 0o600 });
    out.write(Buffer.concat([MAGIC, iv]));
    const enc = cipher.pipe(out, { end: false });
    // -h follows the two links; the browser profile is skipped.
    await run("tar", ["-czhf", "-", "--exclude=*/browser", "--ignore-failed-read", "-C", stage, ...names], { stdout: cipher });
    cipher.end();
    await new Promise<void>((r) => cipher.once("end", () => r()));
    void enc;
    out.write(cipher.getAuthTag());
    await new Promise<void>((r, j) => out.end((e: unknown) => (e ? j(e) : r())));
    fs.renameSync(tmp, file);
    return file;
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

export function listBackups(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((n) => n.startsWith(PREFIX) && n.endsWith(SUFFIX)).sort().map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

/** Keep the newest `keep` backups. Returns what was deleted. */
export function pruneBackups(dir: string, keep: number): string[] {
  const all = listBackups(dir);
  const old = all.slice(0, Math.max(0, all.length - Math.max(1, keep)));
  for (const f of old) fs.rmSync(f, { force: true });
  return old;
}

function nonEmpty(dir: string): boolean {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/** Decrypt a backup and put it back. Refuses to overwrite folders that already hold data unless `force`. */
export async function restoreBackup(o: BackupSources & { file: string; key: Buffer; force?: boolean }): Promise<{ restored: string[] }> {
  const raw = fs.readFileSync(o.file);
  if (raw.length < MAGIC.length + 12 + 16 || !raw.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("this is not an Orion backup file");
  const iv = raw.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = raw.subarray(raw.length - 16);
  const d = crypto.createDecipheriv("aes-256-gcm", o.key, iv);
  d.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([d.update(raw.subarray(MAGIC.length + 12, raw.length - 16)), d.final()]);
  } catch {
    throw new Error("the backup could not be decrypted: wrong key, or the file is damaged");
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orion-rs-"));
  try {
    const tarFile = path.join(work, "b.tar.gz");
    fs.writeFileSync(tarFile, plain, { mode: 0o600 });
    const x = path.join(work, "x");
    fs.mkdirSync(x);
    await run("tar", ["-xzf", tarFile, "-C", x, "--no-same-owner"]);
    const restored: string[] = [];
    for (const [part, target] of [["web", o.dataDir], ["agents", o.agentsDir]] as const) {
      const src = path.join(x, part);
      if (!target || !fs.existsSync(src)) continue;
      if (nonEmpty(target) && !o.force) throw new Error(`${target} already holds data. Restore into an empty folder, or pass --force to overwrite it.`);
      fs.mkdirSync(target, { recursive: true, mode: 0o700 });
      fs.cpSync(src, target, { recursive: true, force: true });
      restored.push(part);
    }
    if (restored.length === 0) throw new Error("nothing was restored: set WEB_DATA_DIR / WEB_AGENTS_DIR to the folders to restore into");
    return { restored };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Run a backup now if the newest one is older than the interval, then on a timer. Returns a stop function. */
export function startBackups(o: BackupSources & { outDir: string; key: Buffer; everyHours: number; keep: number; beforeBackup?: () => Promise<void>; log: (m: string) => void }): () => void {
  const everyMs = Math.max(1, o.everyHours) * 3600_000;
  const once = async () => {
    try {
      await o.beforeBackup?.();
      const f = await createBackup(o);
      const dropped = pruneBackups(o.outDir, o.keep);
      o.log(`web: backup written ${f}${dropped.length ? `, removed ${dropped.length} old` : ""}`);
    } catch (err) {
      o.log(`web: BACKUP FAILED: ${(err as Error).message}`);
    }
  };
  const newest = listBackups(o.outDir).at(-1);
  const age = newest ? Date.now() - fs.statSync(newest).mtimeMs : Infinity;
  const first = setTimeout(() => void once(), age >= everyMs ? 5000 : everyMs - age);
  const timer = setInterval(() => void once(), everyMs);
  first.unref();
  timer.unref();
  return () => (clearTimeout(first), clearInterval(timer));
}

export function backupKey(env: NodeJS.ProcessEnv, fallback: Buffer): { key: Buffer; separate: boolean } {
  const raw = env.WEB_BACKUP_KEY?.trim();
  if (!raw) return { key: fallback, separate: false };
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("WEB_BACKUP_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32)");
  return { key: k, separate: true };
}

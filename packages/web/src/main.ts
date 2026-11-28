#!/usr/bin/env node
import crypto from "node:crypto";
import path from "node:path";
import { loadConfig } from "./config.js";
import { backupKey, restoreBackup, startBackups } from "./backup.js";
import { chooseMailer, SmtpMailer } from "./mailer.js";
import { LocalProcessProvisioner } from "./provisioner.js";
import { createWebServer } from "./server.js";
import { FileStore, MemoryStore, type Store } from "./store.js";

async function main(): Promise<void> {
  const config = loadConfig(process.env, () => crypto.randomBytes(32));
  const log = (m: string) => console.log(m);
  // `orion-web restore <file> [--force]`: put a backup back into WEB_DATA_DIR / WEB_AGENTS_DIR, then start normally.
  if (process.argv[2] === "restore") {
    const file = process.argv[3];
    if (!file) throw new Error("usage: orion-web restore <backup file> [--force]");
    const r = await restoreBackup({ file, key: backupKey(process.env, config.secretKey).key, ...(config.dataDir ? { dataDir: config.dataDir } : {}), ...(config.agentsDir ? { agentsDir: config.agentsDir } : {}), force: process.argv.includes("--force") });
    log(`web: restored ${r.restored.join(" and ")}. Start the site again. Use the same WEB_SECRET_KEY as before: the assistants' saved settings are encrypted with it.`);
    return;
  }
  const production = process.env.NODE_ENV === "production";
  let store: Store;
  if (config.mongoUri) {
    const { MongoStore } = await import("./mongo.js");
    store = await MongoStore.connect(config.mongoUri, config.mongoDb);
    log(`web: MongoDB connected (${config.mongoDb})`);
  } else if (config.dataDir) {
    store = await FileStore.open(config.dataDir);
    log(`web: accounts are kept in ${path.resolve(config.dataDir)} (file store)`);
  } else {
    if (production) throw new Error("Set WEB_MONGODB_URI or WEB_DATA_DIR in production, or accounts would be lost on restart.");
    store = new MemoryStore();
    log("web: no WEB_MONGODB_URI or WEB_DATA_DIR, using memory. Accounts are lost on restart.");
  }
  const mailer = chooseMailer({ ...(config.smtp ? { smtp: config.smtp } : {}), production, allowConsoleMail: config.allowConsoleMail, log });
  if (mailer instanceof SmtpMailer) await mailer.verify().then(() => log("web: SMTP login works"), (e) => log(`web: SMTP check failed: ${(e as Error).message}`));
  if (config.trustProxy.mode === "off" && config.publicUrl.startsWith("https://")) log("web: WEB_TRUST_PROXY=off behind https: everyone will share one address for rate limits");

  const provisioner = config.agentsDir
    ? new LocalProcessProvisioner({ baseDir: config.agentsDir, secretKey: config.secretKey, log, passEnv: process.env, ...(config.agentDefaults.entry ? { entry: config.agentDefaults.entry } : {}), ...(config.agentDefaults.model ? { model: config.agentDefaults.model } : {}), ...(config.agentDefaults.anthropicApiKey ? { anthropicApiKey: config.agentDefaults.anthropicApiKey } : {}), ...(config.agentDefaults.composioApiKey ? { composioApiKey: config.agentDefaults.composioApiKey, composioToolkits: config.agentDefaults.composioToolkits } : {}) })
    : undefined;
  await provisioner?.restoreAll();
  const server = createWebServer({ store, mailer, config, log, ...(provisioner ? { provisioner } : {}) });
  server.listen(config.port, () => log(`web: ${config.brand} listening on ${config.publicUrl}`));
  const backupDir = process.env.WEB_BACKUP_DIR?.trim();
  let stopBackups: (() => void) | undefined;
  if (backupDir) {
    const { key, separate } = backupKey(process.env, config.secretKey);
    if (!separate) log("web: backups are encrypted with WEB_SECRET_KEY. Keep a copy of it away from this server, or set WEB_BACKUP_KEY.");
    if (!config.dataDir && !config.agentsDir) log("web: WEB_BACKUP_DIR is set but there is no WEB_DATA_DIR or WEB_AGENTS_DIR to back up (MongoDB needs mongodump)");
    else stopBackups = startBackups({ outDir: backupDir, key, everyHours: Number(process.env.WEB_BACKUP_HOURS) || 24, keep: Number(process.env.WEB_BACKUP_KEEP) || 7, ...(config.dataDir ? { dataDir: config.dataDir } : {}), ...(config.agentsDir ? { agentsDir: config.agentsDir } : {}), beforeBackup: async () => void (store instanceof FileStore && (await store.flush())), log });
  } else if (production) log("web: WEB_BACKUP_DIR is not set, so there are no backups. If this server is lost, accounts and assistants' memory are lost.");
  const stop = () => { stopBackups?.(); server.close(() => void Promise.all([provisioner?.stopAll(), store.close()]).then(() => process.exit(0))); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

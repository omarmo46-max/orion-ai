import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createBackup, listBackups, pruneBackups, restoreBackup } from "../src/backup.js";

const KEY = Buffer.alloc(32, 3);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bk-"));

function setup() {
  const data = tmp(), agents = tmp();
  fs.writeFileSync(path.join(data, "web-store.json"), '{"users":[1]}');
  fs.mkdirSync(path.join(agents, "agents/u1/a1/data/memory"), { recursive: true });
  fs.writeFileSync(path.join(agents, "agents/u1/a1/data/memory/MEMORY.md"), "likes tea");
  fs.mkdirSync(path.join(agents, "agents/u1/a1/data/browser"), { recursive: true });
  fs.writeFileSync(path.join(agents, "agents/u1/a1/data/browser/cache"), "junk");
  fs.writeFileSync(path.join(agents, "registry.json"), "[]");
  return { data, agents };
}

describe("backup and restore", () => {
  it("round-trips accounts and assistant memory into empty folders, skipping the browser profile", async () => {
    const { data, agents } = setup();
    const out = tmp();
    const file = await createBackup({ dataDir: data, agentsDir: agents, outDir: out, key: KEY });
    expect(fs.readFileSync(file).includes("likes tea")).toBe(false);
    const d2 = tmp(), a2 = tmp();
    const r = await restoreBackup({ file, key: KEY, dataDir: d2, agentsDir: a2 });
    expect(r.restored.sort()).toEqual(["agents", "web"]);
    expect(fs.readFileSync(path.join(d2, "web-store.json"), "utf8")).toBe('{"users":[1]}');
    expect(fs.readFileSync(path.join(a2, "agents/u1/a1/data/memory/MEMORY.md"), "utf8")).toBe("likes tea");
    expect(fs.existsSync(path.join(a2, "agents/u1/a1/data/browser"))).toBe(false);
  });
  it("refuses a wrong key, a damaged file, and a non-empty target without --force", async () => {
    const { data, agents } = setup();
    const file = await createBackup({ dataDir: data, agentsDir: agents, outDir: tmp(), key: KEY });
    await expect(restoreBackup({ file, key: Buffer.alloc(32, 4), dataDir: tmp() })).rejects.toThrow(/wrong key/);
    const bad = file + ".bad";
    const raw = fs.readFileSync(file); raw[40] ^= 1; fs.writeFileSync(bad, raw);
    await expect(restoreBackup({ file: bad, key: KEY, dataDir: tmp() })).rejects.toThrow(/damaged/);
    await expect(restoreBackup({ file, key: KEY, dataDir: data })).rejects.toThrow(/--force/);
    expect((await restoreBackup({ file, key: KEY, dataDir: data, force: true })).restored).toContain("web");
  });
  it("keeps only the newest backups", async () => {
    const { data } = setup();
    const out = tmp();
    for (let i = 0; i < 4; i++) await createBackup({ dataDir: data, outDir: out, key: KEY, now: () => new Date(Date.UTC(2026, 10, 1 + i)) });
    expect(pruneBackups(out, 2)).toHaveLength(2);
    expect(listBackups(out)).toHaveLength(2);
  });
});

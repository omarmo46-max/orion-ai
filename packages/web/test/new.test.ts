import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkAgentUrl, ipMatchesEntry } from "../src/agent.js";
import { loadConfig, parsePrivateAgentHosts, parseTrustProxy } from "../src/config.js";
import { chooseMailer, SmtpMailer } from "../src/mailer.js";
import { LocalProcessProvisioner } from "../src/provisioner.js";
import { FileStore } from "../src/store.js";

const KEY = Buffer.alloc(32, 9);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "web-"));

describe("SMTP mailer", () => {
  it("sends through the transport and rejects header injection", async () => {
    const sent: any[] = [];
    const m = new SmtpMailer({ host: "h", port: 587, secure: false, from: "A <a@x.com>" }, { sendMail: async (o: any) => void sent.push(o), verify: async () => true } as any);
    await m.send("u@x.com", "Code", "123456");
    expect(sent[0]).toMatchObject({ from: "A <a@x.com>", to: "u@x.com", subject: "Code", text: "123456" });
    await expect(m.send("u@x.com\nbcc:evil@x.com", "s", "t")).rejects.toThrow();
  });
  it("production refuses to start without SMTP", () => {
    expect(() => chooseMailer({ production: true, allowConsoleMail: false, log: () => {} })).toThrow(/SMTP/);
    expect(chooseMailer({ production: false, allowConsoleMail: false, log: () => {} })).toBeTruthy();
  });
  it("config builds SMTP from env", () => {
    const c = loadConfig({ WEB_SECRET_KEY: KEY.toString("base64"), WEB_PUBLIC_URL: "https://a.example.com", WEB_SMTP_HOST: "smtp.x.com", WEB_SMTP_PORT: "465", WEB_SMTP_USER: "u", WEB_SMTP_PASS: "p" } as never, () => KEY);
    expect(c.smtp).toMatchObject({ host: "smtp.x.com", secure: true, user: "u", from: "Orion AI <no-reply@a.example.com>" });
  });
});

describe("file store", () => {
  it("keeps accounts across a restart and drops expired sessions", async () => {
    const dir = tmp();
    const a = await FileStore.open(dir);
    await a.createUser({ id: "u1", email: "a@x.com", name: "A", passHash: "h", verified: true, createdAt: "2026-01-01" });
    await a.putSession({ id: "s1", userId: "u1", csrf: "c", createdAt: "x", expiresAt: "2099-01-01T00:00:00Z" });
    await a.putSession({ id: "s2", userId: "u1", csrf: "c", createdAt: "x", expiresAt: "2000-01-01T00:00:00Z" });
    await a.updateUser("u1", { agents: [{ id: "g", name: "n", url: "u", tokenSealed: "t", secretHash: "H", kind: "local", createdAt: "x" }] });
    await a.close();
    expect((fs.statSync(path.join(dir, "web-store.json")).mode & 0o777)).toBe(0o600);
    const b = await FileStore.open(dir);
    expect((await b.userByEmail("a@x.com"))?.id).toBe("u1");
    expect(await b.getSession("s1")).toBeTruthy();
    expect(await b.getSession("s2")).toBeUndefined();
    expect((await b.userBySecretHash("H"))?.id).toBe("u1");
    await b.deleteUser("u1");
    await b.close();
    expect(await (await FileStore.open(dir)).userByEmail("a@x.com")).toBeUndefined();
  });
  it("refuses to overwrite a corrupt file", async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "web-store.json"), "{broken");
    await expect(FileStore.open(dir)).rejects.toThrow(/untouched/);
  });
});

describe("proxy and private host settings", () => {
  it("parses trust proxy", () => {
    expect(parseTrustProxy(undefined)).toEqual({ mode: "auto" });
    expect(parseTrustProxy("1")).toEqual({ mode: "hops", hops: 1 });
    expect(parseTrustProxy("cloudflare")).toEqual({ mode: "cloudflare" });
    expect(parseTrustProxy("off")).toEqual({ mode: "off" });
    expect(() => parseTrustProxy("x")).toThrow();
  });
  it("refuses the blanket private-agents switch and keeps the SSRF guard for everything unlisted", async () => {
    expect(() => parsePrivateAgentHosts("1")).toThrow(/exact hosts/);
    expect(() => parsePrivateAgentHosts("*")).toThrow();
    const allow = parsePrivateAgentHosts("agent.lan,10.0.0.0/24");
    const lookup = async (h: string) => (h === "agent.lan" ? ["10.5.5.5"] : h === "x.lan" ? ["10.0.0.7"] : h === "evil.example" ? ["10.9.9.9"] : ["1.1.1.1"]);
    expect((await checkAgentUrl("http://agent.lan:8080", allow, lookup)).ok).toBe(true);
    expect((await checkAgentUrl("http://10.0.0.5:8080", allow, lookup)).ok).toBe(true);
    expect((await checkAgentUrl("http://x.lan", allow, lookup)).ok).toBe(true);
    expect((await checkAgentUrl("http://10.0.1.5", allow, lookup)).ok).toBe(false);
    expect((await checkAgentUrl("https://evil.example", allow, lookup)).ok).toBe(false);
    expect((await checkAgentUrl("http://127.0.0.1", allow, lookup)).ok).toBe(false);
    expect((await checkAgentUrl("http://169.254.169.254", allow, lookup)).ok).toBe(false);
    expect(ipMatchesEntry("192.168.1.9", "192.168.1.0/24")).toBe(true);
    expect(ipMatchesEntry("192.168.2.9", "192.168.1.0/24")).toBe(false);
  });
});

describe("local provisioner", () => {
  it("starts an assistant with a private env, waits for it, and removes it with its data", async () => {
    const base = tmp();
    const entry = path.join(base, "main.js");
    fs.writeFileSync(entry, "");
    const spawned: any[] = [];
    const child: any = Object.assign(new (require("node:events").EventEmitter)(), { exitCode: null, kill() { child.exitCode = 0; child.emit("exit", 0); } });
    const p = new LocalProcessProvisioner({
      baseDir: base, secretKey: KEY, entry, model: "anthropic/claude-sonnet-5-5", anthropicApiKey: "sk-op",
      spawn: (cmd, args, opts) => { spawned.push({ cmd, args, opts }); return child; },
      freePort: async () => 45123,
      fetchImpl: (async () => new Response("{}", { status: 200 })) as any,
      sleep: async () => {},
    });
    process.env.WEB_SECRET_KEY_LEAK = "LEAK";
    const r = await p.create({ userId: "u1", agentId: "a1", name: "Mine", ownerName: "Omar", telegramBotToken: "123456789:" + "A".repeat(35) });
    expect(r.url).toBe("http://127.0.0.1:45123");
    expect(r.claimCode).toMatch(/^[A-Z2-9]{16}$/);
    const env = spawned[0].opts.env;
    expect(env).toMatchObject({ PORT: "45123", ORION_BIND: "127.0.0.1", ORION_CHAT_TOKEN: r.token, ORION_MODEL: "anthropic/claude-sonnet-5-5", ANTHROPIC_API_KEY: "sk-op" });
    expect(JSON.stringify(env)).not.toContain("LEAK");
    expect(p.owns(r.url)).toBe(true);
    const dir = path.join(base, "agents", "u1", "a1");
    expect(fs.existsSync(path.join(dir, "data"))).toBe(true);
    await p.remove("u1", "a1");
    expect(fs.existsSync(dir)).toBe(false);
    expect(p.owns(r.url)).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(base, "registry.json"), "utf8"))).toEqual([]);
    expect(() => (p as any).dirFor("../x", "a")).toThrow();
  });
  it("gives up and cleans up when the assistant never answers", async () => {
    const base = tmp();
    const entry = path.join(base, "main.js");
    fs.writeFileSync(entry, "");
    const child: any = Object.assign(new (require("node:events").EventEmitter)(), { exitCode: null, kill() { child.exitCode = 1; child.emit("exit", 1); } });
    const p = new LocalProcessProvisioner({ baseDir: base, secretKey: KEY, entry, spawn: () => child, freePort: async () => 45124, fetchImpl: (async () => { throw new Error("refused"); }) as any, sleep: async () => {}, readyMs: 0 });
    await expect(p.create({ userId: "u1", agentId: "a2", name: "x", ownerName: "o" })).rejects.toThrow(/did not start/);
    expect(fs.existsSync(path.join(base, "agents", "u1", "a2"))).toBe(false);
  });
});

describe("apps for assistants created from the site", () => {
  it("passes the Composio key and allows any app in router mode", async () => {
    const base = tmp();
    const entry = path.join(base, "main.js");
    fs.writeFileSync(entry, "");
    const spawned: any[] = [];
    const child: any = Object.assign(new (require("node:events").EventEmitter)(), { exitCode: null, kill() { child.emit("exit", 0); } });
    const p = new LocalProcessProvisioner({ baseDir: base, secretKey: KEY, entry, composioApiKey: "ck_demo", composioToolkits: "all", spawn: (_c, _a, o) => (spawned.push(o), child), freePort: async () => 45130, fetchImpl: (async () => new Response("{}")) as any, sleep: async () => {} });
    await p.create({ userId: "u1", agentId: "a1", name: "x", ownerName: "o" });
    expect(spawned[0].env).toMatchObject({ COMPOSIO_API_KEY: "ck_demo", COMPOSIO_TOOLKITS: "all", COMPOSIO_MODE: "router" });
  });
});

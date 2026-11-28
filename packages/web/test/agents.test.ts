import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createWebServer } from "../src/server.js";
import { MemoryStore } from "../src/store.js";

const KEY = Buffer.alloc(32, 5);
const PASS = "correct horse battery";

async function boot(opts: { erase: number }) {
  const store = new MemoryStore();
  const removed: string[] = [];
  const erased: string[] = [];
  const mails: string[] = [];
  const config = loadConfig({ WEB_SECRET_KEY: KEY.toString("base64"), WEB_PUBLIC_URL: "http://localhost", WEB_AGENTS_DIR: "/x", WEB_MAX_AGENTS_PER_USER: "2" } as never, () => KEY);
  const provisioner = {
    async create(i: any) { return { url: "http://127.0.0.1:4000", token: "tok-local", claimCode: "ABCDEFGH23456789" }; },
    async remove(u: string, a: string) { removed.push(`${u}/${a}`); },
    async restoreAll() {}, async stopAll() {}, owns: () => true,
  };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/owner/erase")) { erased.push(u); return new Response("{}", { status: opts.erase }); }
    if (u.endsWith("/owner/export")) return new Response(JSON.stringify({ memory: { durable: "likes tea" } }), { status: 200 });
    if (u.endsWith("/status")) return new Response("{}", { status: (init?.headers as any)?.["x-rafeeq-token"] === "tok-r" ? 200 : 401 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const server = createWebServer({ store, config, fetchImpl, provisioner: provisioner as any, lookup: async () => ["1.1.1.1"], mailer: { send: async (_t, _s, text) => void mails.push(text) } });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const jar = new Map<string, string>();
  const req = async (p: string, init: RequestInit = {}) => {
    const res = await fetch(base + p, { ...init, redirect: "manual", headers: { ...(init.headers as any), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv!.indexOf("="); jar.set(kv!.slice(0, i), decodeURIComponent(kv!.slice(i + 1))); }
    return res;
  };
  const csrf = async () => { await req("/signup"); return jar.get("sid") ? "" : jar.get("pcsrf")!; };
  const post = (p: string, body: Record<string, string>, c: string) => req(p, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...body, csrf: c }).toString() });
  let c = await csrf();
  await post("/signup", { email: "o@x.com", name: "Omar", password: PASS }, c);
  const code = /Your code is (\d{6})/.exec(mails[0]!)![1]!;
  await post("/verify", { code }, c);
  const session = await store.userByEmail("o@x.com");
  const sess = [...store.sessions.values()][0]!;
  return { store, req, post, csrf: sess.csrf, removed, erased, close: () => server.close(), user: session! };
}

describe("assistants created from the website", () => {
  it("creates, limits, switches, and deletes one with its data", async () => {
    const e = await boot({ erase: 200 });
    const made = await e.post("/app/agents/create", { name: "Work", telegram: "123456789:" + "A".repeat(35) }, e.csrf);
    expect(made.status).toBe(200);
    const html = await made.text();
    expect(html).toContain("/start ABCDEFGH23456789");
    let u = (await e.store.userById(e.user.id))!;
    expect(u.agents).toHaveLength(1);
    expect(u.agentUrl).toBe("http://127.0.0.1:4000");
    expect(JSON.stringify(u)).not.toContain("tok-local");
    expect((await e.post("/app/agents/create", { name: "Bad", telegram: "nope" }, e.csrf)).headers.get("location")).toContain("agent-bad-bot");
    await e.post("/app/agents/create", { name: "Two" }, e.csrf);
    expect((await e.post("/app/agents/create", { name: "Three" }, e.csrf)).headers.get("location")).toContain("agent-limit");
    u = (await e.store.userById(e.user.id))!;
    const first = u.agents![0]!;
    await e.post("/app/agents/switch", { id: first.id }, e.csrf);
    expect((await e.store.userById(e.user.id))!.activeAgentId).toBe(first.id);
    await e.post("/app/agents/remove", { id: first.id }, e.csrf);
    expect(e.removed).toEqual([`${e.user.id}/${first.id}`]);
    expect((await e.store.userById(e.user.id))!.agents).toHaveLength(1);
    e.close();
  });

  it("account deletion erases a remote assistant first and keeps the account if it cannot", async () => {
    const e = await boot({ erase: 500 });
    await e.post("/app/connection", { url: "https://agent.example.com", token: "tok-r" }, e.csrf);
    const exp = await (await e.req("/app/data/export")).json();
    expect(exp.assistants[0].data.memory.durable).toBe("likes tea");
    const bad = await e.post("/app/data/delete", { password: PASS, confirm: "DELETE" }, e.csrf);
    expect(bad.headers.get("location")).toContain("del-agent");
    expect(await e.store.userById(e.user.id)).toBeTruthy();
    const forced = await e.post("/app/data/delete", { password: PASS, confirm: "DELETE", force: "1" }, e.csrf);
    expect(forced.status).toBe(200);
    expect(await e.store.userById(e.user.id)).toBeUndefined();
    e.close();
  });
});

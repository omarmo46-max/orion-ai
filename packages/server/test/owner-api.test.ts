import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createOwnerApi } from "../src/owner-api.js";

function api(extra: Partial<Parameters<typeof createOwnerApi>[0]> = {}) {
  const skillsDir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-"));
  fs.mkdirSync(path.join(skillsDir, "dining"));
  fs.writeFileSync(path.join(skillsDir, "dining", "SKILL.md"), "---\nname: dining\ndescription: Book tables and\n  make restaurant calls.\n---\n# Dining\n");
  return createOwnerApi({
    config: { agent: { name: "Insty" }, owner: { name: "Omar", timezone: "Africa/Cairo", phones: ["+201001234567"], emails: ["omar@example.com"] } } as never,
    env: {},
    state: { readJson: (_n: string, f: unknown) => f as never, path: (...p: string[]) => path.join(skillsDir, ...p) },
    contacts: { all: () => [{ id: "c1", name: "Sam", tier: "friend", phones: ["+201112223333"], emails: ["sam@example.com"], telegramIds: ["1"], agentHandle: "@sam", notes: "secret note", updatedAt: "2026-11-01" }] } as never,
    approvals: { pending: () => [{ token: "abcdef123456SECRET", toolName: "phone_call", summary: "Call the clinic", createdAt: "x", expiresAt: "y" }] } as never,
    audit: { verify: () => ({ ok: true, entries: 3, unchained: 0, torn: 0 }), read: () => [{ at: "t1", kind: "spend", detail: { a: 1 } }, { at: "t2", kind: "outbound", detail: { b: 2 } }], spentTodayUsd: () => 12.5 } as never,
    scheduler: { list: () => [{ id: "s1", name: "Morning", cron: "0 8 * * *", tz: "Africa/Cairo", prompt: "Brief me", nextRunAt: "n" }] } as never,
    memory: { readDurable: () => "likes tea", preferencesDigest: () => "prefers arabic" } as never,
    keyring: { bundle: () => ({ fingerprint: "ab12" }), peer: (id: string) => (id === "sam" ? {} : undefined) },
    vaultConfigured: true,
    skillsDir,
    channels: { inkboxHandle: "insty", telegram: true, whatsapp: false },
    ...extra,
  });
}

describe("owner API (read-only state for the dashboard)", () => {
  it("masks phones and emails, hides notes tokens, reports pinned keys", async () => {
    const r = await api().handle("people", new URLSearchParams());
    const p = (r.body as any).people[0];
    expect(p.phones).toEqual(["••••3333"]);
    expect(p.emails[0]).toBe("s•••@example.com");
    expect(p.e2eePinned).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain("+201112223333");
  });
  it("never exposes a full approval token, and lists activity newest first with the chain check", async () => {
    const a = await api().handle("approvals", new URLSearchParams());
    expect(JSON.stringify(a.body)).not.toContain("SECRET");
    expect((a.body as any).pending[0].id).toBe("abcdef");
    const act = await api().handle("activity", new URLSearchParams("limit=5"));
    expect((act.body as any).entries[0].at).toBe("t2");
    expect((act.body as any).chain.ok).toBe(true);
  });
  it("reads skills, schedules, memory, channels, payments and security", async () => {
    const o = api();
    expect(((await o.handle("skills", new URLSearchParams())).body as any).skills[0]).toEqual({ name: "dining", description: "Book tables and make restaurant calls." });
    expect(((await o.handle("schedules", new URLSearchParams())).body as any).schedules[0].name).toBe("Morning");
    expect(((await o.handle("memory", new URLSearchParams())).body as any).durable).toBe("likes tea");
    const ch = (await o.handle("channels", new URLSearchParams())).body as any;
    expect(ch.telegram).toBe(true);
    expect(ch.ownerPhones).toEqual(["••••4567"]);
    const pay = (await o.handle("payments", new URLSearchParams())).body as any;
    expect(pay.spentTodayUsd).toBe(12.5);
    expect(pay.concierge.enabled).toBe(false);
    const sec = (await o.handle("security", new URLSearchParams())).body as any;
    expect(sec.e2eeFingerprint).toBe("ab12");
    expect(sec.vaultConfigured).toBe(true);
  });
  it("apps: not configured is explicit; connect links validate the toolkit name; unknown resources are 404", async () => {
    expect(((await api().handle("apps", new URLSearchParams())).body as any).configured).toBe(false);
    const withApps = api({ apps: { connectedToolkits: async () => [{ slug: "gmail", connected: true }], connectLink: async (t) => `https://connect.example/${t}`, toolkitSlugs: ["gmail", "github"] } });
    expect(((await withApps.handle("apps", new URLSearchParams())).body as any).toolkits).toHaveLength(1);
    expect((await withApps.handle("apps/connect", new URLSearchParams("toolkit=gmail"))).body).toEqual({ url: "https://connect.example/gmail" });
    expect((await withApps.handle("apps/connect", new URLSearchParams("toolkit=../etc"))).status).toBe(400);
    expect((await api().handle("nope", new URLSearchParams())).status).toBe(404);
  });
});

describe("owner API export and erase", () => {
  function withState() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "state-"));
    fs.mkdirSync(path.join(root, "memory", "journal"), { recursive: true });
    fs.mkdirSync(path.join(root, "secrets"), { recursive: true });
    fs.writeFileSync(path.join(root, "memory", "journal", "2026-11-01.md"), "went to the clinic");
    fs.writeFileSync(path.join(root, "secrets", "telegram.json"), '{"token":"TOPSECRET"}');
    fs.writeFileSync(path.join(root, "config.json"), "{}");
    const a = api({
      state: { readJson: (_n: string, f: unknown) => f as never, path: (...p: string[]) => path.join(root, ...p) },
    });
    return { root, a };
  }

  it("exports memory, journal, contacts and a file list, and never reads a secret out", async () => {
    const { a } = withState();
    const r = await a.handle("export", new URLSearchParams());
    const body = r.body as any;
    expect(r.status).toBe(200);
    expect(body.memory.durable).toBe("likes tea");
    expect(body.memory.journal[0].text).toBe("went to the clinic");
    expect(body.contacts[0].phones).toEqual(["+201112223333"]);
    const secret = body.files.find((f: any) => f.path === "secrets/telegram.json");
    expect(secret.content).toMatch(/withheld/);
    expect(JSON.stringify(body)).not.toContain("TOPSECRET");
  });

  it("erase needs the exact confirmation and then removes everything in the state folder", async () => {
    const { root, a } = withState();
    expect(a.erase("yes").status).toBe(400);
    expect(a.erase(undefined).status).toBe(400);
    expect(fs.existsSync(path.join(root, "memory"))).toBe(true);
    const out = a.erase("ERASE-ALL-MY-DATA");
    expect(out.status).toBe(200);
    expect(fs.readdirSync(root)).toEqual([]);
  });
});

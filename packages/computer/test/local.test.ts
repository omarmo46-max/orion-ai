import { describe, expect, it } from "vitest";
import { LocalBrowserBackend, detectComputer, findBrowser, toPlaywrightKey, type LocalPage } from "../src/index.js";

function fakePage() {
  const calls: string[] = [];
  const page: LocalPage = {
    async goto(url) {
      calls.push(`goto ${url}`);
    },
    url: () => "https://example.com/",
    title: async () => "Example",
    async screenshot(o) {
      calls.push(o?.clip ? `shot clip ${o.clip.width}x${o.clip.height}` : "shot");
      return Buffer.from("PNG");
    },
    async waitForTimeout(ms) {
      calls.push(`wait ${ms}`);
    },
    mouse: {
      async click(x, y, o) {
        calls.push(`click ${x},${y} ${o?.button ?? "left"} x${o?.clickCount ?? 1}`);
      },
      async move(x, y) {
        calls.push(`move ${x},${y}`);
      },
      async down() {
        calls.push("mdown");
      },
      async up() {
        calls.push("mup");
      },
      async wheel(dx, dy) {
        calls.push(`wheel ${dx},${dy}`);
      },
    },
    keyboard: {
      async type(t) {
        calls.push(`type ${t}`);
      },
      async press(k) {
        calls.push(`press ${k}`);
      },
      async down(k) {
        calls.push(`kdown ${k}`);
      },
      async up(k) {
        calls.push(`kup ${k}`);
      },
    },
  };
  return { page, calls };
}

async function toolsFor(page: LocalPage) {
  let launches = 0;
  const backend = new LocalBrowserBackend({
    launcher: async () => {
      launches++;
      return { page, close: async () => {} };
    },
  });
  const tools = await backend.tools();
  const by = (name: string) => tools.find((t) => t.spec.name === name)!;
  return { backend, by, launches: () => launches };
}

const ctx = { principal: { kind: "owner", id: "owner", tier: "owner", displayName: "Maria" }, conversationKey: "chat:test", channel: "chat", now: () => new Date() } as any;
const run = async (tool: any, args: unknown) => {
  const r = await tool.spec.execute(args, ctx);
  return typeof r === "string" ? { content: [{ type: "text", text: r }], isError: false } : { isError: false, ...r };
};
const text = (r: any) => r.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");

describe("LocalBrowserBackend", () => {
  it("does not start a browser until a tool is used", async () => {
    const { page } = fakePage();
    const { launches } = await toolsFor(page);
    expect(launches()).toBe(0);
  });

  it("clicks, types and returns a screenshot", async () => {
    const { page, calls } = fakePage();
    const { by, launches } = await toolsFor(page);
    const r = await run(by("computer"), { action: "left_click", coordinate: [100, 200] });
    expect(r.isError).toBe(false);
    expect(r.content.some((c: any) => c.type === "image")).toBe(true);
    expect(calls).toContain("click 100,200 left x1");
    await run(by("computer"), { action: "type", text: "hello" });
    expect(calls).toContain("type hello");
    expect(launches()).toBe(1);
  });

  it("holds modifiers around a click and releases them", async () => {
    const { page, calls } = fakePage();
    const { by } = await toolsFor(page);
    await run(by("computer"), { action: "left_click", coordinate: [5, 5], modifier: "ctrl+shift" });
    const i = calls.findIndex((c) => c.startsWith("click"));
    expect(calls.slice(0, i)).toEqual(["kdown Control", "kdown Shift"]);
    expect(calls.slice(i + 1, i + 3)).toEqual(["kup Shift", "kup Control"]);
  });

  it("maps xdotool key names", () => {
    expect(toPlaywrightKey("Return")).toBe("Enter");
    expect(toPlaywrightKey("ctrl+shift+t")).toBe("Control+Shift+t");
    expect(toPlaywrightKey("super+l")).toBe("Meta+l");
    expect(toPlaywrightKey("f5")).toBe("F5");
  });

  it("rejects coordinates outside the frame and unknown actions", async () => {
    const { page } = fakePage();
    const { by } = await toolsFor(page);
    const out = await run(by("computer"), { action: "left_click", coordinate: [5000, 5] });
    expect(out.isError).toBe(true);
    expect(text(out)).toMatch(/outside/);
    const bad = await run(by("computer"), { action: "teleport" });
    expect(bad.isError).toBe(true);
  });

  it("scrolls in the asked direction", async () => {
    const { page, calls } = fakePage();
    const { by } = await toolsFor(page);
    await run(by("computer"), { action: "scroll", coordinate: [10, 10], scroll_direction: "up", scroll_amount: 2 });
    expect(calls).toContain("wheel 0,-200");
  });

  it("zoom crops the region", async () => {
    const { page, calls } = fakePage();
    const { by } = await toolsFor(page);
    const r = await run(by("computer"), { action: "zoom", region: [0, 0, 300, 200] });
    expect(r.isError).toBe(false);
    expect(calls).toContain("shot clip 300x200");
  });

  it("batch stops at the first failure", async () => {
    const { page, calls } = fakePage();
    const { by } = await toolsFor(page);
    const r = await run(by("computer_batch"), { actions: [{ action: "left_click", coordinate: [1, 1] }, { action: "teleport" }, { action: "left_click", coordinate: [2, 2] }] });
    expect(r.isError).toBe(true);
    expect(calls.filter((c) => c.startsWith("click"))).toEqual(["click 1,1 left x1"]);
    expect(text(r)).toMatch(/not executed/);
  });

  it("browser_open refuses private addresses and opens public ones", async () => {
    const { page, calls } = fakePage();
    const { by } = await toolsFor(page);
    for (const u of ["http://127.0.0.1:8080/", "http://169.254.169.254/latest/meta-data", "http://localhost/x", "file:///etc/passwd", "http://192.168.1.1/"]) {
      const r = await run(by("browser_open"), { url: u });
      expect(r.isError, u).toBe(true);
    }
    expect(calls.some((c) => c.startsWith("goto"))).toBe(false);
    const ok = await run(by("browser_open"), { url: "https://1.1.1.1/" });
    expect(ok.isError).toBe(false);
    expect(calls).toContain("goto https://1.1.1.1/");
  });

  it("a launch failure becomes a readable tool error, and a later call retries", async () => {
    const { page } = fakePage();
    let n = 0;
    const backend = new LocalBrowserBackend({
      launcher: async () => {
        if (++n === 1) throw new Error("No Chromium or Chrome found");
        return { page, close: async () => {} };
      },
    });
    const tool = (await backend.tools()).find((t) => t.spec.name === "computer")!;
    const first = await run(tool, { action: "screenshot" });
    expect(first.isError).toBe(true);
    expect(text(first)).toMatch(/No Chromium/);
    expect((await run(tool, { action: "screenshot" })).isError).toBe(false);
  });

  it("takeover tools say plainly there is no live handover", async () => {
    const { page } = fakePage();
    const { by } = await toolsFor(page);
    const r = await run(by("request_takeover"), { reason: "Log in to the bank" });
    expect(text(r)).toMatch(/no live desktop/i);
  });
});

describe("detectComputer with the local browser", () => {
  const nothing = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;

  it("auto falls back to the local browser when a browser exists and the server allows it", async () => {
    const b = await detectComputer({ mode: "auto", fetchImpl: nothing, localDir: "/tmp/x", browserExists: (p) => p === "/usr/bin/chromium" });
    expect(b?.kind).toBe("local");
  });
  it("auto stays off without a profile folder, or without a browser", async () => {
    expect(await detectComputer({ mode: "auto", fetchImpl: nothing, browserExists: () => true })).toBeUndefined();
    expect(await detectComputer({ mode: "auto", fetchImpl: nothing, localDir: "/tmp/x", browserExists: () => false })).toBeUndefined();
  });
  it("Maritime still wins over local when a key exists", async () => {
    const b = await detectComputer({ mode: "auto", fetchImpl: nothing, localDir: "/tmp/x", maritimeApiKey: "mk", browserExists: () => true });
    expect(b?.kind).toBe("maritime");
  });
  it("mode local works on its own", async () => {
    const b = await detectComputer({ mode: "local", localDir: "/tmp/x" });
    expect(b?.kind).toBe("local");
    await expect(detectComputer({ mode: "local" })).rejects.toThrow(/profile folder/);
  });
  it("findBrowser honours an explicit path only", () => {
    expect(findBrowser("/opt/chrome", (p) => p === "/opt/chrome")).toBe("/opt/chrome");
    expect(findBrowser("/opt/missing", () => false)).toBeUndefined();
  });
});

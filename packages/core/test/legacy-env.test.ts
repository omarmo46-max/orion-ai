import { describe, expect, it } from "vitest";
import { applyLegacyEnv } from "../src/legacy-env.js";

describe("applyLegacyEnv", () => {
  it("copies old INSTINCT_ names to RAFEEQ_ when the new name is unset", () => {
    const env: NodeJS.ProcessEnv = { INSTINCT_MODEL: "anthropic/claude-sonnet-5-5", INSTINCT_CHAT_TOKEN: "t" };
    expect(applyLegacyEnv(env).sort()).toEqual(["INSTINCT_CHAT_TOKEN", "INSTINCT_MODEL"]);
    expect(env.RAFEEQ_MODEL).toBe("anthropic/claude-sonnet-5-5");
    expect(env.RAFEEQ_CHAT_TOKEN).toBe("t");
  });
  it("never overrides a value set under the new name", () => {
    const env: NodeJS.ProcessEnv = { INSTINCT_MODEL: "old", RAFEEQ_MODEL: "new" };
    expect(applyLegacyEnv(env)).toEqual([]);
    expect(env.RAFEEQ_MODEL).toBe("new");
  });
  it("also maps the ORION_ names used before the second rename", () => {
    const env: NodeJS.ProcessEnv = { ORION_MODEL: "m", ORION_CHAT_TOKEN: "t", RAFEEQ_CHAT_TOKEN: "new" };
    expect(applyLegacyEnv(env)).toEqual(["ORION_MODEL"]);
    expect(env.RAFEEQ_MODEL).toBe("m");
    expect(env.RAFEEQ_CHAT_TOKEN).toBe("new");
  });
  it("leaves unrelated variables alone", () => {
    const env: NodeJS.ProcessEnv = { PORT: "8080" };
    expect(applyLegacyEnv(env)).toEqual([]);
    expect(env).toEqual({ PORT: "8080" });
  });
});

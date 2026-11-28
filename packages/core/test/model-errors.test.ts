import { describe, expect, it } from "vitest";
import { classifyModelError, scrubSecrets } from "../src/model-errors.js";

describe("classifyModelError", () => {
  it("names a rejected key", () => {
    for (const m of ['401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', "Incorrect API key provided", "403 permission denied"]) {
      const i = classifyModelError(m);
      expect(i.kind).toBe("auth");
      expect(i.needsFix).toBe(true);
    }
  });
  it("names an unknown model", () => {
    expect(classifyModelError('404 {"error":{"type":"not_found_error","message":"model: claude-x"}}').kind).toBe("model_not_found");
    expect(classifyModelError("The model `foo` does not exist").kind).toBe("model_not_found");
  });
  it("names a spent balance", () => {
    expect(classifyModelError("Your credit balance is too low to access the API").kind).toBe("quota");
    expect(classifyModelError("402 Payment Required").needsFix).toBe(true);
  });
  it("keeps temporary problems retryable", () => {
    expect(classifyModelError("429 rate limit").needsFix).toBe(false);
    expect(classifyModelError("529 overloaded").kind).toBe("overloaded");
    expect(classifyModelError("fetch failed ECONNRESET").kind).toBe("network");
  });
  it("returns other for the unknown", () => {
    expect(classifyModelError("something odd").kind).toBe("other");
  });
});

describe("scrubSecrets", () => {
  it("hides keys and bearer tokens", () => {
    const out = scrubSecrets("bad key sk-ant-abcdefghijklmnop and Bearer abcdefghijkl123 and api_key=ZZZZZZZZZZZZ");
    expect(out).not.toMatch(/abcdefghijklmnop|abcdefghijkl123|ZZZZZZZZZZZZ/);
  });
});

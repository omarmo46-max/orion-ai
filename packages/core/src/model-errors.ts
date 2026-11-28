/**
 * Turns a raw provider error into something the owner can act on.
 *
 * The full text always goes to the audit log and the server log. The owner gets a short, honest
 * line that names the real cause when we can tell what it is (a wrong key, a model name the
 * provider does not know, a spent balance), instead of a bare "Hit a snag".
 */
export type ModelErrorKind = "auth" | "model_not_found" | "quota" | "rate_limit" | "overloaded" | "network" | "context" | "other";

export interface ModelErrorInfo {
  kind: ModelErrorKind;
  /** One line for the owner. No secrets, no JSON. */
  ownerText: string;
  /** True when retrying the same request later cannot help until someone changes the setup. */
  needsFix: boolean;
}

const rules: Array<{ kind: ModelErrorKind; test: RegExp; text: string; needsFix: boolean }> = [
  {
    kind: "auth",
    test: /\b(401|403)\b|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|authentication[ _-]?(error|failed)|unauthori[sz]ed|permission[ _-]?denied|api key (not valid|expired|revoked)/i,
    text: "my AI model key was rejected (wrong, expired or revoked). The owner needs to check the model API key in the settings",
    needsFix: true,
  },
  {
    kind: "model_not_found",
    test: /model[^.\n]{0,60}(not[ _-]?found|does not exist|is not available|unavailable|deprecated|retired)|not_found_error|no such model|unknown model/i,
    text: "the AI model I am set to use is not available from the provider. The owner needs to pick another model (RAFEEQ_MODEL)",
    needsFix: true,
  },
  {
    kind: "quota",
    test: /insufficient[ _-]?(quota|funds|balance|credit)|credit balance|billing|payment required|\b402\b|quota (exceeded|exhausted)|exceeded your current quota/i,
    text: "the AI provider says the account is out of credit or over its quota. The owner needs to top it up",
    needsFix: true,
  },
  {
    kind: "rate_limit",
    test: /rate[ _-]?limit|too many requests|\b429\b/i,
    text: "the AI provider is rate limiting me right now",
    needsFix: false,
  },
  {
    kind: "overloaded",
    test: /overloaded|\b(500|502|503|504|529)\b|upstream|temporarily unavailable|service unavailable/i,
    text: "the AI provider is overloaded or down at the moment",
    needsFix: false,
  },
  {
    kind: "network",
    test: /ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up|timed out/i,
    text: "I could not reach the AI provider (network problem)",
    needsFix: false,
  },
  {
    kind: "context",
    test: /context (length|window)|too many tokens|prompt is too long|maximum context/i,
    text: "this conversation got too long for the model. Say /new to start a fresh one",
    needsFix: false,
  },
];

export function classifyModelError(message: string): ModelErrorInfo {
  for (const r of rules) if (r.test.test(message)) return { kind: r.kind, ownerText: r.text, needsFix: r.needsFix };
  return { kind: "other", ownerText: "", needsFix: false };
}

/** Remove anything that looks like a key before text reaches a log line or a chat. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "$1-***")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{10,}/g, "github_pat_***")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 ***")
    .replace(/\b(api[_-]?key|token|secret)(["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{8,}/gi, "$1$2***");
}

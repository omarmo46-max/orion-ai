export type TrustProxy = { mode: "off" } | { mode: "auto" } | { mode: "hops"; hops: number } | { mode: "cloudflare" };

export interface SmtpConfig {
  /** A full URL (smtps://user:pass@host:465) or the parts below. */
  url?: string;
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export interface WebConfig {
  port: number;
  publicUrl: string;
  brand: string;
  mongoUri?: string;
  mongoDb: string;
  /** Folder for the built-in file store when there is no MongoDB. */
  dataDir?: string;
  /** 32 random bytes, base64. Encrypts API keys and agent tokens at rest. */
  secretKey: Buffer;
  /**
   * Private-network addresses the dashboard may call, one by one: hostnames, IPs or IPv4 CIDRs
   * (WEB_ALLOW_PRIVATE_AGENTS=agent.lan,10.0.0.5,192.168.1.0/24). Everything else stays blocked,
   * so a typed address still cannot reach the rest of the network.
   */
  privateAgentHosts: string[];
  trustProxy: TrustProxy;
  secureCookies: boolean;
  smtp?: SmtpConfig;
  /** WEB_ALLOW_CONSOLE_MAIL=1: allow codes in the log in production (a private test only). */
  allowConsoleMail: boolean;
  /** Folder where assistants created from the dashboard keep their data. Unset: creating from the dashboard is off. */
  agentsDir?: string;
  maxAgentsPerUser: number;
  contactEmail?: string;
  governingLaw?: string;
  /** Settings every assistant created from the dashboard starts with. */
  agentDefaults: { model?: string; anthropicApiKey?: string; entry?: string; composioApiKey?: string; composioToolkits: string };
}

const truthy = (v: string | undefined) => v !== undefined && /^(1|true|yes)$/i.test(v.trim());

export function parseTrustProxy(raw: string | undefined): TrustProxy {
  const v = raw?.trim().toLowerCase();
  if (!v || v === "auto") return { mode: "auto" };
  if (v === "0" || v === "false" || v === "off" || v === "no") return { mode: "off" };
  if (v === "1" || v === "true" || v === "yes") return { mode: "hops", hops: 1 };
  if (v === "cloudflare") return { mode: "cloudflare" };
  if (/^[1-9]\d?$/.test(v)) return { mode: "hops", hops: Number(v) };
  throw new Error("WEB_TRUST_PROXY must be auto, off, cloudflare, 1 or a number of proxy hops");
}

export function parsePrivateAgentHosts(raw: string | undefined): string[] {
  const v = raw?.trim();
  if (!v) return [];
  if (/^(1|true|yes)$/i.test(v)) {
    throw new Error(
      "WEB_ALLOW_PRIVATE_AGENTS=1 would switch off the protection against reaching private networks. " +
        "List the exact hosts instead, for example WEB_ALLOW_PRIVATE_AGENTS=agent.lan,10.0.0.5,192.168.1.0/24",
    );
  }
  if (/^(0|false|no)$/i.test(v)) return [];
  return v
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => {
      if (s === "*" || s === "0.0.0.0/0" || s === "::/0") throw new Error("WEB_ALLOW_PRIVATE_AGENTS cannot allow every address; list the hosts you trust");
      if (!/^[a-z0-9.:\-/\[\]]+$/.test(s)) throw new Error(`WEB_ALLOW_PRIVATE_AGENTS: "${s}" is not a host, an IP or a CIDR`);
      return s;
    });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, randomKey: () => Buffer): WebConfig {
  const publicUrl = (env.WEB_PUBLIC_URL?.trim() || `http://127.0.0.1:${env.WEB_PORT?.trim() || "8090"}`).replace(/\/+$/, "");
  const raw = env.WEB_SECRET_KEY?.trim();
  let secretKey: Buffer;
  if (raw) {
    secretKey = Buffer.from(raw, "base64");
    if (secretKey.length !== 32) throw new Error("WEB_SECRET_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32)");
  } else if (env.NODE_ENV === "production") {
    throw new Error("WEB_SECRET_KEY is required in production");
  } else {
    secretKey = randomKey();
  }

  const smtpUrl = env.WEB_SMTP_URL?.trim();
  const smtpHost = env.WEB_SMTP_HOST?.trim();
  const brand = env.WEB_BRAND?.trim() || "Orion AI";
  let smtp: SmtpConfig | undefined;
  if (smtpUrl || smtpHost) {
    const port = Number(env.WEB_SMTP_PORT?.trim() || 587);
    const from = env.WEB_MAIL_FROM?.trim() || `${brand} <no-reply@${new URL(publicUrl).hostname}>`;
    smtp = {
      ...(smtpUrl ? { url: smtpUrl } : {}),
      ...(smtpHost ? { host: smtpHost } : {}),
      port,
      secure: env.WEB_SMTP_SECURE ? truthy(env.WEB_SMTP_SECURE) : port === 465,
      ...(env.WEB_SMTP_USER?.trim() ? { user: env.WEB_SMTP_USER.trim() } : {}),
      ...(env.WEB_SMTP_PASS ? { pass: env.WEB_SMTP_PASS } : {}),
      from,
    };
  }

  const agentModel = env.WEB_AGENT_MODEL?.trim();
  const agentKey = env.WEB_AGENT_ANTHROPIC_API_KEY?.trim();
  const agentEntry = env.WEB_AGENT_ENTRY?.trim();
  return {
    port: Number(env.WEB_PORT?.trim() || env.PORT?.trim() || 8090),
    publicUrl,
    brand,
    ...(env.WEB_MONGODB_URI?.trim() ? { mongoUri: env.WEB_MONGODB_URI.trim() } : {}),
    mongoDb: env.WEB_MONGODB_DB?.trim() || "orion_web",
    ...(env.WEB_DATA_DIR?.trim() ? { dataDir: env.WEB_DATA_DIR.trim() } : {}),
    secretKey,
    privateAgentHosts: parsePrivateAgentHosts(env.WEB_ALLOW_PRIVATE_AGENTS),
    trustProxy: parseTrustProxy(env.WEB_TRUST_PROXY),
    secureCookies: publicUrl.startsWith("https://"),
    ...(smtp ? { smtp } : {}),
    allowConsoleMail: truthy(env.WEB_ALLOW_CONSOLE_MAIL),
    ...(env.WEB_AGENTS_DIR?.trim() ? { agentsDir: env.WEB_AGENTS_DIR.trim() } : {}),
    ...(env.WEB_CONTACT_EMAIL?.trim() ? { contactEmail: env.WEB_CONTACT_EMAIL.trim() } : {}),
    ...(env.WEB_GOVERNING_LAW?.trim() ? { governingLaw: env.WEB_GOVERNING_LAW.trim() } : {}),
    maxAgentsPerUser: Math.max(1, Math.min(20, Number(env.WEB_MAX_AGENTS_PER_USER?.trim() || 3) || 3)),
    agentDefaults: { composioToolkits: env.WEB_AGENT_COMPOSIO_TOOLKITS?.trim() || "all", ...(env.WEB_AGENT_COMPOSIO_API_KEY?.trim() ? { composioApiKey: env.WEB_AGENT_COMPOSIO_API_KEY.trim() } : {}), ...(agentModel ? { model: agentModel } : {}), ...(agentKey ? { anthropicApiKey: agentKey } : {}), ...(agentEntry ? { entry: agentEntry } : {}) },
  };
}

/**
 * Shared types for Rafeeq AI. Every package builds against these.
 * Keep this file dependency-free (no runtime imports).
 */

// ---------------------------------------------------------------------------
// Principals and trust
// ---------------------------------------------------------------------------

/** Who is talking to the agent. Resolved before the model sees a message. */
/** `group` is a shared audience (a Telegram group the owner allowed): siloed, with its own small permission set instead of a tier. */
export type PrincipalKind = "owner" | "contact" | "agent" | "stranger" | "group";

/** Trust tiers, highest first. See docs/PERMISSIONS.md. */
export type Tier = "owner" | "staff" | "partner" | "family" | "friend" | "contact" | "stranger";

export const TIER_ORDER: readonly Tier[] = ["owner", "staff", "partner", "family", "friend", "contact", "stranger"];

export interface Principal {
  kind: PrincipalKind;
  /** Stable id: `owner`, `contact:<contactId>`, `agent:<handle>`, `stranger:<channel>:<address>` */
  id: string;
  tier: Tier;
  displayName: string;
  /** Channel addresses we know for this principal. */
  phone?: string;
  email?: string;
  /** Inkbox agent handle when the principal is (or acts through) an agent. */
  agentHandle?: string;
  /** Contact id in contacts.json when known. */
  contactId?: string;
  /** For `agent` principals: the human the agent acts for, when known. */
  onBehalfOf?: { displayName: string; contactId?: string };
  /**
   * Set when a higher-trust principal speaks in a shared thread (an iMessage group) and
   * therefore acts at a lower tier than its own, because every reply is visible to all.
   */
  cappedFrom?: Tier;
}

/** Capability strings. The table of defaults lives in policy.ts. */
export type Capability =
  | "converse"
  | "owner.relay"
  | "owner.profile.public"
  | "owner.profile.preferences"
  | "owner.location.exact"
  | "owner.location.approx"
  | "calendar.freebusy"
  | "calendar.read"
  | "calendar.write"
  | "email.read"
  | "email.send"
  | "contacts.read"
  | "plans.propose"
  | "plans.commit"
  | "purchase"
  | "travel.book"
  | "computer.use"
  | "files.read"
  | "files.write"
  | "memory.write"
  | "network.ask"
  | "network.invite"
  | "trust.manage"
  | "schedule.manage"
  | "web.read"
  | "apps.use"
  | "phone.call"
  | "phone.concierge"
  | "group.notes";

/** What a tier gets for a capability by default. */
export type Permission = "yes" | "ask" | "limit" | "no" | "intro" | "partial";

export interface Grant {
  id: string;
  /** Principal id the grant applies to (e.g. `contact:sam`). */
  to: string;
  capabilities: Capability[];
  scope?: {
    purpose?: string;
    window?: { from: string; to: string };
    maxUsd?: number;
    [k: string]: unknown;
  };
  /** ISO timestamp. */
  expiresAt?: string;
  note?: string;
  createdAt: string;
}

export interface SpendPolicy {
  perActionUsd: number;
  perDayUsd: number;
  askAbove: number;
  neverWithoutAsk: string[];
  allowedMerchants: string[];
  blockedMerchants: string[];
}

export interface Policy {
  version: 1;
  /** Overrides of the default tier table: tier -> capability -> permission. */
  tiers: Partial<Record<Tier, Partial<Record<Capability, Permission>>>>;
  grants: Grant[];
  spend: SpendPolicy;
  strangerLimits: { conversationsPerDay: number; messagesPerConversation: number };
}

export type PolicyDecision =
  | { outcome: "allow"; reason: string; viaGrant?: string }
  | { outcome: "ask"; reason: string; approvalPrompt: string }
  | { outcome: "deny"; reason: string };

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export interface Contact {
  id: string;
  name: string;
  tier: Tier;
  phones: string[];
  emails: string[];
  /** Telegram user ids (numeric strings) of this person. A contact reached on Telegram is capped at partner, like phone and email. */
  telegramIds?: string[];
  /** Inkbox handle of this person's agent, if they have one. */
  agentHandle?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Channels and events
// ---------------------------------------------------------------------------

/** A file to deliver as an attachment on a channel that takes uploads (Telegram, WhatsApp). */
export interface OutboundFile {
  /** Reply in this thread when set (`telegram:<chat id>`, `whatsapp:<jid>`). */
  conversationKey?: string;
  /** Otherwise: a Telegram user id or a phone number, whichever the channel addresses by. */
  to?: string;
  filename: string;
  contentType: string;
  content: Buffer;
  /** Text shown with the file. */
  caption?: string;
}

export interface FileOutbox {
  sendFile(file: OutboundFile): Promise<void>;
}

export type Channel = "imessage" | "sms" | "whatsapp" | "telegram" | "email" | "a2a" | "chat" | "scheduled" | "system";

/** A normalized inbound event, whatever the source. */
export interface InboundMessage {
  /** Stable id for dedupe (webhook event id, or generated). */
  id: string;
  channel: Channel;
  /** Conversation key, e.g. `imessage:<conversation_id>`. */
  conversationKey: string;
  /** Raw sender address: E.164, email, agent handle, or `owner` for dashboard chat. */
  from: string;
  text: string;
  attachments?: Array<{ url?: string; path?: string; mimeType?: string; name?: string }>;
  /** Channel-specific ids needed to reply (Inkbox conversation id, message id, A2A task id, ...). */
  replyRef: Record<string, string | undefined>;
  /** For A2A: the structured OIP part if present. */
  data?: Record<string, unknown>;
  receivedAt: string;
  /** Source as Maritime reports it: front_door, cli, telegram, webhook, scheduled. */
  source?: string;
  /** Any extra metadata from the channel. */
  meta?: Record<string, unknown>;
}

export interface OutboundMessage {
  channel: Exclude<Channel, "scheduled" | "system">;
  /** Reply in a conversation (preferred) or start a new one. */
  conversationKey?: string;
  to?: string | string[];
  text: string;
  mediaUrls?: string[];
  replyToMessageId?: string;
  /** iMessage expressive effect. */
  sendStyle?: string;
  /** For A2A replies. */
  a2a?: { taskId: string; intent: "progress" | "complete" | "ask_caller" | "fail"; data?: Record<string, unknown> };
  /**
   * The inbound message's replyRef, copied by the runtime so a channel adapter can thread
   * an email reply (Message-ID, subject, mailbox) or address an A2A task (taskId, contextId).
   */
  replyRef?: Record<string, string | undefined>;
}

/** The envelope the gateway wraps Inkbox events in when relaying through Maritime /chat. */
export const EVENT_ENVELOPE_PREFIX = "@@rafeeq-event@@";

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

export interface ScheduleEntry {
  id: string;
  name?: string;
  enabled: boolean;
  /** 5-field cron in `tz`, or omit and use `nextRunAt` for one-shot. */
  cron?: string;
  tz?: string;
  /** ISO timestamp of the next occurrence; recomputed after each run. */
  nextRunAt?: string;
  /** Prompt delivered to the owner conversation when the job fires. */
  prompt: string;
  /**
   * A runtime-owned job that runs code instead of a prompt (for example "triggers.scan").
   * Only the runtime sets it; the schedule tools cannot. The prompt is then a label.
   */
  task?: string;
  /** Hold this job while the owner is asleep (by learned habit) and fire it at wake. */
  waitForWake?: boolean;
  createdAt: string;
  lastRunAt?: string;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type AuditKind =
  | "inbound"
  | "outbound"
  | "tool_call"
  | "tool_result"
  | "policy"
  | "approval"
  | "spend"
  | "schedule"
  | "trigger"
  | "security"
  | "error";

export interface AuditEntry {
  at: string;
  kind: AuditKind;
  conversationKey?: string;
  principal?: string;
  detail: Record<string, unknown>;
  /** Hash of the entry before this one, and of this one: a changed or removed line breaks the chain. */
  prev?: string;
  hash?: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface OwnerProfile {
  name: string;
  phones: string[];
  emails: string[];
  /** Telegram user ids (numeric strings). Telegram signs every message with the sender's id, so an id here is the owner. */
  telegramIds?: string[];
  timezone: string;
  /** "auto" (default), "ar" or "en": the language for text the agent starts itself and for runtime messages. Replies mirror the person's own language either way. */
  language?: string;
  /** A locale such as "ar-EG" (Egyptian), "ar-SA" (Gulf), "ar-LB" (Levantine) or "ar-MA" (Maghrebi): the default Arabic dialect. */
  locale?: string;
  city?: string;
  /** Free-form facts the owner wants the agent to know, shown to the owner only. */
  about?: string;
  /**
   * The agent was handed out before its owner's phone was known (a signup form
   * that asked only for a name). While `phones` is empty, the first person who
   * texts it 1:1 on iMessage or SMS a message containing `claimCode` becomes the
   * owner, and this flag and the code are cleared. Without a valid `claimCode`
   * nobody can claim (fail closed).
   */
  claimOnFirstContact?: boolean;
  /** One-time code the front door gives only to the person who signed up. See owner-claim.ts. */
  claimCode?: string;
  /** ISO time after which `claimCode` no longer works. Optional. */
  claimExpiresAt?: string;
}

export interface AllowedGroup {
  /** `telegram:<chat id>` (group ids are negative). */
  key: string;
  title?: string;
  allowedAt: string;
}

/** Proactive triggers (B1): the agent watches mail and calendar and texts the owner first. Off by default. */
export interface TriggersConfig {
  enabled: boolean;
  /** Minutes between scans (5 to 240). */
  intervalMinutes: number;
  /** Quiet hours in the owner's time zone, "HH:MM". Only urgent alerts go out inside them. */
  quietFrom: string;
  quietTo: string;
  /** How far ahead an unanswered invite counts (hours). */
  inviteHorizonHours: number;
  /** How far ahead flights are watched (days). */
  flightHorizonDays: number;
  /** An unanswered invite gets a second, closer reminder this many hours before it starts. */
  inviteSoonHours: number;
  /** A travel alert is urgent, and goes out even in quiet hours, when departure is within this many hours. */
  urgentFlightHours: number;
  /** A travel time change smaller than this many minutes is ignored (all-day trips: any date change counts). */
  flightChangeMinutes: number;
  /** Most alerts sent in one scan; the rest wait for the next. */
  maxPerRun: number;
}

export interface RafeeqConfig {
  version: 1;
  owner: OwnerProfile;
  agent: { name: string; handle?: string; persona?: string; /** Inkbox Voice AI voice id for phone calls. INKBOX_VOICE overrides it. */ voice?: string };
  model: { primary: string; fallback?: string; cheap?: string; thinking?: "off" | "minimal" | "low" | "medium" | "high" };
  computer: { mode: "auto" | "desktopd" | "maritime" | "local" | "none"; desktopdUrl?: string; maritimeMcpUrl?: string };
  apps: { enabled: boolean; toolkits: string[] };
  /** Groups the owner allowed the agent to answer in. Anything else stays silent. */
  groups?: { allow: AllowedGroup[] };
  /** Proactive triggers. Missing means off. See `resolveTriggers`. */
  triggers?: Partial<TriggersConfig>;
  features: {
    typingIndicators: boolean;
    tapbacks: boolean;
    journal: boolean;
    /** Text a one-line "on it" on iMessage/SMS when a reply passes the budget, instead of silence until it is done. */
    ackSlowReplies?: boolean;
  };
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

export interface Approval {
  token: string;
  conversationKey: string;
  requestedBy: string;
  summary: string;
  capability: Capability;
  amountUsd?: number;
  /** The tool the approval was raised for, when the policy guard raised it. */
  toolName?: string;
  /** Stable hash of the normalized tool arguments, so an approval covers one exact call. */
  argsHash?: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | "approved" | "denied" | "expired";
}

// ---------------------------------------------------------------------------
// Tool metadata
// ---------------------------------------------------------------------------

/** Side-channel metadata attached to every Pi tool we register. */
export interface ToolMeta {
  /** Capabilities a call needs; all must be allowed. */
  capabilities: Capability[];
  /** Group used for prompt sections and filtering. */
  group: "messaging" | "owner" | "memory" | "contacts" | "network" | "schedule" | "files" | "computer" | "apps" | "web" | "system";
  /** Extract a USD amount from the args for spend checks, if applicable. */
  amountUsd?: (args: unknown) => number | undefined;
  /**
   * The tool writes any "spend" audit entries itself, so the runtime skips its generic one.
   * Set it on tools that carry the purchase capability but move no money on their own call
   * (status checks, listings), which would otherwise log empty spend entries.
   */
  recordsOwnSpend?: boolean;
  /** Short human description for the audit log. */
  describe?: (args: unknown) => string;
  /** The tool comes from a server outside the agent (Composio, MCP) whose description can change under it. */
  external?: boolean;
  /** The tool returns or reveals a stored secret (vault, 1Password). Always needs the owner's yes, and a step-up code when one is set. */
  secretAccess?: boolean;
  /** The tool may be given `{{secret:...}}` references; the runtime fills them in after the owner approves, so the model never sees the value. */
  acceptsSecrets?: boolean;
}

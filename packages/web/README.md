# @orion-ai/web

The website: public pages, email accounts on MongoDB, and a dashboard that talks to each person's own agent.

## Run

```
WEB_MONGODB_URI=mongodb+srv://...   # required in production
WEB_SECRET_KEY=$(openssl rand -base64 32)   # required in production: encrypts API keys and tokens
WEB_PUBLIC_URL=https://your-domain.com
WEB_BRAND="Orion AI"           # optional
pnpm --filter @orion-ai/web build && pnpm --filter @orion-ai/web start
```

Without `WEB_MONGODB_URI` it runs on in-memory storage for local trials (accounts are lost on restart).
Optional: `WEB_PORT` (default 8090), `WEB_TRUST_PROXY=1` behind a proxy, `WEB_ALLOW_PRIVATE_AGENTS=1` for local development only.
Emails (verification and reset codes) go to the server log until a mail transport is plugged into `Mailer`.

## Pages

Public: Home, Features, How it works, Security, FAQ, Terms, Privacy, Log in / Sign up (a dialog on every page, plus its own pages).
Dashboard (16 pages): Overview, Approvals, Activity, Apps, Channels, People, Schedules, Memory, Skills, Pages, AI model, Payments, Security, Connection, Account, Data and privacy.

Every page shows the assistant's real state, read from its owner API (`GET /owner/<resource>`, behind the owner token, read-only, phones and emails masked, no secrets). Every change is sent to the assistant as a chat command (`POST /app/act`), so approvals, step-up codes and the permission policy apply exactly as in a text message; the assistant's reply is shown once on the next page. Connecting an app opens the app's own sign-in page.

## Connecting an agent

1. In the dashboard open Connection and enter the agent's public https address and its `ORION_CHAT_TOKEN`.
2. The first time, the page shows a callback secret once. Put it on the agent as `ORION_WEB_URL` and `ORION_WEB_SECRET`.
3. The dashboard then reads `/status`, sends dashboard actions to `/chat` as commands, and hands model settings to `PUT /model`.

## Your own AI model

The owner adds a provider, a model name and an API key (Anthropic, OpenAI, Google, OpenRouter, or an OpenAI-compatible endpoint). The key is tested, encrypted (AES-256-GCM) and sent to the agent. The agent (`packages/server/src/custom-model.ts`) uses it while it works. If it fails before producing output, the same turn is answered by the default model, the owner is told, and the dashboard shows "Stopped". After 10 minutes it tries the owner's model again, and says when it is back.

## Security notes

Passwords: scrypt. Sessions: random cookie (hash stored), HttpOnly, SameSite=Lax, 14 days. CSRF token on every POST. Rate limits on sign-up, sign-in, codes, chat and key tests. Codes: 6 digits, hashed, 10 minutes, 5 attempts. The agent address a user types is fetched by this server, so it must be https and must not resolve to a private address (DNS rebinding is not fully covered: run this server where it cannot reach your internal network). Strict CSP: scripts only from the site itself.

## Settings added in the fixes round

| Variable | What it does |
|---|---|
| `WEB_SMTP_HOST`, `WEB_SMTP_PORT`, `WEB_SMTP_USER`, `WEB_SMTP_PASS`, `WEB_SMTP_SECURE`, `WEB_MAIL_FROM` (or `WEB_SMTP_URL`) | Real email for verification and reset codes. In production the site refuses to start without it (`WEB_ALLOW_CONSOLE_MAIL=1` overrides, for a private test only). |
| `WEB_DATA_DIR` | Keeps accounts in one JSON file when there is no MongoDB. Production now needs `WEB_MONGODB_URI` or `WEB_DATA_DIR`. |
| `WEB_TRUST_PROXY` | `auto` (default: trust forwarded headers only from a proxy on this machine, so tunnels work), `cloudflare`, `1` or a hop count (uses the address from the right of `X-Forwarded-For`), `off`. |
| `WEB_ALLOW_PRIVATE_AGENTS` | A list of trusted private hosts, IPs or IPv4 CIDRs (`agent.lan,192.168.1.0/24`). `1` is refused: it used to switch the SSRF guard off. |
| `WEB_AGENTS_DIR` | Turns on "Create assistant" in the dashboard: the site starts one agent process per assistant here (free path, one machine, small trusted group). Needs `pnpm build` first. |
| `WEB_AGENT_MODEL`, `WEB_AGENT_ANTHROPIC_API_KEY`, `WEB_AGENT_ENTRY`, `WEB_MAX_AGENTS_PER_USER` | Defaults for those assistants. The website's own secrets are never passed to them. |
| `WEB_CONTACT_EMAIL`, `WEB_GOVERNING_LAW` | Shown in the Terms and Privacy pages. |

Data export and account deletion now include each assistant: export reads its memory, journal, contacts and schedules; deletion asks it to erase them (assistants started here are stopped and their folder deleted). If an assistant cannot be reached the account is kept unless the person ticks "delete anyway".

## Backup and restore

Set `WEB_BACKUP_DIR` (a disk or mount that is **not** this server's own disk) and the site writes an encrypted backup every `WEB_BACKUP_HOURS` (default 24) and keeps the newest `WEB_BACKUP_KEEP` (default 7). It covers the account file (`WEB_DATA_DIR`) and every assistant started here (`WEB_AGENTS_DIR`): memory, journal, contacts, schedules and keys. Not covered: MongoDB (use `mongodump`), assistants you run yourself, and the browser profile.

The key is `WEB_BACKUP_KEY` (`openssl rand -base64 32`), or `WEB_SECRET_KEY` when that is unset. Store it away from the server: without it a backup cannot be opened. Restore on a new server with the same `WEB_SECRET_KEY`:

```bash
WEB_DATA_DIR=... WEB_AGENTS_DIR=... WEB_BACKUP_KEY=... node dist/main.js restore /path/orion-web-backup-20261128-120000.tar.gz.enc
```

It refuses to overwrite folders that already hold data unless you add `--force`. Then start the site; assistants are started again from the restored registry. Needs `tar` on the machine.

## Connecting GitHub, Gmail and other apps

The Apps page lets a person sign in to GitHub, Gmail, Calendar, Notion, Slack, Linear, HubSpot, Drive, Outlook and any other app by name (a field accepts any app slug). It works through Composio, so the assistant needs `COMPOSIO_API_KEY`. For assistants this site creates, set `WEB_AGENT_COMPOSIO_API_KEY` (and optionally `WEB_AGENT_COMPOSIO_TOOLKITS`, default `all`, which switches the assistant to router mode). The person signs in on each app's own page; the assistant never sees the password.

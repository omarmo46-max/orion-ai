# Keys you need, and how to get them

Rafeeq AI is glue between four services and one model provider. You bring your own
accounts. Nothing in this repository contains a key, and nothing you add should either:
keys live in your shell environment or in `.rafeeq/secrets/` (mode 0600, ignored by git).

Analogy: the repo is the house plan. The keys to the front door, the phone line and the
bank are yours to hand over at move-in.

## Table of contents

1. [What you need for each setup](#1-what-you-need-for-each-setup)
2. [Anthropic (the model)](#2-anthropic-the-model)
3. [Inkbox (iMessage, phone, email, agent-to-agent)](#3-inkbox-imessage-phone-email-agent-to-agent)
4. [Maritime (hosting and the desktop)](#4-maritime-hosting-and-the-desktop)
5. [Composio (Gmail, Calendar and 1000+ apps)](#5-composio-gmail-calendar-and-1000-apps)
6. [Stripe Link (payments)](#6-stripe-link-payments)
7. [Optional keys](#7-optional-keys)
8. [Where keys live, and what never goes in git](#8-where-keys-live-and-what-never-goes-in-git)
9. [Using other providers](#9-using-other-providers)

## 1. What you need for each setup

| Setup | Required | Optional |
|---|---|---|
| Try it on your laptop, no phone | `ANTHROPIC_API_KEY` (or another model key) | `COMPOSIO_API_KEY`, `BRAVE_SEARCH_API_KEY` |
| Give it an iMessage line | the above plus `INKBOX_ADMIN_API_KEY` | `LINK_*` for payments |
| Run it on Maritime for one person | the above plus `MARITIME_API_KEY` | same |
| Run it for many people (gateway) | all of the above plus `GATEWAY_SIGNUP_SECRET` | `LINK_*` |

Rough monthly cost for one active person, as of October 2026: the model is the biggest
line (the default, Sonnet 5.5, costs a fraction of the Fable tier; the exact figure depends on how
much you use it); Inkbox has a free plan that includes the shared iMessage router (up to 3 people
can text the agent at a time), and only a dedicated iMessage line needs a paid plan; Maritime bills the microVM by the hour it is awake (a sleeping
agent costs nothing); Composio and Stripe Link have free tiers for this scale.

## 2. Anthropic (the model)

Variable: `ANTHROPIC_API_KEY`

1. Go to [console.anthropic.com](https://console.anthropic.com), sign in, open **API keys**.
2. Create a key and copy it once.
3. `export ANTHROPIC_API_KEY=sk-ant-...`

The default model is `anthropic/claude-sonnet-5-5`. Change it with `RAFEEQ_MODEL`, for
example `anthropic/claude-sonnet-5-5` for a cheaper agent, or any provider in Pi's catalog
(`openai/gpt-...`, `google/gemini-...`, `groq/...`). Each provider reads its usual variable
(`OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`). For an OpenAI-compatible proxy set
`RAFEEQ_MODEL=openai-compatible/<model>` plus `OPENAI_BASE_URL` and `OPENAI_API_KEY`.

## 3. Inkbox (iMessage, phone, email, agent-to-agent)

Variables: `INKBOX_ADMIN_API_KEY` (your org key, used once to provision), then per agent
`INKBOX_API_KEY`, `INKBOX_AGENT_HANDLE`, `INKBOX_IDENTITY_ID`, `INKBOX_SIGNING_KEY`
(the CLI writes these for you).

1. Create an account at [inkbox.ai](https://inkbox.ai) and open the **Console**.
2. Pick a plan. The free plan already includes the shared iMessage router, with a cap on how many
   different people can talk to the agent at once (3 on the free plan). A paid plan is needed only
   for a dedicated iMessage line, a phone number of your own, or more people and volume. Plan limits
   change, so check the current table at inkbox.ai/pricing before you rely on a number.
3. **API keys**: create an organization (admin) key. Copy it once.
4. `export INKBOX_ADMIN_API_KEY=ApiKey_...`
5. `pnpm rafeeq init --name ... --phone ... --email ... --handle <your-handle>`
   creates the identity with iMessage enabled, mints an identity-scoped key, creates the
   webhook signing key, and saves them to `.rafeeq/secrets/inkbox.json`.
6. `pnpm rafeeq connect` prints the router number and the exact text to send
   (`connect @<your-handle>`).

Keep the admin key on your machine or in the gateway only. Agents get identity-scoped keys,
which can send and read for one identity and nothing else.

No organization yet? Inkbox also offers agent self-signup, where the agent registers itself
and a human approves by email. See [INKBOX.md](INKBOX.md).

## 4. Maritime (hosting and the desktop)

Variable: `MARITIME_API_KEY`

1. Create an account at [maritime.sh](https://maritime.sh).
2. Open **Settings**, then **API keys**. Create a key with the scopes `provision`, `deploy`
   and `secrets` (add `manage` only for a key that should also delete agents and mint keys;
   add `computers` if you want the hosted desktop MCP from outside a VM).
3. `export MARITIME_API_KEY=mk_...`
4. `pnpm rafeeq deploy --image ghcr.io/omarmo46-max/orion-ai-agent:latest`

Creating an agent debits your Maritime wallet; a sleeping agent costs nothing. The image is
public and needs no registry login. See [DEPLOY-MARITIME.md](DEPLOY-MARITIME.md).

## 5. Composio (Gmail, Calendar and 1000+ apps)

Variable: `COMPOSIO_API_KEY`, optional `COMPOSIO_TOOLKITS` (default `gmail,googlecalendar,googlecontacts`) and `COMPOSIO_MODE` (`direct` or `router`; see [COMPOSIO.md](COMPOSIO.md#session-mode-composio_mode))

1. Create an account at [composio.dev](https://composio.dev) and open the dashboard.
2. **Settings**, then **API keys**. Copy the key.
3. `export COMPOSIO_API_KEY=...`

The agent creates one Composio session per person. The person connects their own Google
account from a link the agent texts them; your key never sees their mailbox password. See
[COMPOSIO.md](COMPOSIO.md).

## 6. Stripe Link (payments)

Variables: `LINK_CLIENT_ID`, `LINK_CLIENT_SECRET`, `STRIPE_PUBLISHABLE_KEY`, optional `LINK_REDIRECT_URI`

1. Have a [Stripe account](https://dashboard.stripe.com/register). Your customers must be
   US or Canadian consumers; your business can be anywhere.
2. Apply for a Link Agent Wallet OAuth client through the "Link OAuth App Registration"
   Google Form linked from the [Link CLI docs](https://docs.stripe.com/agentic-commerce/link-cli).
   There is no self-serve button in the dashboard. The form asks about your app, your users,
   where the agent runs, the scopes (`agentic payments`), a confidential client, and the
   exact redirect URIs you will use (`https://<your-gateway>/oauth/link/callback`
   for the gateway, one URI for every agent, or `http://127.0.0.1:8080/oauth/link/callback` for a laptop).
   Stripe reviews applications every 3 to 5 days, so apply before you need payments.
   Walkthrough: [PAYMENTS.md](PAYMENTS.md#registering-an-oauth-client).
3. Stripe sends a `client_id` and an encrypted `client_secret`. Your publishable key is in
   the Stripe dashboard; it is the only one of the three you can fetch yourself.
4. Export the three variables. The owner connects their wallet from a link the agent texts,
   and approves each purchase in the Link app.

See [PAYMENTS.md](PAYMENTS.md). Without these variables the agent still shops; it hands you
the screen at checkout instead of paying.

## 7. Optional keys

| Variable | What it unlocks | Where |
|---|---|---|
| `BRAVE_SEARCH_API_KEY` | Better web search than the DuckDuckGo fallback | [brave.com/search/api](https://brave.com/search/api/) |
| `YOU_SEARCH=1`, or `YDC_API_KEY` | You.com web search instead of Brave or DuckDuckGo. `YOU_SEARCH=1` needs no key (100 searches a day, counted per IP); `YDC_API_KEY` uses the keyed API | [you.com/platform](https://you.com/platform) |
| `CONTEXT_DEV_API_KEY` | Sourced answers and public page research through `context_answers` | [context.dev](https://context.dev) |
| `KEENABLE_SEARCH=1`, or `KEENABLE_API_KEY` | Web search with page text and pages as markdown through `keenable_search` and `keenable_fetch`. `KEENABLE_SEARCH=1` needs no key; a key lifts the rate limits ([KEENABLE.md](KEENABLE.md)) | [app.keenable.ai](https://app.keenable.ai/console) |
| `AMPLE_SIGNUP=1`, or `AMPLE_CLIENT_ID` and `AMPLE_CLIENT_SECRET` | Web apps the agent builds, deployed to public URLs through `ample_deploy`. `AMPLE_SIGNUP=1` needs no key: each agent signs up for its own account ([AMPLE.md](AMPLE.md)) | [ample.computer](https://ample.computer), `ample auth signup` |
| `INKBOX_VOICE` | The Voice AI voice `phone_call` speaks with (a voice id from the Inkbox console's voice list). Unset: the organization's default voice ([INKBOX.md](INKBOX.md#phone-calls)) | Inkbox console |
| `INKBOX_CALL_ORIGINATION` | Which line `phone_call` dials from: `dedicated_number`, `shared_imessage_number` or `dedicated_imessage_number`. Unset: the identity's iMessage line | you choose it |
| `ATOMIC_MAIL_API_KEY` | A second inbox the agent can read and send from, through Atomic Mail's hosted MCP. Needs a key from an active inbox ([ATOMICMAIL.md](ATOMICMAIL.md)) | [dashboard.atomicmail.ai](https://dashboard.atomicmail.ai) |
| `TELEGRAM_BOT_TOKEN` | A Telegram bot people can message one to one. No public URL needed; the agent polls Telegram ([packages/telegram](../packages/telegram/README.md)) | [@BotFather](https://t.me/BotFather), `/newbot` |
| `STT_API_KEY` (or `OPENAI_API_KEY`), `STT_BASE_URL`, `STT_MODEL`, `STT_LANGUAGE` | Speech to text for voice notes and for `POST /voice`, any OpenAI-compatible `/audio/transcriptions` endpoint ([IPHONE-SHORTCUT.md](IPHONE-SHORTCUT.md)) | your STT provider |
| `TELEGRAM_OWNER_ID` | Your numeric Telegram user id, so messages from you count as the owner. Comma separate several | message [@userinfobot](https://t.me/userinfobot) |
| `RAFEEQ_CHAT_TOKEN` | A bearer token on the owner's HTTP surface; set it whenever the port is reachable beyond your machine | you choose it |
| `GATEWAY_SIGNUP_SECRET` | The invite code the gateway's signup form requires | you choose it |

## 8. Where keys live, and what never goes in git

- Shell environment, or `deploy/.env` copied from [`deploy/.env.example`](../deploy/.env.example). `.env` is in `.gitignore`.
- `.rafeeq/secrets/*.json`, written by the CLI with mode 0600. The whole `.rafeeq/` folder is in `.gitignore`.
- On Maritime, as encrypted agent environment variables. On the gateway, in its data directory.
- Never in a prompt, a skill file, a log line or a test fixture. The repo runs
  [gitleaks](../.github/workflows/secret-scan.yml) on every push with rules for each key format
  in [`.gitleaks.toml`](../.gitleaks.toml).

If a key ever lands in a commit, treat it as leaked: revoke it at the provider first, then
rewrite history.

## 9. Using other providers

Every external service sits behind one small package, so swapping is a pull request, not a
rewrite:

| Want to replace | Implement | Example |
|---|---|---|
| The model | nothing; pick any Pi provider with `RAFEEQ_MODEL` | `openai/gpt-5`, `google/gemini-3-pro` |
| iMessage, SMS or email | `Outbox` plus a `parse<Channel>Event()` in a new package | Twilio, WhatsApp Cloud API, Signal (Telegram and WhatsApp already ship as `packages/telegram` and `packages/whatsapp`) |
| The computer | a `ComputerBackend` (any MCP server works) | Browserbase, Kernel, a local Playwright |
| Apps | any MCP server; map tools to capabilities like `packages/apps` does | Zapier MCP, your own servers |
| Hosting | any host that runs the container and calls `/chat` | Fly, Railway, a Raspberry Pi |
| Payments | a `paymentsTools()` with the same four tools | Privacy.com, Stripe Issuing |

Read [CONTRIBUTING.md](../CONTRIBUTING.md) for the rules of the house, open a draft PR early,
and keep the capability tags honest so the trust tiers keep meaning what they say.

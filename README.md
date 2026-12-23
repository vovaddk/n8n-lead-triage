# n8n-lead-triage

[![CI](https://github.com/vovaddk/n8n-lead-triage/actions/workflows/ci.yml/badge.svg)](https://github.com/vovaddk/n8n-lead-triage/actions/workflows/ci.yml)

**Website leads, triaged by Claude and sent to a manager in Telegram. A lead still arrives when the AI or Telegram is down.**

Three self-hosted n8n workflows. The first takes a signed webhook from a contact form and
stores the lead. The second asks Claude for a category, a priority, a summary, what is
missing and a draft reply, then notifies a manager. The third looks for leads that got stuck
and tries them again.

The webhook contract is the one of [Leadwire](https://github.com/vovaddk/leadwire), a WordPress plugin for lead forms.
Any site that signs its requests the same way can send leads.

n8n 2.50.19 · Postgres · Claude API (structured outputs) · Telegram Bot API · Docker Compose or plain processes · no npm dependencies of its own

![The triage workflow in n8n](docs/triage.png)

## What the manager gets

![Telegram notifications](docs/telegram.png)

The second lead arrived while the stand-in for Claude answered 529. The screenshot shows the
local stand-in for Telegram that comes with the demo, and the AI text in it is canned.

## Try it without any keys

```bash
git clone https://github.com/vovaddk/n8n-lead-triage.git
cd n8n-lead-triage
npm run demo          # with Docker Compose
npm run demo:local    # or without Docker
npm run send
npm run send -- "We need a landing page by Friday, can someone call me?"
```

With Docker you need Node 22 or later for the scripts. Without it you need Node 24 and the
PostgreSQL programs (`initdb`, `pg_ctl`, `psql`) in `PATH` or in the folder named by `PG_BIN` in `.env`.
The first start then installs n8n from npm, which takes several minutes and about 2 GB.
Everything goes into `.local/`: n8n, a database cluster of its own and the logs. Delete that
folder to get rid of it. The choice is remembered as `RUN_WITH` in `.env`.

The demo runs the real workflows against local stand-ins for Claude and Telegram, which give
canned answers. Open <http://localhost:5690> to see the notifications and
<http://localhost:5679> for the n8n editor. The login is `N8N_OWNER_EMAIL` and
`N8N_OWNER_PASSWORD` from the generated `.env`. `npm run stop` stops everything and keeps the data.

## Set it up for real

1. Run `npm run setup` once, or `npm run setup:local` to do without Docker. It creates `.env`
   with random passwords and tells you which three values are missing: `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
2. Fill them in and run `npm run setup` again. Do the same after any later change to `.env`.
3. Point the site at `http://<host>:5680/webhook/lead-intake` and give it the value of
   `LEADWIRE_WEBHOOK_SECRET`.

Everything listens on `127.0.0.1` only. To receive leads from another machine, put a reverse
proxy with TLS in front of port 5680. That port serves the webhook and nothing else, so the
n8n editor stays private.

`npm run leads` lists the newest leads and their state. `npm run leads -- requeue` gives
failed ones a new set of attempts.

## How it works

```mermaid
flowchart LR
  S["Website"] -->|signed webhook| G["gate"] --> W
  subgraph intake
    W["check signature<br/>and time"] --> V["check body"] --> I["insert row<br/>by lead id"] --> R["202"]
  end
  subgraph triage
    C["claim the lead<br/>15-minute lease"] --> A["ask Claude"] --> T["store triage"] --> N["notify"]
    A -.->|any failure| M["manual review"] -.-> T
  end
  subgraph sweeper
    E["every minute"] --> D["find overdue leads"]
  end
  R --> C
  D --> C
  I <--> DB[("Postgres")]
  C <--> DB
  A <--> CL["Claude API"]
  N --> TG["Telegram"]
```

**Save first, answer second.** The site gets a 2xx only after the row exists. If Postgres
refuses the row, the answer is 503 and the site sends the lead again. The lead id is the
primary key, so a repeated delivery changes nothing and starts nothing.

**Only the workflow can say yes.** While n8n starts, it answers a webhook with 200 "starting
up" or with 404, and the site would take either as final. So the site talks to a small gate
(`gate/server.mjs`), which passes on answers of the intake workflow and turns everything else
into a 503. Inside the workflows the same rule holds: a lead counts as known only when
Postgres says so, and as delivered only when Telegram returned a message id.

**One owner at a time.** A run claims a lead with a single `UPDATE`, which gives it a
15-minute lease. n8n stops a triage run after 13 minutes. If the run or the whole server dies,
the lease runs out and the sweeper hands the lead to a new run.

**Failures that end in a message.**

| What goes wrong | What happens |
| --- | --- |
| Claude returns an HTTP error or times out | Three tries, then the lead goes out marked `MANUAL REVIEW` with the reason |
| Claude refuses, runs out of tokens or returns something unusable | `MANUAL REVIEW` at once, without another paid call |
| Triage runs keep dying before an answer is stored | From the fourth attempt on, Claude is skipped |
| Telegram is down | The stored triage is kept. Only the notification is retried, after 1, 2, 4 ... minutes and then hourly |
| 20 attempts are used up (about 15 hours) | The lead is marked `failed` and stays in the table until `requeue` |

### Webhook contract

![The intake workflow in n8n](docs/intake.png)

`POST /webhook/lead-intake`, `Content-Type: application/json; charset=utf-8`

| Header | Value |
| --- | --- |
| `X-Leadwire-Timestamp` | Unix time in seconds, at most 5 minutes off |
| `X-Leadwire-Signature` | `v1=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>` |
| `Idempotency-Key` | The delivery UUID, the same on every retry |

```json
{
  "event": "lead.created",
  "version": 1,
  "delivery_id": "7b0c1c52-6c1f-4f0e-9d53-0d2f5f1f8a11",
  "lead": {
    "id": "c56a4180-65aa-42ec-a945-5fd21dec0538",
    "form_id": "contact",
    "created_at": "2026-12-23T18:04:05Z",
    "name": "Олена Коваль",
    "email": "olena@example.com",
    "phone": null,
    "message": "Потрібен сайт",
    "locale": "uk",
    "page_url": "https://example.com/contact",
    "tracking": { "utm_source": "google" }
  }
}
```

| Answer | Meaning |
| --- | --- |
| 202 | Stored, triage started |
| 200 | Already known, nothing started |
| 400 | The body breaks the contract; the answer names the field |
| 401 | Bad signature, or a timestamp outside the window |
| 422 | The body is not JSON at all. n8n sends this itself, before the workflow starts |
| 413 | The body is over 1 MB |
| 503 | Not stored, or n8n is not running. Please retry |

Deduplication uses `lead.id` from the signed body. `Idempotency-Key` is not covered by the
signature, so the workflow does not rely on it.

### The Claude call

n8n has no Anthropic SDK surface, so this is an HTTP Request node on `/v1/messages`.

- `claude-opus-5-6` at `medium` effort. Both can be changed in `.env`.
- The answer is bound to a JSON schema with `output_config.format`, and the workflow checks
  it again: `stop_reason` first, then every field.
- `fallbacks: "default"` lets the API retry a declined request on another model. The model
  that answered is stored with the lead.
- Claude Opus 5.6 needs 30-day data retention on the API account.

### Untrusted text

Anyone can write anything into a contact form, so:

- The lead goes to Claude as JSON inside a `<lead>` element, with `<` escaped, so it cannot
  close the element. The system prompt says that everything inside is data.
- Claude has no tools, and nothing it writes is sent to the lead. The draft reply is
  something for the manager to copy.
- Email and phone are not sent to Claude. It only learns whether they were given.
- The notification is plain text. Text from the lead or from Claude has a bar in front of
  every line, so it is easy to tell from our own headings.
- The original message is always shown, and a lead that looks like spam is labelled, never
  dropped.

### Secrets

`npm run setup` turns the values in `.env` into n8n credentials, which n8n encrypts. The API
key, the bot token and the webhook secret are not passed to n8n as environment variables and
do not appear in the workflow files. Nodes cannot read environment variables, and the API key
can only be sent to `api.anthropic.com`. With Docker, Code nodes run in a container of their
own; without it, in a child process of n8n.

## Working on it

| Path | |
| --- | --- |
| `src/*.js` | The logic, as plain functions with unit tests |
| `src/nodes/*.js`, `src/sql/*.sql` | What goes into the Code and Postgres nodes |
| `workflows/*.json` | The workflows. `npm run build` copies code and SQL into them |
| `gate/server.mjs` | What the website talks to |
| `scripts/stack.mjs` | The two ways to run everything: containers or processes |
| `tests/e2e/` | Tests against a real n8n and Postgres |
| `eval/dataset.json` | 15 labelled leads for the live evaluation |

```bash
npm run build             # after a change in src/
npm run check             # fails when workflows/ and src/ differ
npm test                  # unit tests, under a second
npm run test:e2e          # a separate stack in containers
npm run test:e2e:local    # the same without Docker, about four minutes
```

The end-to-end tests cover a good lead, Cyrillic and template characters, repeated and
simultaneous deliveries, bad signatures, old timestamps, broken bodies, Claude answering 529,
a refusal, invalid JSON, a prompt injection attempt, Telegram being down, a refused insert, an
unreadable database credential, recovery by the sweeper, and n8n restarting while leads come
in. CI is set up to run them both ways.

To change the layout of a workflow, edit it in n8n, download it, replace the file in
`workflows/` and run `npm run build`.

## Limits

- **Tested, not yet used in production.** The end-to-end tests pass with the containers on Linux in
  CI, and without them on Windows with PostgreSQL 19. No real website has sent leads through it.
- **n8n 2.x.** Version 3 is no longer published to npm, so it could not be tested the same way.
  Moving to it means changing the version in the compose files and in `scripts/stack.mjs`, and
  running the e2e tests in Docker.
- **No live run yet.** The workflows were tested against stand-ins for Claude and Telegram,
  never against the real services. The quality of the triage and the resistance of the prompt
  to injection are therefore not measured. `npm run eval:live -- --yes` measures both on the
  labelled leads and costs money.
- **A notification can arrive twice.** If n8n dies between Telegram accepting a message and
  the row being updated, the lead is sent again. The other choice would be to lose it.
- **A 4xx is final for the sender.** A site whose clock is off by more than five minutes gets
  401 for every lead until the clock is fixed.
- **Failed leads make no noise.** After the last attempt nobody is told, because the channel
  for telling is the one that failed. Check `npm run leads`.
- **Personal data stays in Postgres.** Leads are kept until you delete them. n8n keeps the
  data of triage runs for three days.
- **One n8n instance.** Queue mode with several workers has not been tried.

## License

MIT

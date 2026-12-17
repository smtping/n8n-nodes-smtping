# n8n-nodes-smtping

n8n community node for [SMTPing](https://smtping.com): verify email addresses inside any workflow, before they reach your CRM, ESP or database.

## Install

In n8n: **Settings > Community Nodes > Install**, then enter `n8n-nodes-smtping`.

Self-hosted from source:

```bash
npm install
npm run build
npm link
# in your n8n custom folder (~/.n8n/custom)
npm link n8n-nodes-smtping
```

## Credentials

Create an API key in the [SMTPing dashboard](https://app.smtping.com/), then add an **SMTPing API** credential in n8n. The credential test calls `GET /credits`.

## Operations

| Resource | Operation | Endpoint | Output |
|---|---|---|---|
| Email | Verify | `POST /verify/single` | Full verdict, flags, `band` |
| Email | Offline Check | `POST /verify/offline` | `status`, `reasons`, `source`, `verifiedAt` (API response unchanged) |
| Check | Spamtrap, Disposable, Spambot, Complainer | `POST /checks/{check}` | `matched` true or false |
| Domain | Catch-all Check | `POST /checks/catchall` | `result`, `matched`, `source`, `checkedAt` (API response unchanged) |
| Bulk Job | Submit | `POST /verify/bulk` | `jobId`, or one item per address when "Wait for Results" is on |
| Bulk Job | Get Status | `GET /verify/bulk/{jobId}` | `status`, `progress`, `processedEmails`, `totalEmails`, `remainingEmails`, `queuePosition`, `source`, `summary` |
| Bulk Job | List Jobs | `GET /verify/bulk` | One item per job, newest first |
| Bulk Job | Get Results | `GET /verify/bulk/{jobId}/result` | One item per address |
| Account | Get Credits | `GET /credits` | Remaining balance |

### Offline Check

Checks an address without contacting its mailbox: threat lists, syntax, MX and earlier verdicts. `status` is `reject` (with ordered `reasons` such as `syntax`, `no_mx`, `spamtrap`, `disposable`, `role`), the verdict of an earlier full verification (`source` is `history`, with `verifiedAt`), or `unknown`. Costs 1 credit for a reject or an earlier verdict, 0 for unknown; it needs 1 available credit, otherwise the API answers 402.

### Catch-all Check

Takes one value: a domain (`example.com`) or an email address (only its domain is checked). `result` is `catchall`, `not_catchall` or `unknown`; `matched` is true only for `catchall`. Costs 1 credit for a new answer, 0 when the answer comes from the cache or is unknown.

Neither operation adds a `band` field.

### Bulk Job: Get Status

Besides `status` (`Preparing` while it waits to start, `Paused`, `Processing`, `Succeeded`, `Failed`) and `progress` (0 to 100), the output carries:

| Field | Meaning |
|---|---|
| `processedEmails` | Addresses that already have a verdict; grows while the job runs |
| `totalEmails` | Distinct addresses in the job (null for older jobs) |
| `remainingEmails` | `totalEmails` minus `processedEmails`, 0 once the job succeeded (null when the total is unknown) |
| `queuePosition` | 1 means next to start; only set while the job is preparing, otherwise null |
| `source` | Where the job came from: `dashboard`, `api`, `n8n`, `mcp`, `apify`, `zapier`... |
| `fileName` | Uploaded file name for dashboard jobs, null for API jobs |
| `createdAt`, `startedAt`, `finishedAt` | Job timestamps (null until reached) |
| `summary` | Verdict counts; counts so far while the job runs, final counts once it succeeded. `summary.risky` is the total of everything that is not valid, invalid or unknown; `summary.riskyBreakdown.riskyVerdict` counts the `risky` verdict alone; `catchAllResolvedValid` and `catchAllResolvedInvalid` are explained under [Catch-all facts](#catch-all-facts) |

### Bulk Job: List Jobs

Lists the jobs of the account, newest first, whatever their source (dashboard uploads, API, n8n and other integrations). Team members and every API key of the account see the same jobs. Lists hidden with **Settings > Remove my lists** stay hidden.

- **Status**: All, Running, Preparing (waiting to start), Succeeded or Failed.
- **Page**: starts at 1.
- **Page Size**: 1 to 100, default 20.

The node outputs one item per job with the same fields as Get Status, without `summary` (run Get Status on a `jobId` for the counts). Each item also has `pageInfo` (`page`, `pageSize`, `totalCount`, `totalPages`) to loop over the next pages. An empty page outputs no item.

### The `band` field

Verify and bulk results get an extra `band` field so routing needs a single Switch node:

| band | Verdicts |
|---|---|
| `safe` | valid, alias |
| `avoid` | invalid, spamtrap, disposable, blacklisted, complainer, spambot, inbox_full, no_reply |
| `judgement` | catchall, risky, risky_legacy, unknown |

- `catchall`: The domain accepts every address and this one could not be confirmed. Send carefully, in small batches.
- `risky`: We tried to check this mailbox, but its mail server could not be reached, refused our check, or accepted the address without any proof. It may exist or not. Send only to people who opened or clicked recently, in small batches. Charged like every verdict. Only unknown is free.
- `unknown`: We could not check this address this time, for example because its DNS did not answer. Unknown is free: check it again later.

Turn it off in **Options > Add Band Field**.

### Catch-all facts

A catch-all domain accepts every address, so most checkers stop there. SMTPing still gives many of these addresses a clear answer, valid or invalid: we call them catch-all resolved. The ones that stay Catch-all could not be confirmed.

| Field | Where | Meaning |
|---|---|---|
| `catchAllDomain` | each result | `yes`, `no` or `unknown`: whether the domain accepts every address |
| `catchAllResolved` | each result | true when the domain is catch-all and the address still got a clear verdict, valid or invalid |
| `catchAllResolvedValid`, `catchAllResolvedInvalid` | `summary` of a bulk job | How many valid and invalid addresses are catch-all resolved. They are already included in the valid and invalid counts: do not add them |

These fields are missing or null on older results and while a job runs. That means "not known", not "no" or 0.

## Example workflows

**Clean new form leads**: Webhook (Typeform, Tally...) > SMTPing Verify > Switch on `band` > `safe` to HubSpot, `avoid` to a Slack alert.

**Nightly list hygiene**: Schedule > Google Sheets (read) > SMTPing Bulk Submit (Wait for Results, 30 min) > Google Sheets (update verdict column).

**Large lists**: submit without waiting, store the `jobId`, then a second workflow on a schedule runs Get Status and, once `Succeeded`, Get Results.

**Job watcher**: Schedule > SMTPing List Jobs (Status: Succeeded) > Get Results for each new `jobId`, so lists uploaded in the dashboard flow into your workflow too.

## Credits and limits

One credit per address, `risky` included; only `unknown` verdicts are free. Each fast check costs one credit. Rate limits follow your SMTPing plan; the bulk poller retries automatically on 409, 429 and 5xx responses.

## License

MIT

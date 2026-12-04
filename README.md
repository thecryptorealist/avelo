# Letronna

Letronna is an agent workspace for Kinetiq’s Elysium Testnet, chain 99801. A web console accepts work, a separate worker processes it against a durable SQLite queue, and a Solidity vault enforces onchain spending policies.

## Run locally

Use Node.js 22.13 or newer.

```sh
npm ci
npm run compile:contracts
npm start
```

From another terminal, run `npm run worker`. Open http://localhost:3210 for the landing page or http://localhost:3210/workspace to go directly to the dashboard.

- **Workspace** queues briefs, checklists, static pages, syntax-checked JavaScript modules, and planner/writer/reviewer workflows. Runs produce downloadable artifacts and record progress.
- **Memory** stores persistent instructions. **Files** lets you save, edit, download, and remove text sources. Include a separate line such as `file: product-notes.md` in a workflow to read it.
- **Run details** shows original inputs, activity, and a plain-text artifact preview. Completed, failed, and cancelled workflow runs can be queued again. Payment requests have their own authorization flow.
- **Integrations** shows worker freshness, model configuration, and accepted webhook counts. Credentials are configured on the server.
- **Recurring services** queue new runs at a chosen interval while the worker is running. After an outage, the scheduler runs each due service once and resumes its original cadence.
- **Web sources** are HTTPS text documents. For approved public origins, set `LETRONNA_WEB_ORIGINS` to a comma-separated list of exact origins, then add lines such as `web: https://example.org/notes`. Redirects are disabled.
- **JavaScript builds** produce a standalone module and call the Node syntax checker. Use **Run a restricted JavaScript script** to run supplied JavaScript with QuickJS. Provide the source directly or use a workspace file and end the script with a primitive result or `JSON.stringify(value)`. The runtime has CPU, memory, and output caps and exposes no host filesystem, Node APIs, or network.

Briefs and checklists can format supplied material directly. The planner, writer, and reviewer workflow requires a live model endpoint. For model-assisted work, configure `LETRONNA_MODEL_URL` as a full chat-completions endpoint, `LETRONNA_MODEL_NAME` as the model, and optionally `LETRONNA_MODEL_KEY`. Save settings in `.env` for local use and launch the worker with `npm run worker`. The provider receives task input, approved sources, and saved instructions. The team workflow makes separate model calls for planning, writing, and review when configured.

The HTTP API accepts a Bearer token when `LETRONNA_ACCESS_TOKEN` is set. Use `POST /api/runs` with `kind`, `goal`, `notes`, optional ISO date `due`, and optional `repeatMinutes`. Read `/api/state` or `/api/logs/:runId` for status and `/api/artifacts/:runId` for the result.

## Elysium spending vault

Compile the contract, navigate to **Spending vault**, and connect an EVM wallet funded with testnet HYPE on chain 99801. The [Elysium network documentation](https://www.alchemy.com/docs/reference/elysium-api-faq) covers network settings and the faucet. Add the chain in your wallet with a trusted RPC. If the console should offer to add the network, configure `ELYSIUM_PUBLIC_RPC_URL` with a browser-safe endpoint.

Select **Deploy a testnet vault** and approve the transaction from the intended owner wallet. Confirm the resulting vault address and set `ELYSIUM_VAULT_ADDRESS`. The owner deposits testnet HYPE, sets the operator and daily and per-payment limits, and approves specific recipients. Daily accounting resets at the UTC day boundary. The owner can revoke the operator and withdraw the balance.

For background payments, assign a dedicated testnet operator with its own gas balance. Set `ELYSIUM_RPC_URL`, `ELYSIUM_VAULT_ADDRESS` and `LETRONNA_OPERATOR_KEY` on the worker. Enable `LETRONNA_BACKGROUND_PAYMENTS=1` on the app. Keep operator keys out of browser configuration. The app queues an authenticated payment request, the worker signs it once and persists the exact signed transaction, and the vault verifies the operator, recipient, caps and payment ID. Inspect an unconfirmed transaction before submitting another request for the same payment. Keep the RPC, vault, and operator configuration stable until signed requests settle. Run one worker per instance.

## Telegram, Discord, and Slack

Expose the hosted HTTPS URL before enabling webhooks. Each adapter validates the provider’s request authentication and queues a team workflow. Results appear in the workspace.

| Integration | Endpoint | Configuration |
| --- | --- | --- |
| Telegram | `POST /hooks/telegram` | Set `LETRONNA_TELEGRAM_SECRET` to the webhook secret and `LETRONNA_TELEGRAM_CHAT` to the authorized chat ID. Register the webhook and use `/run objective`. |
| Discord | `POST /hooks/discord` | Set `LETRONNA_DISCORD_PUBLIC_KEY` and `LETRONNA_DISCORD_GUILD`. Configure the interactions endpoint and a guild slash command named `run` with a required string option named `objective`. |
| Slack | `POST /hooks/slack` | Set `LETRONNA_SLACK_SIGNING_SECRET` and `LETRONNA_SLACK_TEAM`. Configure a slash command pointing at the endpoint. |

## Managed Node and Supabase without Docker

Letronna can use a Supabase PostgreSQL database with the existing web app and worker. The workspace API uses a private, server-side database connection. Set the Supabase connection string in `DATABASE_URL` on both services. Use the **Session pooler** URL if your Node host requires IPv4. Keep the connection string in the host’s secrets. Download the Supabase root certificate from **Database → Settings → SSL Configuration**, make it available to each Node service, and set `sslmode=verify-full` and `sslrootcert` in the connection URI. Use the certificate path on that host.

1. Apply the checked-in [workspace migration](supabase/migrations/20261202000100_workspace.sql) from the Supabase SQL Editor, or run `npm run db:migrate` with an authorized database connection. The schema is private to PostgreSQL and requires no browser Data API key.
2. Create two services from this repository on a managed Node host. Use Node 22.13 or later. Set the web build command to `npm ci && npm run compile:contracts` and start command to `npm start`. Set the worker build command to `npm ci` and start command to `npm run worker`.
3. Set the web service's `HOST=0.0.0.0`, `LETRONNA_ORIGIN` to its exact public HTTPS origin, and `LETRONNA_ACCESS_TOKEN` to a random value of at least 24 characters. Use `/health` for the web service liveness probe. Set model and operator credentials on the worker and webhook verification secrets on the web service.
4. Start both services and check **Integrations** for PostgreSQL and a current worker heartbeat. Run a real workflow after setting the model endpoint.

This path keeps workspace authentication on Letronna’s existing access token. Node hosts manage process uptime. Supabase manages durable workspace data. SQLite remains the local default and its existing records are separate from a newly initialized PostgreSQL workspace.

## Always-on deployment

Use a Docker host and a DNS name pointing to it. Copy `.env.example` to `.env`, set `LETRONNA_DOMAIN` and a random `LETRONNA_ACCESS_TOKEN` of at least 24 characters, then run `docker compose up -d --build`. Caddy terminates HTTPS. Sign in with username `letronna` and the access token as password. Keep ports 80 and 443 reachable for TLS and webhooks. The web app and worker use a shared persistent volume. Back it up and restrict host access.

The hosted package is single-workspace. SQLite runs on the persistent volume, so local or single-host setup requires no Supabase project. Browser-interactive web automation, general host-shell execution, and multi-tenant isolation remain outside this implementation. The local test suite can be run with `npm test`.

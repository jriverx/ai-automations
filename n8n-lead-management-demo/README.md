# AI-Powered Lead Management Automation

An independent n8n portfolio demo for inbound website inquiries. It classifies messages with OpenAI, extracts structured customer data, looks up contacts in HubSpot by exact email, creates or updates them, and notifies Slack for actionable sales inquiries.

**Status:** workflow export and offline logic tests prepared. Live n8n import and API integration tests must be completed with your own credentials before claiming a working deployment.

## Architecture

```mermaid
flowchart TD
 A[Website webhook] --> B{Valid input?}
 B -->|No| R[JSON response]
 B -->|Yes| C[OpenAI structured classification]
 C --> D{Relevant and valid email?}
 D -->|No| E[Ignore or mark for review] --> R
 D -->|Yes| F[HubSpot lookup by email]
 F --> G{Contact exists?}
 G -->|Yes| H[Update]
 G -->|No| I[Create]
 I --> J{HTTP 409?}
 J -->|Yes| K[Recover by email update]
 J -->|No| L[Contact result]
 H --> L
 K --> L
 L --> M{Sales inquiry?}
 M -->|Yes| N[Slack notification] --> R
 M -->|No| R
```

## Setup

1. Install Docker Desktop or Docker Engine with Compose. Open the project directory and run `docker compose up -d`. The included Compose file exposes n8n only on localhost and persists its database and credential encryption key in a named volume. The image version can be changed using `.env.example` copied to `.env`.
2. Open http://localhost:5678 and create a local owner account. Do not reuse production accounts or credentials.
3. Create a workflow and choose **Import from File** from its menu. Select `workflows/lead-management.json`.
4. Create three **Header Auth** credentials in n8n (HTTP Request > Authentication > Generic Credential Type > Header Auth). For each, the header name is `Authorization`; the value is `Bearer YOUR_TOKEN` (replace YOUR_TOKEN).
   - OpenAI: API key from https://platform.openai.com/api-keys; API billing/access to `gpt-4.1-mini` is required. ChatGPT access alone does not guarantee API credits. Assign to `OpenAI - classify and extract`.
   - HubSpot: use a private app/access token in a test portal, with `crm.objects.contacts.read` and `crm.objects.contacts.write`. Assign the same credential to all four HubSpot HTTP nodes: find, create, update and recover conflict.
   - Slack: create an app at https://api.slack.com/apps, add bot scope `chat:write`, install it in your test workspace and invite it to your test channel. Use its bot token in the Slack credential. Assign it to `Slack - notify sales`. Replace `C_REPLACE_WITH_CHANNEL_ID` in that node's JSON body with the real channel ID.
5. Save the workflow. Open `Receive inquiry`, click **Listen for test event** (or equivalent test execution control), and send a POST to `http://localhost:5678/webhook-test/lead-intake`. Repeat the listening step for each test. Once the workflow is published/active, the URL is `http://localhost:5678/webhook/lead-intake`.

Example (Bash):

```bash
curl -X POST http://localhost:5678/webhook-test/lead-intake \
  -H 'Content-Type: application/json' \
  -d '{"message":"Hi, I am Sarah Miller from Example Studio. My email is sarah.miller@example.com. We would like a quote for a CRM integration."}'
```

Example (PowerShell):

```powershell
$body = @{message='Hi, I am Sarah Miller from Example Studio. My email is sarah.miller@example.com. We would like a quote for a CRM integration.'} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://localhost:5678/webhook-test/lead-intake' -ContentType 'application/json' -Body $body
```

## Design decisions

- OpenAI strict JSON schema: `classification`, `name`, `email`, `company`, `need`. Missing fields use null. The Code node independently validates output, normalizes email and rejects an extracted email not present in the source text. This is not proof of ownership or identity.
- Only relevant messages with an email reach HubSpot. Irrelevant messages are ignored; missing-email leads return `needs_review`. A dedicated review queue is not implemented.
- Direct `GET /crm/v3/objects/contacts/{email}?idProperty=email` avoids relying on CRM search indexing. `404` alone triggers create; other errors stop execution. `409` on create triggers a PATCH by email to recover a competing insert. Blank extracted names/companies never clear stored properties. Non-empty new names/company can overwrite earlier values; the demo assumes the supplied email is the primary contact email and uses a simple first-token/rest name split. For production, verify sender identity and define merge/overwrite rules.
- The need is returned in JSON and included in Slack for sales; it is not written to HubSpot by default. To persist it, create a contact property in HubSpot with internal name `latest_inquiry_need` (multi-line text), then uncomment the corresponding line in `Validate AI output`. For historical inquiries, a separate note or activity is better than overwriting a single contact field.
- Slack is sent for all successfully processed sales inquiries. Slack `ok:false` is treated as a failure even if HTTP is 200. There is no automatic message-level deduplication; replaying a successful sale may send another notification.
- Unexpected HTTP/AI errors fail the execution and can be inspected in n8n's Executions view. Successful/failed run data is saved for this local demo (pruned after seven days). A CRM write may already have succeeded when Slack fails. No distributed transaction, persistent retry queue, custom error workflow or standardized upstream 5xx body is implemented.
- Local webhook is unauthenticated and not exposed to the internet by default. Before deploying publicly: configure authentication/signature verification, rate limits, HTTPS, restricted access, appropriate PII retention, provider privacy settings, idempotency by source event ID and bounded backoff for transient errors.

## Test plan

Run offline graph and logic checks (requires Node.js; no credentials needed):

```bash
node tests/check-workflow.cjs
```

These checks use mocked API responses, not n8n itself. For live integration tests, send each payload in `tests/sample-inquiries.json` in order to the webhook. Use a clean test portal or fresh test emails. Verify the first and second results share the same contact ID, check the updated company in HubSpot, and confirm only sales cases send Slack messages. Verify an invalid input gets HTTP 400. Check failed runs after deliberately using a wrong test Slack channel or invalid test credential, then restore settings. Do not run destructive tests in a production portal.

## Production extension roadmap

- Normalize website, email, and WhatsApp inputs to a common event schema; authenticate sources and store source event IDs.
- Deal lookup/deduplication with agreed business keys and associations to contact/company; use a distinct idempotency strategy from contacts.
- Generate a draft response and save it through Gmail/Outlook, with human review before sending.
- Add a persistent review queue, an Error Trigger workflow, operational alerts, safe retry policy and monitoring. Use dedicated test accounts and document production deployment.

## References

- https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/
- https://developers.openai.com/api/docs/guides/structured-outputs
- https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/guide
- https://docs.slack.dev/reference/methods/chat.postMessage/

No access tokens or credentials are included. Never commit real API keys, credential exports, execution data or real customer information.

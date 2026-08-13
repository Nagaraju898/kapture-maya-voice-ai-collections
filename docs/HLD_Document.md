# Kapture Finance – Maya Voice AI Collections Agent
## High-Level Design Document

## 1. Objective and Scope

Maya is an automated outbound Voice AI Collections Agent for Kapture Finance. The implementation follows the supplied assignment: authenticate the customer before any debt disclosure, identify the customer's intent, collect a Promise-to-Pay (PTP) where appropriate, send a mock payment link, escalate hardship/disputes, and log the final disposition.

### Primary flow
`Telephony → Vapi → Deepgram STT → GPT-4o/GPT-4o-mini → Vapi tools → Mock Express API → Vapi → TTS → Customer`

### Non-goals
- Real loan servicing
- Real payment processing
- Real financial-data access
- Real debt collection decisions

The backend uses deterministic mock customer data for evaluation.

## 2. Pipeline and Latency Budget

| Hop | Target budget |
|---|---:|
| STT | ~200 ms |
| LLM first byte | ~400 ms |
| TTS synthesis | ~300 ms |
| Network/other overhead | ~200 ms |
| **Total** | **< 1.2 s** |

The target is taken directly from the assignment. Actual performance depends on Vapi, model, voice provider, network, telephony path, and runtime load.

## 3. System Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Telephony as Telephony / Web Call
    participant Vapi as Vapi Engine
    participant STT as Deepgram STT
    participant LLM as GPT-4o / GPT-4o-mini
    participant Server as Mock Express API
    participant TTS as ElevenLabs / Cartesia

    Customer->>Telephony: Answers call
    Telephony->>Vapi: Audio stream
    Vapi->>STT: Real-time audio
    STT-->>Vapi: Transcript
    Vapi->>LLM: State + transcript
    LLM-->>Vapi: Verification request
    Vapi->>TTS: Speech
    TTS-->>Customer: Ask verification
    Customer->>Vapi: Verification code
    Vapi->>LLM: Transcript
    LLM->>Server: verify_customer
    Server-->>LLM: verified true/false
    LLM-->>Vapi: Next response

    Note over Vapi,Server: Debt-sensitive actions are allowed only after server-side verification.

    LLM->>Server: log_promise_to_pay
    Server-->>LLM: PTP result
    LLM->>Server: send_payment_link
    Server-->>LLM: Link result
    LLM->>Server: mark_disposition
    Server-->>LLM: Logged
    LLM-->>Vapi: Closing message
    Vapi->>TTS: Final speech
    TTS-->>Customer: Goodbye
```

## 4. Conversation State Machine

States required by the assignment:
- `INIT`
- `AUTH_PENDING`
- `AUTHENTICATED`
- `NEGOTIATION`
- `PTP_COLLECTED`
- `ESCALATED`
- `CALL_ENDED`

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> AUTH_PENDING: Customer identified
    AUTH_PENDING --> AUTHENTICATED: verify_customer = success
    AUTH_PENDING --> CALL_ENDED: wrong person / failed auth / DNC
    AUTHENTICATED --> NEGOTIATION: debt disclosure allowed
    NEGOTIATION --> PTP_COLLECTED: valid PTP
    NEGOTIATION --> ESCALATED: hardship / dispute
    NEGOTIATION --> CALL_ENDED: already paid / DNC
    PTP_COLLECTED --> CALL_ENDED: disposition logged
    ESCALATED --> CALL_ENDED: escalation logged
```

### Critical transition rule
`AUTH_PENDING → AUTHENTICATED` is locked behind `verify_customer(status=success)`. The model must not treat a user's verbal assertion alone as authentication.

## 5. Intents and Entities

| Intent | Meaning |
|---|---|
| `Confirm_Identity` | Customer confirms they are Rahul Sharma |
| `Promise_To_Pay` | Customer commits to a date/amount |
| `Hardship_Claim` | Customer cannot pay due to hardship |
| `Dispute_Debt` | Customer disputes amount/debt |
| `Already_Paid` | Customer claims payment already made |
| `Request_DNC` | Customer asks not to be called |
| `Wrong_Person` | Call recipient is not the target |

| Entity | Type |
|---|---|
| `PTP_Date` | ISO-8601 date |
| `PTP_Amount` | Number |
| `Hardship_Reason` | String |
| `Verification_Code` | String |

## 6. Tool/API Specifications

### verify_customer
Request:
```json
{
  "account_id": "ACC-88392",
  "verification_code": "1234"
}
```
Response:
```json
{
  "verified": true,
  "message": "Identity verified successfully."
}
```

### log_promise_to_pay
Request:
```json
{
  "account_id": "ACC-88392",
  "ptp_date": "2026-08-14",
  "amount": 8499
}
```

### send_payment_link
Request:
```json
{
  "account_id": "ACC-88392",
  "channel": "SMS"
}
```

### escalate_to_agent
Request:
```json
{
  "account_id": "ACC-88392",
  "reason": "DISPUTE",
  "notes": "Customer disputes amount."
}
```

### mark_disposition
Request:
```json
{
  "account_id": "ACC-88392",
  "status": "PTP_AGREED",
  "notes": "Customer committed to pay on 2026-08-14."
}
```

## 7. Authentication and Data Safety

- No debt disclosure before successful verification.
- Do not disclose overdue amount, loan, EMI, or debt before authentication.
- Logs mask customer names where possible.
- Backend keeps only mock records for this assignment.
- Verification state is session-scoped in the mock server.
- Debt-sensitive tools reject unauthenticated requests.
- No real payment link is generated.

## 8. Compliance and Guardrails

The supplied assignment specifies:
- Calling window: 08:00–19:00 local time.
- No third-party debt disclosure without authentication.
- Immediate DNC handling.
- No unauthorized waivers above 10%.
- Respectful, non-threatening tone.

The demo must remain mock/sandboxed and must not be presented as a production collections system.

## 9. Edge Case Matrix

| Edge case | Agent behavior | Disposition |
|---|---|---|
| Wrong person | Ask if Rahul is available; if not, end | `WRONG_PERSON` |
| DNC | Acknowledge and end immediately | `DO_NOT_CALL` |
| Already paid | Capture payment timing/mode and log | `ALREADY_PAID` |
| Dispute | Escalate to human/resolution desk | `DISPUTED` |
| Hardship | Empathize and escalate | `HARDSHIP_ESCALATED` |
| Silent/voicemail | Two re-prompts then hang up | `NO_RESPONSE` |
| Abusive | One warning, then soft hangup | `NO_RESPONSE` |
| Language switch | Switch/fallback to Hindi/Hinglish while preserving state | Existing disposition |

## 10. Observability Metrics

- **Containment Rate:** percentage of calls resolved without human escalation.
- **PTP Rate:** percentage ending in a valid PTP.
- **First Call Resolution:** percentage of calls with valid final dispositions.
- Tool-call success/failure count.
- Verification success/failure rate.
- Average call duration.
- Average tool latency.
- No-input rate.

## 11. Failure Handling

If a tool fails:
1. Do not invent a success result.
2. Tell the customer the action could not be completed.
3. Escalate where appropriate.
4. Log the final disposition.

If verification fails, remain in `AUTH_PENDING`; never disclose debt details.

## 12. Deployment

Development:
`Node.js → localhost:3000 → ngrok → Vapi`

Demo deployment options allowed by the assignment include Render, Vercel, or ngrok. The simplest reproducible demo is Node.js locally plus ngrok.

## 13. Demo Script

### Happy path
- Maya: greeting.
- Rahul: confirms identity.
- Maya: requests verification code.
- Rahul: `1234`.
- Tool: verification succeeds.
- Maya: discloses ₹8,499 overdue by 12 days.
- Rahul: agrees to pay Friday.
- Tools: log PTP → send SMS link → mark disposition.
- Maya: closes politely.

### Edge path
- Authenticate.
- Customer says: “I already paid yesterday via UPI.”
- Maya captures payment mode/date.
- `mark_disposition(ALREADY_PAID)`.
- Maya closes.

## 14. Security Note

For an actual production deployment, the mock verification method must be replaced with a secure identity-verification mechanism and real access controls, audit logging, encryption, secrets management, consent/DNC systems, and regulatory/legal review. This assignment implementation deliberately uses mock data.

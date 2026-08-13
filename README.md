# Kapture Finance – Maya Voice AI Collections Agent

Automated outbound Voice AI Collections Agent built to the supplied Kapture assignment reference.

## Demo Video
Loom demonstration of the Maya Collections Voice AI agent.
The demo covers:
- Successful customer authentication
- Verification-before-debt-disclosure
- Promise-to-Pay flow
- Payment-link tool execution
- Final disposition logging
- Do-Not-Call edge case

**Demo Video:** https://www.loom.com/share/7169a36d71304fe5a5df049b838284c6


## Deliverables
- `docs/Kapture_Maya_HLD.pdf` – final HLD document
- `docs/HLD_Document.md` – source Markdown for the HLD
- `docs/System_Architecture.mmd` – Mermaid architecture/state diagrams
- `vapi/system_prompt.txt` – Vapi system prompt
- `vapi/tool_definitions.json` – custom function tool schemas
- `mock-server/server.js` – Express mock tool server with server-side auth guard
- `mock-server/package.json` – Node dependencies/scripts
- `mock-server/.env.example` – environment configuration
- `tests/test_cases.json` – evaluation matrix
- `tests/smoke-test.js` – local webhook smoke tests

## 1. Prerequisites
- Node.js 18+
- Vapi account
- ngrok (or another public HTTPS tunnel)
- Optional: Vapi phone number/Twilio number for outbound phone testing

## 2. Run the mock server
```bash
cd mock-server
npm install
npm start
```

Health check:
```bash
curl http://localhost:3000/health
```

Expected:
```json
{"status":"ok","service":"kapture-maya-mock-server"}
```

## 3. Expose the webhook
```bash
ngrok http 3000
```
Use:
`https://<your-ngrok-host>/webhook`

Vapi supports public server URLs for function calls; its current docs also support function-level or assistant-level server URLs. See the official Vapi docs referenced in the HLD.

## 4. Configure Vapi
Create an Assistant and configure:
- Transcriber: Deepgram Nova-2
- Model: GPT-4o cluster
- Temperature: 0.1
- Voice: ElevenLabs or Cartesia
- First message from `vapi/system_prompt.txt`
- System prompt from `vapi/system_prompt.txt`
- Functions from `vapi/tool_definitions.json`
- Function server URL: your public `/webhook` URL

For the assignment's web demo, use Vapi's web call/Talk-to-Assistant option. For phone testing, attach a phone number and make an outbound call.

## 5. Test locally
```bash
cd mock-server
npm test
```

## 6. Required demo scenarios
### Happy path
1. Rahul confirms identity.
2. Maya asks for last four PAN digits/year of birth.
3. `verify_customer` returns success.
4. Maya discloses ₹8,499 / 12 DPD.
5. Rahul commits to pay Friday.
6. Maya calls `log_promise_to_pay` and `send_payment_link`.
7. Maya logs `PTP_AGREED` and closes.

### Edge path
Test at least one of:
- Already paid
- Dispute
- Hardship
- Do-not-call
- Wrong person
- No input

## Important compliance implementation
The system prompt enforces the conversation state, but the mock server also enforces the critical authentication boundary: debt-sensitive actions are rejected unless the account has been successfully verified during the current session. This prevents a model mistake from directly bypassing the intended auth gate.

This project uses mock data only. Do not connect it to real customer financial records for the assignment demo.

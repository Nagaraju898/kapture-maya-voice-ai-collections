'use strict';

const express = require('express');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.PORT || 3000);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';

const customers = {
  'ACC-88392': {
    account_id: 'ACC-88392',
    customer_name: 'Rahul Sharma',
    loan_type: 'Personal Loan',
    overdue_amount: 8499,
    dpd: 12,
    valid_codes: ['1234', '1995']
  }
};

// In-memory session state is sufficient for the assignment demo.
// Production should use a durable, access-controlled store keyed to the call/session ID.
const sessions = new Map();
const auditLog = [];

function maskName(name) {
  if (!name) return 'Unknown';
  const parts = name.split(' ');
  return parts.map((p) => p.length <= 1 ? '*' : `${p[0]}${'*'.repeat(Math.min(4, p.length - 1))}`).join(' ');
}

function getSessionId(req, args) {
  return req.body?.message?.call?.id || req.body?.message?.call?.callId || args?.call_id || 'demo-session';
}

function getSession(req, args) {
  const id = getSessionId(req, args);
  if (!sessions.has(id)) sessions.set(id, { verifiedAccounts: new Set(), createdAt: new Date().toISOString() });
  return { id, session: sessions.get(id) };
}

function isVerified(session, accountId) {
  return session.verifiedAccounts.has(accountId);
}

function requireVerified(session, accountId) {
  return isVerified(session, accountId)
    ? null
    : { success: false, error: 'AUTH_REQUIRED', message: 'Customer must be successfully verified before this action.' };
}

function logAudit(event, data) {
  auditLog.push({
    timestamp: new Date().toISOString(),
    event,
    ...data
  });
}

function checkSecret(req) {
  if (!WEBHOOK_SECRET) return true;
  const supplied = req.get('x-webhook-secret') || '';
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(WEBHOOK_SECRET));
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'kapture-maya-mock-server' });
});

app.get('/debug/audit', (_req, res) => {
  res.json({ count: auditLog.length, events: auditLog });
});

app.post('/webhook', (req, res) => {
  if (!checkSecret(req)) {
    return res.status(401).json({ error: 'Unauthorized webhook request' });
  }

  const message = req.body?.message;

  if (!message || message.type !== 'tool-calls') {
    return res.status(200).json({ status: 'acknowledged' });
  }

  const calls = Array.isArray(message.toolCalls)
    ? message.toolCalls
    : Array.isArray(message.toolCallList)
      ? message.toolCallList
      : [];

  const results = calls.map((toolCall) => {
    const name = toolCall?.function?.name || toolCall?.name;
    let args = toolCall?.function?.arguments ?? toolCall?.parameters ?? {};
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { args = {}; }
    }

    const callId = toolCall?.id || toolCall?.toolCall?.id || `call-${Date.now()}`;
    const { id: sessionId, session } = getSession(req, args);
    let result;

    try {
      switch (name) {
        case 'verify_customer': {
          const customer = customers[args.account_id];
          const code = String(args.verification_code ?? '').trim();
          const verified = Boolean(customer && customer.valid_codes.includes(code));
          if (verified) session.verifiedAccounts.add(args.account_id);
          logAudit('verify_customer', {
            session_id: sessionId,
            account_id: args.account_id,
            verified
          });
          result = verified
            ? { verified: true, message: 'Identity verified successfully.' }
            : { verified: false, message: 'Verification failed. Incorrect or invalid verification information.' };
          break;
        }

        case 'log_promise_to_pay': {
          const guard = requireVerified(session, args.account_id);
          if (guard) { result = guard; break; }
          const amount = Number(args.amount);
          if (!Number.isFinite(amount) || amount <= 0) {
            result = { success: false, error: 'INVALID_AMOUNT', message: 'PTP amount must be a positive number.' };
            break;
          }
          result = {
            success: true,
            ptp_id: `PTP-${crypto.randomInt(1000, 10000)}`,
            confirmed_date: args.ptp_date,
            amount
          };
          logAudit('log_promise_to_pay', { session_id: sessionId, account_id: args.account_id, amount, ptp_date: args.ptp_date });
          break;
        }

        case 'send_payment_link': {
          const guard = requireVerified(session, args.account_id);
          if (guard) { result = guard; break; }
          result = {
            success: true,
            link_sent: true,
            message: `Mock payment link sent via ${args.channel}.`
          };
          logAudit('send_payment_link', { session_id: sessionId, account_id: args.account_id, channel: args.channel });
          break;
        }

        case 'escalate_to_agent': {
          const guard = requireVerified(session, args.account_id);
          if (guard) { result = guard; break; }
          result = {
            success: true,
            escalation_id: `ESC-${crypto.randomInt(1000, 10000)}`,
            reason: args.reason,
            message: 'Case routed to the appropriate human/resolution desk.'
          };
          logAudit('escalate_to_agent', { session_id: sessionId, account_id: args.account_id, reason: args.reason });
          break;
        }

        case 'mark_disposition': {
          // DNC and WRONG_PERSON may be logged without authentication; other debt-related
          // dispositions require successful authentication.
          const unrestricted = ['DO_NOT_CALL', 'WRONG_PERSON', 'NO_RESPONSE'];
          if (!unrestricted.includes(args.status)) {
            const guard = requireVerified(session, args.account_id);
            if (guard) { result = guard; break; }
          }
          result = {
            success: true,
            disposition_logged: args.status,
            timestamp: new Date().toISOString()
          };
          logAudit('mark_disposition', {
            session_id: sessionId,
            account_id: args.account_id,
            status: args.status,
            notes: args.notes || ''
          });
          break;
        }

        default:
          result = { success: false, error: 'UNKNOWN_FUNCTION', message: `Unknown function: ${name}` };
      }
    } catch (error) {
      console.error(error);
      result = { success: false, error: 'SERVER_ERROR', message: 'The requested action could not be completed.' };
    }

    console.log(`[Tool Call] ${name}`, { sessionId, args });
    return {
      name,
      toolCallId: callId,
      result: JSON.stringify(result)
    };
  });

  return res.status(200).json({ results });
});

app.listen(PORT, () => {
  console.log(`Kapture Maya Mock Server running on port ${PORT}`);
  console.log(`Health: http://localhost:${PORT}/health`);
});

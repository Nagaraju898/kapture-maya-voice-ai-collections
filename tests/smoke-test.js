'use strict';

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const serverPath = path.join(__dirname, '..', 'mock-server', 'server.js');
const child = spawn(process.execPath, [serverPath], { stdio: ['ignore', 'pipe', 'pipe'] });

function request(pathname, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port: 3000,
      path: pathname,
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));

    const health = await request('/health');
    if (health.status !== 200 || health.body.status !== 'ok') throw new Error('Health check failed');

    const sessionCall = { id: 'SMOKE-CALL-001' };
    const verify = await request('/webhook', {
      message: {
        type: 'tool-calls',
        call: sessionCall,
        toolCalls: [{ id: 'tc-1', function: { name: 'verify_customer', arguments: { account_id: 'ACC-88392', verification_code: '1234' } } }]
      }
    });
    const verifyResult = JSON.parse(verify.body.results[0].result);
    if (!verifyResult.verified) throw new Error('Verification should succeed');

    const ptp = await request('/webhook', {
      message: {
        type: 'tool-calls',
        call: sessionCall,
        toolCalls: [{ id: 'tc-2', function: { name: 'log_promise_to_pay', arguments: { account_id: 'ACC-88392', ptp_date: '2026-08-14', amount: 8499 } } }]
      }
    });
    const ptpResult = JSON.parse(ptp.body.results[0].result);
    if (!ptpResult.success) throw new Error('PTP should succeed after auth');

    const unauthorized = await request('/webhook', {
      message: {
        type: 'tool-calls',
        call: { id: 'SMOKE-CALL-UNAUTH' },
        toolCalls: [{ id: 'tc-3', function: { name: 'send_payment_link', arguments: { account_id: 'ACC-88392', channel: 'SMS' } } }]
      }
    });
    const unauthorizedResult = JSON.parse(unauthorized.body.results[0].result);
    if (unauthorizedResult.error !== 'AUTH_REQUIRED') throw new Error('Unauthenticated action was not blocked');

    console.log('All smoke tests passed.');
    child.kill();
  } catch (error) {
    console.error('Smoke test failed:', error.message);
    child.kill();
    process.exitCode = 1;
  }
})();

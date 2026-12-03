// QA5: 100 requests with no token, a bad token, an expired token, a wrong role, or another
// organization's object. Every one must be rejected with 401 or 403 (and is logged by the service).
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { api, allTokens, submit } = require('../helpers');

test('QA5: 100 unauthorized requests are all rejected with 401 or 403', async () => {
  const t = await allTokens();
  const own = await submit(t.officer);
  const pid = own.body.proposalId;
  const expired = jwt.sign({ sub: 'OFF-0093', role: 'officer', orgId: 'ORG-017' }, process.env.JWT_SECRET || 'x', { algorithm: 'HS256', expiresIn: -10, issuer: 'faqsilica-gateway' });
  const forged = jwt.sign({ sub: 'OFF-0093', role: 'saso', orgId: null }, 'not-the-real-secret', { algorithm: 'HS256', issuer: 'faqsilica-gateway' });

  const cases = [
    () => api(null, 'GET', '/aaws/proposals'),                                                     // no token -> 401
    () => api('garbage.token.value', 'GET', '/aaws/proposals'),                                    // malformed -> 401
    () => api(expired, 'GET', '/aaws/proposals'),                                                  // expired -> 401
    () => api(forged, 'POST', `/aaws/proposals/${pid}/decisions`, { decision: 'APPROVE' }),         // forged role -> 401
    () => api(t.officer, 'POST', `/aaws/proposals/${pid}/decisions`, { decision: 'APPROVE' }),      // officer approving -> 403
    () => api(t.officer, 'POST', '/fbs/disbursements/DSB-00001/release'),                           // officer releasing -> 403
    () => api(t.cashier, 'POST', '/aaws/proposals', { title: 'x' }),                                // cashier submitting -> 403
    () => api(t.otherOfficer, 'GET', `/aaws/proposals/${pid}`),                                     // other org's object -> 403
    () => api(t.otherOfficer, 'GET', '/fbs/funds/ORG-017/balance'),                                 // other org's fund -> 403
    () => api(t.officer, 'GET', '/admin/users'),                                                    // non-admin -> 403
  ];
  const statuses = [];
  for (let i = 0; i < 100; i++) statuses.push((await cases[i % cases.length]()).status);
  const rejected = statuses.filter((s) => s === 401 || s === 403).length;
  console.log(`QA5 result: ${rejected}/100 rejected (401: ${statuses.filter((s) => s === 401).length}, 403: ${statuses.filter((s) => s === 403).length})`);
  assert.equal(rejected, 100, `unexpected statuses: ${[...new Set(statuses)].join(', ')}`);
});

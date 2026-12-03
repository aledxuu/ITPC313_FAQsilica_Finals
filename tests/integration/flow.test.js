// End-to-end integration flows FR-1 to FR-9 through the gateway. Needs the stack running.
const test = require('node:test');
const assert = require('node:assert/strict');
const { api, waitFor, submit, newProposal, submitAndApprove, allTokens, randomUUID } = require('../helpers');

let t;
test.before(async () => { t = await allTokens(); });

test('FR-1: organization details come from SORS, not from the officer', async () => {
  const r = await submit(t.officer);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.orgId, 'ORG-017');
  assert.match(r.body.orgName, /Computer Science Society/);
  assert.equal(r.body.status, 'PENDING_ADVISER');
});

test('FR-1: extra fields such as orgName in the request are rejected by the contract', async () => {
  const r = await submit(t.officer, { ...newProposal(), orgName: 'Typed by hand' });
  assert.equal(r.status, 400);
});

test('FR-2: officer of a non-accredited organization is refused', async () => {
  const mara = await require('../helpers').login('officer.mara');
  const r = await submit(mara);
  assert.equal(r.status, 422);
  assert.match(r.body.message, /ORGANIZATION_NOT_ACCREDITED/);
});

test('FR-2: officer whose enrollment is on hold (SIS) is refused', async () => {
  const carlo = await require('../helpers').login('officer.carlo');
  const r = await submit(carlo);
  assert.equal(r.status, 422);
  assert.match(r.body.message, /ON_HOLD/);
});

test('FR-3: budget above the available fund is rejected at submission', async () => {
  const r = await submit(t.officer, newProposal({ amount: 499999 }));
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'over_budget');
});

test('Idempotency-Key: the same key twice returns the same proposal', async () => {
  const key = randomUUID();
  const a = await api(t.officer, 'POST', '/aaws/proposals', newProposal(), { 'Idempotency-Key': key });
  const b = await api(t.officer, 'POST', '/aaws/proposals', newProposal(), { 'Idempotency-Key': key });
  assert.equal(a.status, 201);
  assert.equal(b.body.proposalId, a.body.proposalId);
});

test('FR-4: approvals go in order and record who decided', async () => {
  const s = await submit(t.officer);
  const id = s.body.proposalId;
  const early = await api(t.saso, 'POST', `/aaws/proposals/${id}/decisions`, { decision: 'APPROVE' });
  assert.equal(early.status, 409, 'SASO cannot approve before the adviser');
  const a = await api(t.adviser, 'POST', `/aaws/proposals/${id}/decisions`, { decision: 'APPROVE', remarks: 'Complete' });
  assert.equal(a.body.status, 'PENDING_DEAN');
  const detail = await api(t.officer, 'GET', `/aaws/proposals/${id}`);
  assert.equal(detail.body.steps[0].decidedBy, 'ADV-0017');
  assert.ok(detail.body.steps[0].decidedAt);
});

test('FR-4: a returned proposal stops the chain', async () => {
  const s = await submit(t.officer);
  const r = await api(t.adviser, 'POST', `/aaws/proposals/${s.body.proposalId}/decisions`, { decision: 'RETURN', remarks: 'Add venue permit' });
  assert.equal(r.body.status, 'RETURNED');
  const again = await api(t.dean, 'POST', `/aaws/proposals/${s.body.proposalId}/decisions`, { decision: 'APPROVE' });
  assert.equal(again.status, 409);
});

test('FR-5 to FR-8: approval -> disbursement -> release -> liquidation, with no re-entry', async () => {
  const before = await api(t.finance, 'GET', '/fbs/funds/ORG-017/balance');
  const id = await submitAndApprove(t, 2000);

  // FR-5: FBS creates the disbursement from the event and earmarks the amount
  const d = await waitFor(async () => {
    const r = await api(t.finance, 'GET', `/fbs/disbursements?proposalId=${id}`);
    return r.body.length ? r.body[0] : null;
  });
  assert.equal(d.amount, 2000);
  assert.equal(d.requestedByOfficerId, 'OFF-0093');
  const mid = await api(t.finance, 'GET', '/fbs/funds/ORG-017/balance');
  assert.equal(mid.body.earmarked - before.body.earmarked, 2000);

  // FR-6: cashier releases; AAWS status follows the fund.released event
  const rel = await api(t.cashier, 'POST', `/fbs/disbursements/${d.disbursementId}/release`);
  assert.equal(rel.status, 200);
  assert.match(rel.body.voucherNo, /^CV-\d{4}-\d{5,}$/);
  const twice = await api(t.cashier, 'POST', `/fbs/disbursements/${d.disbursementId}/release`);
  assert.equal(twice.status, 409);
  await waitFor(async () => (await api(t.officer, 'GET', `/aaws/proposals/${id}`)).body.status === 'FUNDS_RELEASED');

  // FR-8: liquidation
  const liq = await api(t.officer, 'POST', `/fbs/disbursements/${d.disbursementId}/liquidation`, { receiptsTotal: 1980.5 });
  assert.equal(liq.status, 201, JSON.stringify(liq.body));
  await waitFor(async () => (await api(t.officer, 'GET', `/aaws/proposals/${id}`)).body.status === 'LIQUIDATION_PENDING');
  const conf = await api(t.finance, 'POST', `/fbs/disbursements/${d.disbursementId}/liquidation/confirm`);
  assert.equal(conf.status, 200);
  await waitFor(async () => (await api(t.officer, 'GET', `/aaws/proposals/${id}`)).body.status === 'LIQUIDATED');

  // QA6 / Objective 5: every transition is in the audit trail with actor, time, old and new state
  const h = await api(t.saso, 'GET', `/aaws/proposals/${id}/history`);
  const statuses = h.body.entries.map((e) => e.newStatus);
  assert.deepEqual(statuses, ['PENDING_ADVISER', 'PENDING_DEAN', 'PENDING_SASO', 'APPROVED_AWAITING_RELEASE', 'FUNDS_RELEASED', 'LIQUIDATION_PENDING', 'LIQUIDATED']);
  for (const e of h.body.entries) {
    assert.ok(e.actor && e.at && e.newStatus);
  }
});

test('FR-9: admin lists and assigns roles; others may not', async () => {
  const list = await api(t.admin, 'GET', '/admin/users');
  assert.equal(list.status, 200);
  assert.ok(list.body.find((u) => u.username === 'saso.dela'));
  const denied = await api(t.officer, 'GET', '/admin/users');
  assert.equal(denied.status, 403);
});

test('API1: an officer cannot read another organization\'s proposal', async () => {
  const s = await submit(t.officer);
  const r = await api(t.otherOfficer, 'GET', `/aaws/proposals/${s.body.proposalId}`);
  assert.equal(r.status, 403);
});

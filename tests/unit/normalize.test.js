// ETL reconciliation of the inconsistent SORS export (minimum requirement 4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeOrgCode, normalizeStatus, parseAmount, reconcile } = require('../../services/fbs/src/etl/normalize');

test('organization codes are normalized to ORG-NNN', () => {
  for (const raw of ['org-17', 'ORG17', ' org 017 ', 'ORG-017', 'Org_17']) assert.equal(normalizeOrgCode(raw), 'ORG-017');
  for (const raw of ['ORG-0X', '', 'CLUB-17', 'ORG-0000', 'ORG-000']) assert.equal(normalizeOrgCode(raw), null);
});

test('statuses and amounts are normalized', () => {
  assert.equal(normalizeStatus('a'), 'ACTIVE');
  assert.equal(normalizeStatus('Accredited'), 'ACTIVE');
  assert.equal(normalizeStatus('P'), 'PROBATION');
  assert.equal(normalizeStatus('lapsed'), 'EXPIRED');
  assert.equal(parseAmount('PHP 50,000.00'), 50000);
  assert.equal(parseAmount('₱8,000'), 8000);
  assert.equal(parseAmount(''), null);
});

test('reconcile keeps the latest row per organization and reports rejects', () => {
  const { accepted, rejected } = reconcile([
    { _line: 2, org_code: 'org-17', accreditation: 'active', fund_balance: '48500', exported_at: '2026-10-01' },
    { _line: 3, org_code: 'ORG17', accreditation: 'A', fund_balance: '50000', exported_at: '2026-11-15' },
    { _line: 4, org_code: 'ORG-0X', accreditation: 'A', fund_balance: '1', exported_at: '2026-11-15' },
  ]);
  assert.deepEqual(accepted.map((a) => [a.orgId, a.balance]), [['ORG-017', 50000]]);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].line, 4);
});

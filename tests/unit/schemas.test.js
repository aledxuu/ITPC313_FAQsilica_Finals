// QA8 and ADR-006: canonical payloads carry only the fields the schema defines.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');
const { validate, validateEvent } = require('../../shared/validate');

const good = {
  proposalId: 'PRP-2026-0042',
  orgId: 'ORG-017',
  amount: 12500,
  currency: 'PHP',
  submittedByOfficerId: 'OFF-0093',
  approvedAt: '2026-12-02T09:15:21+08:00',
};
const envelope = (data, eventType = 'activity.approved') => ({
  eventId: randomUUID(), eventType, schemaVersion: '1.0', occurredAt: new Date().toISOString(), correlationId: 'PRP-2026-0042', data,
});

test('a valid activity.approved passes', () => {
  assert.equal(validateEvent(envelope(good)).ok, true);
});

test('QA8: extra personal data (student number, name) is rejected', () => {
  for (const extra of [{ studentId: '2023-00451' }, { officerName: 'Ora Santos' }]) {
    const r = validate('activity-fund-request', { ...good, ...extra });
    assert.equal(r.ok, false);
    assert.match(r.errors.join(' '), /additional properties/);
  }
});

test('bad formats are rejected', () => {
  assert.equal(validate('activity-fund-request', { ...good, orgId: 'org-17' }).ok, false);
  assert.equal(validate('activity-fund-request', { ...good, amount: -5 }).ok, false);
  assert.equal(validate('activity-fund-request', { ...good, currency: 'USD' }).ok, false);
});

test('envelope must carry a UUID eventId and a known eventType', () => {
  assert.equal(validateEvent({ ...envelope(good), eventId: 'abc' }).ok, false);
  assert.equal(validateEvent({ ...envelope(good), eventType: 'activity.deleted' }).ok, false);
});

test('canonical Organization and Officer schemas', () => {
  assert.equal(validate('organization', { orgId: 'ORG-017', orgName: 'CS Society', accreditationStatus: 'ACTIVE', adviserName: 'A', college: 'CCS' }).ok, true);
  assert.equal(validate('officer', { officerId: 'OFF-0093', orgId: 'ORG-017', officerName: 'O', position: 'President', active: true, studentId: 'x' }).ok, false);
});

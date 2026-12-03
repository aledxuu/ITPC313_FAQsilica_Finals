// Unit tests for the approval state machine (no stack needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const wf = require('../../services/aaws/src/workflow');

test('approval chain is Adviser -> Dean -> SASO', () => {
  let s = wf.INITIAL_STATUS;
  assert.equal(s, 'PENDING_ADVISER');
  s = wf.decide(s, 'adviser', 'APPROVE').newStatus;
  assert.equal(s, 'PENDING_DEAN');
  s = wf.decide(s, 'dean', 'APPROVE').newStatus;
  assert.equal(s, 'PENDING_SASO');
  const last = wf.decide(s, 'saso', 'APPROVE');
  assert.equal(last.newStatus, 'APPROVED_AWAITING_RELEASE');
  assert.equal(last.finalApproval, true);
});

test('only the role at the current step may decide', () => {
  assert.throws(() => wf.decide('PENDING_ADVISER', 'saso', 'APPROVE'), { code: 'wrong_step', status: 409 });
  assert.throws(() => wf.decide('PENDING_DEAN', 'adviser', 'APPROVE'), { code: 'wrong_step' });
});

test('RETURN at any step ends the chain', () => {
  for (const [status, role] of [['PENDING_ADVISER', 'adviser'], ['PENDING_DEAN', 'dean'], ['PENDING_SASO', 'saso']]) {
    const r = wf.decide(status, role, 'RETURN');
    assert.equal(r.newStatus, 'RETURNED');
    assert.equal(r.finalApproval, false);
  }
  assert.throws(() => wf.decide('RETURNED', 'adviser', 'APPROVE'), { code: 'not_pending' });
});

test('finance events move the status only from the expected state', () => {
  assert.equal(wf.afterFinanceEvent('APPROVED_AWAITING_RELEASE', 'fund.released', {}), 'FUNDS_RELEASED');
  assert.equal(wf.afterFinanceEvent('FUNDS_RELEASED', 'fund.released', {}), null, 'a late duplicate does nothing');
  assert.equal(wf.afterFinanceEvent('FUNDS_RELEASED', 'liquidation.submitted', { status: 'PENDING' }), 'LIQUIDATION_PENDING');
  assert.equal(wf.afterFinanceEvent('LIQUIDATION_PENDING', 'liquidation.submitted', { status: 'LIQUIDATED' }), 'LIQUIDATED');
  assert.equal(wf.afterFinanceEvent('PENDING_DEAN', 'fund.released', {}), null);
});

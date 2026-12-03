// Approval chain as a small state machine: Adviser -> Dean -> SASO (final approver).
// Pure functions, unit-tested in tests/unit/workflow.test.js.
const STEPS = [
  { order: 1, role: 'adviser', status: 'PENDING_ADVISER' },
  { order: 2, role: 'dean', status: 'PENDING_DEAN' },
  { order: 3, role: 'saso', status: 'PENDING_SASO' },
];

const STATUS = {
  PENDING_ADVISER: 'PENDING_ADVISER',
  PENDING_DEAN: 'PENDING_DEAN',
  PENDING_SASO: 'PENDING_SASO',
  RETURNED: 'RETURNED',
  APPROVED_AWAITING_RELEASE: 'APPROVED_AWAITING_RELEASE',
  FUNDS_RELEASED: 'FUNDS_RELEASED',
  LIQUIDATION_PENDING: 'LIQUIDATION_PENDING',
  LIQUIDATED: 'LIQUIDATED',
};

const INITIAL_STATUS = STEPS[0].status;

function currentStep(status) {
  return STEPS.find((s) => s.status === status) || null;
}

// Returns { newStatus, step, finalApproval } or throws { status, code, message }.
function decide(status, role, decision) {
  const step = currentStep(status);
  if (!step) {
    throw Object.assign(new Error(`Proposal is ${status}; no approval is pending`), { status: 409, code: 'not_pending' });
  }
  if (step.role !== role) {
    throw Object.assign(new Error(`This proposal is waiting for the ${step.role}, not the ${role}`), { status: 409, code: 'wrong_step' });
  }
  if (decision === 'RETURN') return { newStatus: STATUS.RETURNED, step, finalApproval: false };
  if (decision !== 'APPROVE') throw Object.assign(new Error('decision must be APPROVE or RETURN'), { status: 400, code: 'bad_decision' });
  const next = STEPS.find((s) => s.order === step.order + 1);
  return next
    ? { newStatus: next.status, step, finalApproval: false }
    : { newStatus: STATUS.APPROVED_AWAITING_RELEASE, step, finalApproval: true };
}

// Status changes driven by FBS events. Returns the new status, or null to ignore the event.
function afterFinanceEvent(status, eventType, data) {
  if (eventType === 'fund.released' && status === STATUS.APPROVED_AWAITING_RELEASE) return STATUS.FUNDS_RELEASED;
  if (eventType === 'liquidation.submitted') {
    if (data.status === 'PENDING' && status === STATUS.FUNDS_RELEASED) return STATUS.LIQUIDATION_PENDING;
    if (data.status === 'LIQUIDATED' && [STATUS.FUNDS_RELEASED, STATUS.LIQUIDATION_PENDING].includes(status)) return STATUS.LIQUIDATED;
  }
  return null;
}

module.exports = { STEPS, STATUS, INITIAL_STATUS, currentStep, decide, afterFinanceEvent };

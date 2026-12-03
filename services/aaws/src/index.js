// AAWS: receives activity proposals and routes them Adviser -> Dean -> SASO.
// Calls SORS, SIS and FBS over REST; publishes events through the outbox; consumes FBS events.
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { Pool } = require('pg');
const OpenApiValidator = require('express-openapi-validator');
const { verifyJwt, authorize, sameOrgOrPrivileged } = require('../shared/auth');
const { healthRoutes, requestLog, errorHandler, HttpError } = require('../shared/http');
const { Bus, log } = require('../shared/messaging');
const { addToOutbox, startRelay, markProcessed } = require('../shared/outbox');
const { validate } = require('../shared/validate');
const wf = require('./workflow');
const sors = require('./adapters/sors');
const sis = require('./adapters/sis');
const fbs = require('./adapters/fbs');

const SERVICE = 'aaws';
const PORT = Number(process.env.PORT || 3002);
const OPENAPI_DIR = process.env.OPENAPI_DIR || path.join(__dirname, '..', 'contracts', 'openapi');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const bus = new Bus({ url: process.env.AMQP_URL, service: SERVICE }).start();

const app = express();
app.use(helmet());
app.use(express.json({ limit: '100kb' }));
healthRoutes(app, { service: SERVICE, pool, bus });
app.use(requestLog(SERVICE));
app.use(verifyJwt);
// Request validation against the OpenAPI contract runs after the role check on each route,
// so a caller without the right role gets 403 before learning anything about the contract.
const contract = OpenApiValidator.middleware({ apiSpec: path.join(OPENAPI_DIR, 'aaws.yaml'), validateRequests: true, validateResponses: false, validateSecurity: false });

const toProposal = (r) => ({
  proposalId: r.id,
  orgId: r.org_id,
  orgName: r.org_name,
  title: r.title,
  description: r.description,
  activityDate: r.activity_date instanceof Date ? r.activity_date.toISOString().slice(0, 10) : r.activity_date,
  venue: r.venue,
  amount: Number(r.amount),
  currency: 'PHP',
  submittedByOfficerId: r.submitted_by,
  status: r.status,
  disbursementId: r.disbursement_id,
  voucherNo: r.voucher_no,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

async function inTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// One status change = one audit row + one status-changed event, in the caller's transaction.
async function recordTransition(client, { proposal, actor, actorRole, action, oldStatus, newStatus }) {
  await client.query(
    'INSERT INTO audit_log (proposal_id, actor, actor_role, action, old_status, new_status) VALUES ($1,$2,$3,$4,$5,$6)',
    [proposal.id, actor, actorRole, action, oldStatus, newStatus]
  );
  await addToOutbox(client, {
    eventType: 'activity.status-changed',
    correlationId: proposal.id,
    data: { proposalId: proposal.id, oldStatus, newStatus, actorRole, recipientOfficerId: proposal.submitted_by },
  });
}

// S5 / FR-1, FR-2, FR-3: submit a proposal
app.post('/proposals', authorize('officer'), contract, async (req, res, next) => {
  try {
    const key = req.get('Idempotency-Key');
    const officerId = req.user.sub;

    // Same Idempotency-Key from the same officer -> return the proposal already created (API6)
    const prior = await pool.query(
      'SELECT p.* FROM idempotency_key k JOIN proposal p ON p.id = k.proposal_id WHERE k.key = $1 AND k.officer_id = $2',
      [key, officerId]
    );
    if (prior.rows.length) return res.status(201).json(toProposal(prior.rows[0]));

    // FR-2: officer active, organization accredited, student enrolled
    const elig = await sors.checkEligibility(officerId);
    if (!elig.eligible) throw new HttpError(422, 'not_eligible', `Submission refused: ${elig.reason}`);
    if (elig.orgId !== req.user.orgId) throw new HttpError(403, 'forbidden', 'Token organization does not match the registry');
    const enrolled = await sis.isEnrolled(elig.studentId); // student number used here only, never stored
    if (!enrolled.enrolled) throw new HttpError(422, 'not_enrolled', `Submission refused: officer enrollment status is ${enrolled.status}`);

    // FR-1: organization details come from SORS, not typed by the officer
    const org = await sors.getOrganization(elig.orgId);

    // FR-3: budget check before any approver sees it
    const available = await fbs.getAvailableBalance(org.orgId);
    if (req.body.amount > available) {
      throw new HttpError(422, 'over_budget', `Requested budget PHP ${req.body.amount.toFixed(2)} exceeds available fund PHP ${available.toFixed(2)}`);
    }

    const created = await inTx(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO proposal (org_id, org_name, title, description, activity_date, venue, amount, submitted_by, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [org.orgId, org.orgName, req.body.title, req.body.description || null, req.body.activityDate, req.body.venue, req.body.amount, officerId, wf.INITIAL_STATUS]
      );
      const p = rows[0];
      for (const s of wf.STEPS) {
        await client.query('INSERT INTO approval_step (proposal_id, step_order, role) VALUES ($1,$2,$3)', [p.id, s.order, s.role]);
      }
      await client.query('INSERT INTO idempotency_key (key, officer_id, proposal_id) VALUES ($1,$2,$3)', [key, officerId, p.id]);
      await recordTransition(client, { proposal: p, actor: officerId, actorRole: 'officer', action: 'SUBMIT', oldStatus: null, newStatus: p.status });
      return p;
    });
    res.status(201).json(toProposal(created));
  } catch (e) { next(e); }
});

app.get('/proposals', authorize('officer', 'adviser', 'dean', 'saso', 'admin'), contract, async (req, res, next) => {
  try {
    const where = [];
    const params = [];
    if (['officer', 'adviser'].includes(req.user.role)) { params.push(req.user.orgId); where.push(`org_id = $${params.length}`); }
    if (req.query.status) { params.push(req.query.status); where.push(`status = $${params.length}`); }
    if (req.query.pendingForMe === 'true') {
      const step = wf.STEPS.find((s) => s.role === req.user.role);
      params.push(step ? step.status : '__none__');
      where.push(`status = $${params.length}`);
    }
    const sql = `SELECT * FROM proposal ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 100`;
    const { rows } = await pool.query(sql, params);
    res.json(rows.map(toProposal));
  } catch (e) { next(e); }
});

async function loadVisibleProposal(req, id, client = pool) {
  const { rows } = await client.query(`SELECT * FROM proposal WHERE id = $1 ${client === pool ? '' : 'FOR UPDATE'}`, [id]);
  if (!rows.length) throw new HttpError(404, 'not_found', 'Proposal not found');
  if (!sameOrgOrPrivileged(req.user, rows[0].org_id)) throw new HttpError(403, 'forbidden', 'You may only view proposals of your own organization');
  return rows[0];
}

app.get('/proposals/:proposalId', authorize('officer', 'adviser', 'dean', 'saso', 'admin'), contract, async (req, res, next) => {
  try {
    const p = await loadVisibleProposal(req, req.params.proposalId);
    const steps = await pool.query('SELECT step_order, role, decision, decided_by, decided_at, remarks FROM approval_step WHERE proposal_id = $1 ORDER BY step_order', [p.id]);
    res.json({
      ...toProposal(p),
      steps: steps.rows.map((s) => ({
        order: s.step_order,
        role: s.role,
        decision: s.decision,
        decidedBy: s.decided_by,
        decidedAt: s.decided_at ? s.decided_at.toISOString() : null,
        remarks: s.remarks,
      })),
    });
  } catch (e) { next(e); }
});

// S6 / FR-4, FR-5: approve or return at the current step
app.post('/proposals/:proposalId/decisions', authorize('adviser', 'dean', 'saso'), contract, async (req, res, next) => {
  try {
    const result = await inTx(async (client) => {
      const p = await loadVisibleProposal(req, req.params.proposalId, client);
      let outcome;
      try {
        outcome = wf.decide(p.status, req.user.role, req.body.decision);
      } catch (err) {
        throw new HttpError(err.status, err.code, err.message);
      }
      await client.query(
        'UPDATE approval_step SET decision = $3, decided_by = $4, decided_at = now(), remarks = $5 WHERE proposal_id = $1 AND step_order = $2',
        [p.id, outcome.step.order, req.body.decision, req.user.sub, req.body.remarks || null]
      );
      const upd = await client.query('UPDATE proposal SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [p.id, outcome.newStatus]);
      await recordTransition(client, { proposal: p, actor: req.user.sub, actorRole: req.user.role, action: req.body.decision, oldStatus: p.status, newStatus: outcome.newStatus });

      if (outcome.finalApproval) {
        const data = {
          proposalId: p.id,
          orgId: p.org_id,
          amount: Number(p.amount),
          currency: 'PHP',
          submittedByOfficerId: p.submitted_by,
          approvedAt: new Date().toISOString(),
        };
        const check = validate('activity-fund-request', data); // producer-side check (ADR-006)
        if (!check.ok) throw new Error('activity.approved payload failed schema: ' + check.errors.join('; '));
        await addToOutbox(client, { eventType: 'activity.approved', correlationId: p.id, data });
      }
      return upd.rows[0];
    });
    res.json(toProposal(result));
  } catch (e) { next(e); }
});

// S7 / QA6: audit trail
app.get('/proposals/:proposalId/history', authorize('officer', 'adviser', 'dean', 'saso', 'admin'), contract, async (req, res, next) => {
  try {
    const p = await loadVisibleProposal(req, req.params.proposalId);
    const { rows } = await pool.query('SELECT actor, actor_role, action, old_status, new_status, at FROM audit_log WHERE proposal_id = $1 ORDER BY id', [p.id]);
    res.json({
      proposalId: p.id,
      entries: rows.map((r) => ({ actor: r.actor, actorRole: r.actor_role, action: r.action, oldStatus: r.old_status, newStatus: r.new_status, at: r.at.toISOString() })),
    });
  } catch (e) { next(e); }
});

// FR-6, FR-8: status follows finance events. Idempotent (processed_messages).
async function onFinanceEvent(message) {
  const d = message.data;
  await inTx(async (client) => {
    if (!(await markProcessed(client, message.eventId))) {
      log('info', 'duplicate_skipped', { eventId: message.eventId });
      return;
    }
    const { rows } = await client.query('SELECT * FROM proposal WHERE id = $1 FOR UPDATE', [d.proposalId]);
    if (!rows.length) throw new Error(`Unknown proposal ${d.proposalId}`); // retried, then dead-lettered
    const p = rows[0];
    const newStatus = wf.afterFinanceEvent(p.status, message.eventType, d);
    if (!newStatus) {
      log('warn', 'event_ignored_for_status', { eventId: message.eventId, status: p.status, eventType: message.eventType });
      return;
    }
    await client.query(
      'UPDATE proposal SET status = $2, disbursement_id = COALESCE($3, disbursement_id), voucher_no = COALESCE($4, voucher_no), updated_at = now() WHERE id = $1',
      [p.id, newStatus, d.disbursementId || null, d.voucherNo || null]
    );
    const actorRole = message.eventType === 'fund.released' ? 'cashier' : d.status === 'LIQUIDATED' ? 'finance' : 'officer';
    await recordTransition(client, { proposal: p, actor: 'FBS', actorRole, action: message.eventType, oldStatus: p.status, newStatus });
  });
}
bus.consume('aaws.fund-released', ['fund.released'], onFinanceEvent);
bus.consume('aaws.liquidation', ['liquidation.submitted'], onFinanceEvent);

startRelay({ pool, bus });
app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'No such route' }));
app.use(errorHandler(SERVICE));
app.listen(PORT, () => console.log(JSON.stringify({ level: 'info', event: 'listening', service: SERVICE, port: PORT })));

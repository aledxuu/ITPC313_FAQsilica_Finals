// FBS: organization fund balances, disbursements, release and liquidation.
// Consumes activity.approved; publishes fund.released and liquidation.submitted (via outbox).
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { Pool } = require('pg');
const OpenApiValidator = require('express-openapi-validator');
const { verifyJwt, authorize, sameOrgOrPrivileged } = require('../shared/auth');
const { healthRoutes, requestLog, errorHandler, HttpError } = require('../shared/http');
const { Bus, log } = require('../shared/messaging');
const { addToOutbox, startRelay, markProcessed } = require('../shared/outbox');

const SERVICE = 'fbs';
const PORT = Number(process.env.PORT || 3003);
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
const contract = OpenApiValidator.middleware({ apiSpec: path.join(OPENAPI_DIR, 'fbs.yaml'), validateRequests: true, validateResponses: false, validateSecurity: false });

const money = (v) => Number(v);
const toDisbursement = (r) => ({
  disbursementId: r.id,
  proposalId: r.proposal_id,
  orgId: r.org_ref,
  amount: money(r.amount),
  requestedByOfficerId: r.requested_by,
  approvedAt: r.approved_at.toISOString(),
  status: r.status,
  voucherNo: r.voucher_no,
  releasedAt: r.released_at ? r.released_at.toISOString() : null,
  liquidationStatus: r.liquidation_status,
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

// S4: budget check used by AAWS at submission (QA2)
app.get('/funds/:orgId/balance', authorize('service', 'finance', 'officer', 'saso'), contract, async (req, res, next) => {
  try {
    if (!sameOrgOrPrivileged(req.user, req.params.orgId)) throw new HttpError(403, 'forbidden', 'You may only view your own organization');
    const { rows } = await pool.query('SELECT * FROM fund WHERE org_ref = $1', [req.params.orgId]);
    if (!rows.length) throw new HttpError(404, 'not_found', 'No fund for this organization');
    const f = rows[0];
    res.json({
      orgId: f.org_ref,
      balance: money(f.balance),
      earmarked: money(f.earmarked),
      available: money(f.balance) - money(f.earmarked),
      currency: 'PHP',
    });
  } catch (e) { next(e); }
});

app.get('/disbursements', authorize('finance', 'cashier', 'saso', 'admin'), contract, async (req, res, next) => {
  try {
    const params = [];
    let sql = 'SELECT * FROM disbursement';
    if (req.query.proposalId) { params.push(req.query.proposalId); sql += ' WHERE proposal_id = $1'; }
    else if (req.query.status) { params.push(req.query.status); sql += ' WHERE status = $1'; }
    sql += ' ORDER BY created_at DESC LIMIT 100';
    const { rows } = await pool.query(sql, params);
    res.json(rows.map(toDisbursement));
  } catch (e) { next(e); }
});

app.get('/disbursements/:disbursementId', authorize('finance', 'cashier', 'saso', 'admin', 'officer'), contract, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM disbursement WHERE id = $1', [req.params.disbursementId]);
    if (!rows.length) throw new HttpError(404, 'not_found', 'Disbursement not found');
    if (!sameOrgOrPrivileged(req.user, rows[0].org_ref)) throw new HttpError(403, 'forbidden', 'Not your organization');
    res.json(toDisbursement(rows[0]));
  } catch (e) { next(e); }
});

// S8: Cashier marks funds as released (mocked cash/check release)
app.post('/disbursements/:disbursementId/release', authorize('cashier'), contract, async (req, res, next) => {
  try {
    const result = await inTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM disbursement WHERE id = $1 FOR UPDATE', [req.params.disbursementId]);
      if (!rows.length) throw new HttpError(404, 'not_found', 'Disbursement not found');
      const d = rows[0];
      if (d.status === 'RELEASED') throw new HttpError(409, 'already_released', 'Funds for this disbursement were already released');
      const voucher = await client.query("SELECT fmt_id('CV-' || to_char(now(), 'YYYY') || '-', nextval('voucher_seq'), 5) AS no");
      const upd = await client.query(
        "UPDATE disbursement SET status = 'RELEASED', voucher_no = $2, released_at = now() WHERE id = $1 RETURNING *",
        [d.id, voucher.rows[0].no]
      );
      await client.query(
        'UPDATE fund SET balance = balance - $2, earmarked = earmarked - $2, updated_at = now() WHERE org_ref = $1',
        [d.org_ref, d.amount]
      );
      const r = upd.rows[0];
      await addToOutbox(client, {
        eventType: 'fund.released',
        correlationId: r.proposal_id,
        data: {
          disbursementId: r.id,
          proposalId: r.proposal_id,
          orgId: r.org_ref,
          amount: money(r.amount),
          releasedAt: r.released_at.toISOString(),
          voucherNo: r.voucher_no,
          requestedByOfficerId: r.requested_by,
        },
      });
      return toDisbursement(r);
    });
    res.json(result);
  } catch (e) { next(e); }
});

// S9: officer submits liquidation after the activity
app.post('/disbursements/:disbursementId/liquidation', authorize('officer'), contract, async (req, res, next) => {
  try {
    const result = await inTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM disbursement WHERE id = $1 FOR UPDATE', [req.params.disbursementId]);
      if (!rows.length) throw new HttpError(404, 'not_found', 'Disbursement not found');
      const d = rows[0];
      if (d.org_ref !== req.user.orgId) throw new HttpError(403, 'forbidden', 'Not your organization');
      if (d.status !== 'RELEASED') throw new HttpError(409, 'not_released', 'Funds have not been released yet');
      if (d.liquidation_status) throw new HttpError(409, 'already_submitted', 'Liquidation was already submitted');
      const upd = await client.query(
        "UPDATE disbursement SET liquidation_status = 'PENDING', receipts_total = $2 WHERE id = $1 RETURNING *",
        [d.id, req.body.receiptsTotal]
      );
      await addToOutbox(client, {
        eventType: 'liquidation.submitted',
        correlationId: d.proposal_id,
        data: { disbursementId: d.id, proposalId: d.proposal_id, status: 'PENDING' },
      });
      return toDisbursement(upd.rows[0]);
    });
    res.status(201).json(result);
  } catch (e) { next(e); }
});

// Finance confirms the liquidation, closing the request
app.post('/disbursements/:disbursementId/liquidation/confirm', authorize('finance'), contract, async (req, res, next) => {
  try {
    const result = await inTx(async (client) => {
      const { rows } = await client.query('SELECT * FROM disbursement WHERE id = $1 FOR UPDATE', [req.params.disbursementId]);
      if (!rows.length) throw new HttpError(404, 'not_found', 'Disbursement not found');
      const d = rows[0];
      if (d.liquidation_status !== 'PENDING') throw new HttpError(409, 'not_pending', 'No pending liquidation to confirm');
      const upd = await client.query("UPDATE disbursement SET liquidation_status = 'LIQUIDATED' WHERE id = $1 RETURNING *", [d.id]);
      await addToOutbox(client, {
        eventType: 'liquidation.submitted',
        correlationId: d.proposal_id,
        data: { disbursementId: d.id, proposalId: d.proposal_id, status: 'LIQUIDATED' },
      });
      return toDisbursement(upd.rows[0]);
    });
    res.json(result);
  } catch (e) { next(e); }
});

// FR-5: final approval -> disbursement request + earmark. Idempotent (QA4).
bus.consume('fbs.activity-approved', ['activity.approved'], async (message) => {
  const d = message.data;
  await inTx(async (client) => {
    const fresh = await markProcessed(client, message.eventId);
    if (!fresh) {
      log('info', 'duplicate_skipped', { eventId: message.eventId, proposalId: d.proposalId });
      return;
    }
    const ins = await client.query(
      `INSERT INTO disbursement (proposal_id, org_ref, amount, requested_by, approved_at)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (proposal_id) DO NOTHING RETURNING id`,
      [d.proposalId, d.orgId, d.amount, d.submittedByOfficerId, d.approvedAt]
    );
    if (ins.rowCount === 1) {
      await client.query('UPDATE fund SET earmarked = earmarked + $2, updated_at = now() WHERE org_ref = $1', [d.orgId, d.amount]);
      log('info', 'disbursement_created', { disbursementId: ins.rows[0].id, proposalId: d.proposalId, latencyMs: Date.now() - Date.parse(message.occurredAt) });
    }
  });
});

startRelay({ pool, bus });
app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'No such route' }));
app.use(errorHandler(SERVICE));
app.listen(PORT, () => console.log(JSON.stringify({ level: 'info', event: 'listening', service: SERVICE, port: PORT })));

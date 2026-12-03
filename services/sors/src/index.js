// SORS: master record of accredited organizations and their officers.
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { Pool } = require('pg');
const OpenApiValidator = require('express-openapi-validator');
const { verifyJwt, authorize, sameOrgOrPrivileged } = require('../shared/auth');
const { healthRoutes, requestLog, errorHandler, HttpError } = require('../shared/http');
const { validate } = require('../shared/validate');

const SERVICE = 'sors';
const PORT = Number(process.env.PORT || 3001);
const OPENAPI_DIR = process.env.OPENAPI_DIR || path.join(__dirname, '..', 'contracts', 'openapi');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const app = express();
app.use(helmet());
app.use(express.json({ limit: '100kb' }));
healthRoutes(app, { service: SERVICE, pool });
app.use(requestLog(SERVICE));
app.use(verifyJwt);
// Request validation against the OpenAPI contract runs after the role check on each route,
// so a caller without the right role gets 403 before learning anything about the contract.
const contract = OpenApiValidator.middleware({ apiSpec: path.join(OPENAPI_DIR, 'sors.yaml'), validateRequests: true, validateResponses: false, ignoreUndocumented: false, validateSecurity: false });

// Adapter: SORS column names -> canonical Organization (Part 9.3)
const toOrganization = (r) => ({
  orgId: r.org_code,
  orgName: r.name,
  accreditationStatus: r.accr_status,
  adviserName: r.adviser_name,
  college: r.college,
});
const toOfficer = (r) => ({
  officerId: r.officer_id,
  orgId: r.org_code,
  officerName: r.full_name,
  position: r.position,
  active: r.active,
});

app.get('/organizations/:orgId', authorize('officer', 'adviser', 'dean', 'saso', 'admin', 'service'), contract, async (req, res, next) => {
  try {
    if (!sameOrgOrPrivileged(req.user, req.params.orgId)) throw new HttpError(403, 'forbidden', 'You may only view your own organization');
    const { rows } = await pool.query('SELECT * FROM organization WHERE org_code = $1', [req.params.orgId]);
    if (!rows.length) throw new HttpError(404, 'not_found', 'Organization not found');
    const org = toOrganization(rows[0]);
    const check = validate('organization', org);
    if (!check.ok) throw new Error('Canonical Organization failed schema: ' + check.errors.join('; '));
    res.json(org);
  } catch (e) { next(e); }
});

app.get('/organizations/:orgId/officers', authorize('officer', 'adviser', 'saso', 'admin', 'service'), contract, async (req, res, next) => {
  try {
    if (!sameOrgOrPrivileged(req.user, req.params.orgId)) throw new HttpError(403, 'forbidden', 'You may only view your own organization');
    const { rows } = await pool.query('SELECT * FROM officer WHERE org_code = $1 ORDER BY officer_id', [req.params.orgId]);
    res.json(rows.map(toOfficer));
  } catch (e) { next(e); }
});

// Used by AAWS before a proposal is accepted. Returns the student number to the service
// role only, so AAWS can ask SIS about enrollment without storing the number.
app.get('/officers/:officerId/eligibility', authorize('service'), contract, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.*, g.accr_status FROM officer o JOIN organization g ON g.org_code = o.org_code WHERE o.officer_id = $1`,
      [req.params.officerId]
    );
    if (!rows.length) throw new HttpError(404, 'not_found', 'Officer not found');
    const r = rows[0];
    let reason = 'OK';
    if (!r.active) reason = 'OFFICER_INACTIVE';
    else if (r.accr_status !== 'ACTIVE') reason = 'ORGANIZATION_NOT_ACCREDITED';
    res.json({ officerId: r.officer_id, orgId: r.org_code, eligible: reason === 'OK', reason, studentId: r.student_no });
  } catch (e) { next(e); }
});

app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'No such route' }));
app.use(errorHandler(SERVICE));
app.listen(PORT, () => console.log(JSON.stringify({ level: 'info', event: 'listening', service: SERVICE, port: PORT })));

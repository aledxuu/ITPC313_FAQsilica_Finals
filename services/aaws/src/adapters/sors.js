// SORS client. Maps HTTP results to what the workflow needs.
const { callService, HttpError } = require('../../shared/http');
const BASE = process.env.SORS_URL || 'http://sors:3001';

async function getOrganization(orgId) {
  const r = await callService('aaws', `${BASE}/organizations/${encodeURIComponent(orgId)}`);
  if (r.status === 404) throw new HttpError(422, 'unknown_organization', 'Your organization is not in the registry');
  if (r.status !== 200) throw new HttpError(502, 'upstream_error', `SORS returned ${r.status}`);
  return r.body;
}

async function checkEligibility(officerId) {
  const r = await callService('aaws', `${BASE}/officers/${encodeURIComponent(officerId)}/eligibility`);
  if (r.status === 404) return { eligible: false, reason: 'OFFICER_NOT_IN_REGISTRY' };
  if (r.status !== 200) throw new HttpError(502, 'upstream_error', `SORS returned ${r.status}`);
  return r.body;
}

module.exports = { getOrganization, checkEligibility };

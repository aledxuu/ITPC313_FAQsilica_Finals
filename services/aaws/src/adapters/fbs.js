// FBS client: budget check at submission (FR-3, QA2).
const { callService, HttpError } = require('../../shared/http');
const BASE = process.env.FBS_URL || 'http://fbs:3003';

async function getAvailableBalance(orgId) {
  const r = await callService('aaws', `${BASE}/funds/${encodeURIComponent(orgId)}/balance`);
  if (r.status === 404) throw new HttpError(422, 'no_fund', 'Your organization has no activity fund on record');
  if (r.status !== 200) throw new HttpError(502, 'upstream_error', `FBS returned ${r.status}`);
  return r.body.available;
}

module.exports = { getAvailableBalance };

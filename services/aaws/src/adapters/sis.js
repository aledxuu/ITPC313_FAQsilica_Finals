// SIS adapter (QA7). The workflow only ever calls isEnrolled(). To swap the mocked SIS for the
// school's real SIS, change this file (URL and response mapping) and nothing else.
const { callService, HttpError } = require('../../shared/http');
const BASE = process.env.SIS_URL || 'http://sis-mock:3004';

async function isEnrolled(studentId) {
  const r = await callService('aaws', `${BASE}/students/${encodeURIComponent(studentId)}/status`);
  if (r.status === 404) return { enrolled: false, status: 'UNKNOWN' };
  if (r.status !== 200) throw new HttpError(502, 'upstream_error', `SIS returned ${r.status}`);
  return { enrolled: r.body.enrollmentStatus === 'ENROLLED', status: r.body.enrollmentStatus };
}

module.exports = { isEnrolled };

// Provider contract tests: real responses from SORS, FBS and AAWS must match the response schemas
// in contracts/openapi/*.yaml that the consumers (AAWS adapters, clients) were written against.
// Needs the stack running and the same JWT_SECRET as .env (to act as the "service" role).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const SwaggerParser = require('@apidevtools/swagger-parser');
const Ajv = require('ajv');
const addFormats = require('ajv-formats');
const jwt = require('jsonwebtoken');
const { api, allTokens, submit } = require('../helpers');

const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
const specs = {};
const serviceToken = () =>
  jwt.sign({ sub: 'contract-test', role: 'service', orgId: null }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m', issuer: 'faqsilica-gateway' });

async function check(service, route, method, status, body) {
  const op = specs[service].paths[route][method];
  const schema = op.responses[String(status)].content['application/json'].schema;
  const ok = ajv.validate(schema, body);
  assert.ok(ok, `${service} ${method.toUpperCase()} ${route} ${status} does not match contract: ${ajv.errorsText()}`);
}

let t;
test.before(async () => {
  assert.ok(process.env.JWT_SECRET, 'Set JWT_SECRET to the value in .env');
  for (const s of ['sors', 'fbs', 'aaws']) specs[s] = await SwaggerParser.dereference(path.join(__dirname, '..', '..', 'contracts', 'openapi', `${s}.yaml`));
  t = await allTokens();
});

test('SORS GET /organizations/{orgId}', async () => {
  const r = await api(serviceToken(), 'GET', '/sors/organizations/ORG-017');
  assert.equal(r.status, 200);
  await check('sors', '/organizations/{orgId}', 'get', 200, r.body);
});

test('SORS GET /organizations/{orgId}/officers', async () => {
  const r = await api(serviceToken(), 'GET', '/sors/organizations/ORG-017/officers');
  assert.equal(r.status, 200);
  await check('sors', '/organizations/{orgId}/officers', 'get', 200, r.body);
});

test('SORS GET /officers/{officerId}/eligibility (service only)', async () => {
  const r = await api(serviceToken(), 'GET', '/sors/officers/OFF-0093/eligibility');
  assert.equal(r.status, 200);
  await check('sors', '/officers/{officerId}/eligibility', 'get', 200, r.body);
  const asOfficer = await api(t.officer, 'GET', '/sors/officers/OFF-0093/eligibility');
  assert.equal(asOfficer.status, 403);
});

test('FBS GET /funds/{orgId}/balance', async () => {
  const r = await api(serviceToken(), 'GET', '/fbs/funds/ORG-017/balance');
  assert.equal(r.status, 200);
  await check('fbs', '/funds/{orgId}/balance', 'get', 200, r.body);
});

test('FBS GET /disbursements', async () => {
  const r = await api(t.finance, 'GET', '/fbs/disbursements');
  assert.equal(r.status, 200);
  await check('fbs', '/disbursements', 'get', 200, r.body);
});

test('AAWS POST /proposals, GET /proposals/{id}, GET /proposals/{id}/history', async () => {
  const s = await submit(t.officer);
  assert.equal(s.status, 201);
  await check('aaws', '/proposals', 'post', 201, s.body);
  const g = await api(t.officer, 'GET', `/aaws/proposals/${s.body.proposalId}`);
  await check('aaws', '/proposals/{proposalId}', 'get', 200, g.body);
  const h = await api(t.officer, 'GET', `/aaws/proposals/${s.body.proposalId}/history`);
  await check('aaws', '/proposals/{proposalId}/history', 'get', 200, h.body);
});

test('Error bodies follow the shared Error schema', async () => {
  const r = await api(t.officer, 'GET', '/aaws/proposals/PRP-2099-9999');
  assert.equal(r.status, 404);
  await check('aaws', '/proposals/{proposalId}', 'get', 404, r.body);
});

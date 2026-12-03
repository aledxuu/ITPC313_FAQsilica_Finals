// Helpers for tests that run against the live stack (docker compose up).
const BASE = process.env.GATEWAY_URL || 'http://localhost:8080';
const PASSWORD = process.env.DEMO_PASSWORD || 'change-me-demo-password';
const { randomUUID } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Tokens are cached for 10 minutes across test files, because the gateway allows only
// 10 logins per minute per username (OWASP API2 control) and the suites log in often.
const CACHE = path.join(os.tmpdir(), 'faqsilica-test-tokens.json');
function readCache() {
  try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return {}; }
}

async function login(username) {
  const cache = readCache();
  const key = `${BASE}|${username}`;
  if (cache[key] && cache[key].until > Date.now()) return cache[key].token;
  const res = await fetch(`${BASE}/api/v1/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  if (res.status === 429) throw new Error(`Login rate limit hit for ${username}; wait one minute and run again`);
  if (res.status !== 200) throw new Error(`Login failed for ${username}: ${res.status} (is DEMO_PASSWORD set to the value in .env?)`);
  const token = (await res.json()).accessToken;
  fs.writeFileSync(CACHE, JSON.stringify({ ...readCache(), [key]: { token, until: Date.now() + 10 * 60 * 1000 } }));
  return token;
}

async function api(token, method, path, body, extraHeaders = {}) {
  const headers = { Accept: 'application/json', ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}

async function waitFor(check, { timeoutMs = 15000, intervalMs = 250 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > until) throw new Error('Timed out waiting for condition');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function newProposal(overrides = {}) {
  return {
    title: 'Intercollegiate Coding Challenge 2026',
    description: 'Synthetic test proposal',
    activityDate: '2026-12-12',
    venue: 'DWCL Audio-Visual Room',
    amount: 1500,
    ...overrides,
  };
}

async function submit(token, body = newProposal()) {
  return api(token, 'POST', '/aaws/proposals', body, { 'Idempotency-Key': randomUUID() });
}

// Officer submits; adviser, dean and SASO approve. Returns the proposal id.
async function submitAndApprove(tokens, amount = 1500) {
  const s = await submit(tokens.officer, newProposal({ amount }));
  if (s.status !== 201) throw new Error(`submit failed ${s.status} ${JSON.stringify(s.body)}`);
  const id = s.body.proposalId;
  for (const role of ['adviser', 'dean', 'saso']) {
    const d = await api(tokens[role], 'POST', `/aaws/proposals/${id}/decisions`, { decision: 'APPROVE', remarks: `ok by ${role}` });
    if (d.status !== 200) throw new Error(`${role} approve failed ${d.status} ${JSON.stringify(d.body)}`);
  }
  return id;
}

async function allTokens() {
  const [officer, adviser, dean, saso, finance, cashier, admin, otherOfficer] = await Promise.all(
    ['officer.ora', 'adviser.ben', 'dean.cruz', 'saso.dela', 'finance.lim', 'cashier.ruiz', 'admin.root', 'officer.rina'].map(login)
  );
  return { officer, adviser, dean, saso, finance, cashier, admin, otherOfficer };
}

module.exports = { BASE, login, api, waitFor, newProposal, submit, submitAndApprove, allTokens, randomUUID };

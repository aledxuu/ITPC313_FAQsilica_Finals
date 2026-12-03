// QA3 and the broker-down scenario.
//   node tests/failure/service-down.js --service fbs --count 20
//   node tests/failure/service-down.js --service rabbitmq --count 10
// Prepares `count` proposals up to the SASO step, stops the container, gives the SASO final
// approval to all of them while it is down, starts it again, and measures how long it takes
// until every approval has its disbursement in FBS. (A new submission needs FBS for the budget
// check, so submissions are prepared before the outage; that refusal is FR-3 working as designed.)
// Run from the host (needs the docker CLI). Override STOP_CMD / START_CMD to use other tooling.
const { execSync } = require('child_process');
const { allTokens, submit, newProposal, api, waitFor } = require('../helpers');

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const service = arg('service', 'fbs');
const count = Number(arg('count', 20));
const stopCmd = process.env.STOP_CMD || `docker compose stop ${service}`;
const startCmd = process.env.START_CMD || `docker compose start ${service}`;

(async () => {
  const t = await allTokens();
  const pending = [];
  for (let i = 0; i < count; i++) {
    const s = await submit(t.officer, newProposal({ amount: 1 }));
    if (s.status !== 201) throw new Error(`submit failed ${s.status} ${JSON.stringify(s.body)}`);
    for (const role of ['adviser', 'dean']) await api(t[role], 'POST', `/aaws/proposals/${s.body.proposalId}/decisions`, { decision: 'APPROVE' });
    pending.push(s.body.proposalId);
  }
  console.log(`Prepared ${pending.length} proposals waiting for SASO.`);
  console.log(`Stopping ${service}: ${stopCmd}`);
  execSync(stopCmd, { stdio: 'inherit' });
  await new Promise((r) => setTimeout(r, 2000));
  const ids = [];
  const errors = [];
  for (const id of pending) {
    const d = await api(t.saso, 'POST', `/aaws/proposals/${id}/decisions`, { decision: 'APPROVE' });
    if (d.status === 200) ids.push(id); else errors.push(`${d.status} ${JSON.stringify(d.body)}`);
  }
  console.log(`${ids.length}/${count} proposals reached final approval while ${service} was down` + (errors.length ? ` (${errors.length} errors, first: ${errors[0]})` : ''));
  console.log(`Starting ${service}: ${startCmd}`);
  const restoredAt = Date.now();
  execSync(startCmd, { stdio: 'inherit' });
  const found = new Set();
  try {
    await waitFor(async () => {
      for (const id of ids) {
        if (found.has(id)) continue;
        const r = await api(t.finance, 'GET', `/fbs/disbursements?proposalId=${id}`);
        if (r.status === 200 && r.body.length === 1) found.add(id);
      }
      return found.size === ids.length;
    }, { timeoutMs: 180000, intervalMs: 1000 });
  } catch { /* report below */ }
  const drainSeconds = (Date.now() - restoredAt) / 1000;
  const result = {
    test: `${service} down during final approval`,
    approvalsWhileDown: ids.length,
    disbursementsCreated: found.size,
    lost: ids.length - found.size,
    secondsToDrainAfterRestore: +drainSeconds.toFixed(1),
    targetSeconds: 60,
    pass: found.size === ids.length && ids.length === count && drainSeconds <= 60,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });

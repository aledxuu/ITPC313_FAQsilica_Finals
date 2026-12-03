// Load test for QA1 and QA2 (no extra tools needed: plain Node 20+).
//   node tests/load/load.js --scenario qa2 --vus 50 --duration 60
//   node tests/load/load.js --scenario qa1 --vus 50 --duration 60
// Before running, set RATE_LIMIT_PER_MIN=100000 and RATE_LIMIT_IP_PER_MIN=100000 in .env and
// restart the gateway (docker compose up -d gateway). Otherwise the limits answer 429, because all
// virtual users come from one machine and share a few demo accounts. Set them back afterwards.
// Any answer other than 201/422 (qa2) counts as an error, and the run fails if there are errors.
//
// qa2: officers submit proposals; latency = time to get accept (201) or reject (422) back.
// qa1: each virtual user submits, the adviser, dean and SASO approve, then the script polls FBS
//      every 100 ms until the disbursement exists; latency = SASO approval response -> disbursement visible.
const fs = require('fs');
const path = require('path');
const { allTokens, login, submit, newProposal, api } = require('../helpers');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const scenario = arg('scenario', 'qa2');
const vus = Number(arg('vus', 50));
const durationS = Number(arg('duration', 60));
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null; };

(async () => {
  const t = await allTokens();
  const officers = [t.officer, await login('officer.paolo')];
  const latencies = [];
  const statuses = {};
  const until = Date.now() + durationS * 1000;

  async function vu(n) {
    const officer = officers[n % officers.length];
    while (Date.now() < until) {
      if (scenario === 'qa2') {
        const t0 = performance.now();
        const r = await submit(officer, newProposal({ amount: 1 }));
        const ms = performance.now() - t0;
        statuses[r.status] = (statuses[r.status] || 0) + 1;
        if (r.status === 201 || r.status === 422) latencies.push(ms);
        else if (r.status === 429) { console.error('429 rate limited: raise the limits as described at the top of this file'); process.exit(2); }
      } else {
        const s = await submit(officer, newProposal({ amount: 1 }));
        statuses[s.status] = (statuses[s.status] || 0) + 1;
        if (s.status !== 201) continue;
        const id = s.body.proposalId;
        let ok = true;
        for (const role of ['adviser', 'dean', 'saso']) {
          const d = await api(t[role], 'POST', `/aaws/proposals/${id}/decisions`, { decision: 'APPROVE' });
          if (d.status !== 200) { ok = false; statuses[`decision_${d.status}`] = (statuses[`decision_${d.status}`] || 0) + 1; break; }
        }
        if (!ok) continue;
        const t0 = performance.now();
        for (;;) {
          const r = await api(t.finance, 'GET', `/fbs/disbursements?proposalId=${id}`);
          if (r.status === 200 && r.body.length) break;
          if (performance.now() - t0 > 30000) { statuses.timeout = (statuses.timeout || 0) + 1; break; }
          await new Promise((res) => setTimeout(res, 100));
        }
        latencies.push(performance.now() - t0);
      }
    }
  }
  console.log(`Running ${scenario} with ${vus} virtual users for ${durationS} s...`);
  await Promise.all(Array.from({ length: vus }, (_, i) => vu(i)));
  const target = scenario === 'qa1' ? 3000 : 2000;
  const errors = Object.entries(statuses).filter(([k]) => !['201', '422'].includes(k)).reduce((a, [, v]) => a + v, 0);
  const result = {
    scenario,
    virtualUsers: vus,
    durationSeconds: durationS,
    samples: latencies.length,
    statusCounts: statuses,
    p50ms: Math.round(pct(latencies, 50)),
    p95ms: Math.round(pct(latencies, 95)),
    maxms: Math.round(latencies.reduce((a, b) => (b > a ? b : a), 0)),
    targetP95ms: target,
    errors,
    pass: errors === 0 && pct(latencies, 95) <= target,
    ranAt: new Date().toISOString(),
  };
  console.log(JSON.stringify(result, null, 2));
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${scenario}-${Date.now()}.json`), JSON.stringify(result, null, 2));
  process.exit(result.pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });

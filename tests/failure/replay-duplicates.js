// QA4: publish the SAME activity.approved message 1,000 times (plus 10 copies with new event ids
// for the same proposal). FBS must create exactly one disbursement and earmark the amount once.
//   npm run failure:replay            (from the host, with AMQP_URL pointing at the broker)
//   docker compose run --rm tools npm run failure:replay
const amqp = require('amqplib');
const { randomUUID } = require('crypto');
const { login, api, waitFor } = require('../helpers');

(async () => {
  const url = process.env.AMQP_URL || 'amqp://localhost:5672';
  const proposalId = `PRP-2099-${String(Math.floor(Math.random() * 9000) + 1000)}`;
  const amount = 1;
  const finance = await login('finance.lim');
  const before = (await api(finance, 'GET', '/fbs/funds/ORG-021/balance')).body.earmarked;

  const message = {
    eventId: randomUUID(),
    eventType: 'activity.approved',
    schemaVersion: '1.0',
    occurredAt: new Date().toISOString(),
    correlationId: proposalId,
    data: { proposalId, orgId: 'ORG-021', amount, currency: 'PHP', submittedByOfficerId: 'OFF-0110', approvedAt: new Date().toISOString() },
  };
  const conn = await amqp.connect(url);
  const ch = await conn.createConfirmChannel();
  const send = (m) => ch.publish('sao.events', 'activity.approved', Buffer.from(JSON.stringify(m)), { persistent: true, messageId: m.eventId, contentType: 'application/json' });
  for (let i = 0; i < 1000; i++) send(message);                               // same eventId x 1,000
  for (let i = 0; i < 10; i++) send({ ...message, eventId: randomUUID() });   // same proposal, new eventIds x 10
  await ch.waitForConfirms();
  await conn.close();
  console.log(`Published 1,010 copies for ${proposalId}. Waiting for FBS to drain the queue...`);

  await waitFor(async () => (await api(finance, 'GET', `/fbs/disbursements?proposalId=${proposalId}`)).body.length > 0, { timeoutMs: 60000 });
  await new Promise((r) => setTimeout(r, 5000)); // let the remaining duplicates arrive
  const list = (await api(finance, 'GET', `/fbs/disbursements?proposalId=${proposalId}`)).body;
  const after = (await api(finance, 'GET', '/fbs/funds/ORG-021/balance')).body.earmarked;
  const ok = list.length === 1 && Math.abs(after - before - amount) < 0.001;
  console.log(JSON.stringify({ test: 'QA4 duplicate delivery', proposalId, messagesPublished: 1010, disbursementsCreated: list.length, earmarkIncrease: +(after - before).toFixed(2), expectedEarmarkIncrease: amount, pass: ok }, null, 2));
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });

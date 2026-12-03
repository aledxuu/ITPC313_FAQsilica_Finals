// Poison message: an activity.approved that carries an extra personal-data field (studentId).
// The FBS consumer must reject it against the JSON Schema and dead-letter it at once, with no
// disbursement created and no retries.
const amqp = require('amqplib');
const { randomUUID } = require('crypto');
const { login, api } = require('../helpers');

(async () => {
  const url = process.env.AMQP_URL || 'amqp://localhost:5672';
  const proposalId = `PRP-2098-${String(Math.floor(Math.random() * 9000) + 1000)}`;
  const conn = await amqp.connect(url);
  const ch = await conn.createConfirmChannel();
  const dlqBefore = (await ch.checkQueue('fbs.activity-approved.dlq')).messageCount;
  const bad = {
    eventId: randomUUID(), eventType: 'activity.approved', schemaVersion: '1.0', occurredAt: new Date().toISOString(), correlationId: proposalId,
    data: { proposalId, orgId: 'ORG-021', amount: 1, currency: 'PHP', submittedByOfficerId: 'OFF-0110', approvedAt: new Date().toISOString(), studentId: '2022-00310' },
  };
  ch.publish('sao.events', 'activity.approved', Buffer.from(JSON.stringify(bad)), { persistent: true, messageId: bad.eventId });
  await ch.waitForConfirms();
  await new Promise((r) => setTimeout(r, 2000));
  const dlqAfter = (await ch.checkQueue('fbs.activity-approved.dlq')).messageCount;
  await conn.close();
  const finance = await login('finance.lim');
  const created = (await api(finance, 'GET', `/fbs/disbursements?proposalId=${proposalId}`)).body.length;
  const ok = dlqAfter === dlqBefore + 1 && created === 0;
  console.log(JSON.stringify({ test: 'poison message', dlqBefore, dlqAfter, disbursementsCreated: created, pass: ok }, null, 2));
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });

// Dead-letter queue tool.
//   npm run dlq:list                         -> message count of every *.dlq queue
//   npm run dlq:replay -- fbs.activity-approved.dlq   -> republish its messages to sao.events
// Fix the cause first (for example, a service that was failing). Consumers are idempotent,
// so replaying a message that was already processed does nothing.
const amqp = require('amqplib');

const QUEUES = ['fbs.activity-approved', 'aaws.fund-released', 'aaws.liquidation', 'notif.status-changed', 'notif.fund-released'];

(async () => {
  const conn = await amqp.connect(process.env.AMQP_URL || 'amqp://localhost:5672');
  const ch = await conn.createConfirmChannel();
  if (process.argv.includes('--list')) {
    for (const q of QUEUES) {
      try { console.log(`${q}.dlq\t${(await ch.checkQueue(`${q}.dlq`)).messageCount}`); } catch { console.log(`${q}.dlq\t(not declared yet)`); }
    }
  } else {
    const dlq = process.argv[2];
    if (!dlq || !dlq.endsWith('.dlq')) throw new Error('usage: npm run dlq:replay -- <queue>.dlq');
    let n = 0;
    for (;;) {
      const msg = await ch.get(dlq, { noAck: false });
      if (!msg) break;
      let routingKey;
      try { routingKey = JSON.parse(msg.content.toString()).eventType; } catch { routingKey = null; }
      if (!routingKey) { console.log('Skipping a message that is not valid JSON; it stays in the DLQ'); ch.nack(msg, false, true); break; }
      const headers = { ...(msg.properties.headers || {}) };
      delete headers['x-retry-count'];
      delete headers['x-death'];
      ch.publish('sao.events', routingKey, msg.content, { persistent: true, messageId: msg.properties.messageId, contentType: 'application/json', headers });
      await ch.waitForConfirms();
      ch.ack(msg);
      n++;
    }
    console.log(`Replayed ${n} message(s) from ${dlq}`);
  }
  await conn.close();
})().catch((e) => { console.error(e.message); process.exit(1); });

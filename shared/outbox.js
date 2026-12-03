// Transactional outbox (ADR-005).
// addToOutbox() is called inside the same database transaction as the business change.
// startRelay() publishes unsent rows to RabbitMQ every 500 ms and marks them sent.
// If the broker is down, rows stay unsent and are published when it comes back.
const { randomUUID } = require('crypto');
const { log } = require('./messaging');

async function addToOutbox(client, { eventType, correlationId, data }) {
  const message = {
    eventId: randomUUID(),
    eventType,
    schemaVersion: '1.0',
    occurredAt: new Date().toISOString(),
    correlationId,
    data,
  };
  await client.query(
    'INSERT INTO outbox (event_id, event_type, payload) VALUES ($1, $2, $3)',
    [message.eventId, eventType, message]
  );
  return message;
}

function startRelay({ pool, bus, intervalMs = 500, batchSize = 500 }) {
  let running = false;
  // One pass: publish up to batchSize unsent rows, wait for the broker's confirm, mark them sent.
  // If the broker fails mid-batch, the transaction rolls back and the rows stay unsent; a row may
  // then be published twice, which the idempotent consumers absorb (at-least-once delivery).
  const pass = async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        'SELECT id, payload FROM outbox WHERE sent_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',
        [batchSize]
      );
      if (rows.length) {
        await bus.publishBatch(rows.map((r) => r.payload));
        await client.query('UPDATE outbox SET sent_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
      }
      await client.query('COMMIT');
      return rows.length;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      log('warn', 'outbox_publish_failed', { error: err.message });
      return 0;
    } finally {
      client.release();
    }
  };
  const tick = async () => {
    if (running || !bus.connected) return;
    running = true;
    try {
      let total = 0;
      for (;;) {
        const n = await pass();
        total += n;
        if (n < batchSize) break; // drained; otherwise keep going without waiting for the next tick
      }
      if (total) log('info', 'outbox_published', { count: total });
    } finally {
      running = false;
    }
  };
  return setInterval(tick, intervalMs);
}

// Idempotent consumer helper (ADR-003): records the event id in the same transaction as the
// business change. Returns false if the event was already processed.
async function markProcessed(client, eventId) {
  const r = await client.query(
    'INSERT INTO processed_messages (event_id) VALUES ($1) ON CONFLICT (event_id) DO NOTHING',
    [eventId]
  );
  return r.rowCount === 1;
}

module.exports = { addToOutbox, startRelay, markProcessed };
